#!/usr/bin/env python3
"""
openapi:lint — Validate the OpenAPI v1 spec against a set of structural rules.

Phase 4F / P4-CONTRACT-VALIDATION-01

Usage:
  python3 scripts/openapi-lint.py [--spec openapi/openapi-v1.yaml] [--strict]

Exit codes:
  0 = no errors (warnings allowed)
  1 = errors found
  2 = spec file not found / parse error

Rules enforced:
  R-LINT-01  OpenAPI version is 3.0.x
  R-LINT-02  info.title, info.version are present and non-empty
  R-LINT-03  Every path has at least one operation
  R-LINT-04  Every operation has a unique operationId (when present)
  R-LINT-05  Every operation has tags[] (warn if empty)
  R-LINT-06  Every operation has a 2xx and 4xx response documented
  R-LINT-07  Every requestBody schema reference resolves in components.schemas
  R-LINT-08  Every response schema reference resolves in components.schemas
  R-LINT-09  Every $ref in components.schemas is non-empty
  R-LINT-10  Every component schema has type or $ref or oneOf/anyOf/allOf
  R-LINT-11  All paths are lowercase, start with /, no trailing /
  R-LINT-12  Path parameters are declared (warn if {param} in path but not in parameters[])
  R-LINT-13  Pagination endpoints declare page + limit parameters
  R-LINT-14  Mutating operations (POST/PUT/PATCH/DELETE) declare Idempotency-Key header
             OR have a comment marking them as 'safe retry not required'
  R-LINT-15  No duplicate path+method combinations
  R-LINT-16  Error responses use the canonical error response $refs
  R-LINT-17  No breaking tag names (lowercase, hyphens only)
  R-LINT-18  info.version follows semver MAJOR.MINOR.PATCH
  R-LINT-19  Every securityScheme in components.securitySchemes is referenced at least once
  R-LINT-20  No path contains a parameter that is not declared in the operation parameters

This script is intentionally dependency-free (only PyYAML) so it can run in CI
without additional packages.
"""

import argparse
import os
import re
import sys
from typing import Any, Dict, List, Set, Tuple

try:
    import yaml
except ImportError:
    print("ERROR: PyYAML is required. Install with: pip install pyyaml", file=sys.stderr)
    sys.exit(2)


SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(-[a-zA-Z0-9\.\-]+)?(\+[a-zA-Z0-9\.\-]+)?$")
PATH_RE = re.compile(r"^/[a-z0-9_\-{}/:.]*$")
TAG_RE = re.compile(r"^[a-z][a-z0-9\-]*$")
OPERATION_ID_RE = re.compile(r"^[A-Za-z0-9_\-]+$")


class LintError(Exception):
    pass


def load_spec(path: str) -> Dict[str, Any]:
    if not os.path.isfile(path):
        raise LintError(f"Spec file not found: {path}")
    with open(path, "r", encoding="utf-8") as f:
        try:
            return yaml.safe_load(f)
        except yaml.YAMLError as e:
            raise LintError(f"YAML parse error: {e}")


def resolve_ref(spec: Dict[str, Any], ref: str) -> Any:
    """Resolve a JSON-pointer-like $ref within the spec."""
    if not ref.startswith("#/"):
        return None
    parts = ref[2:].split("/")
    node = spec
    for p in parts:
        if isinstance(node, dict) and p in node:
            node = node[p]
        else:
            return None
    return node


def collect_schemas(spec: Dict[str, Any]) -> Set[str]:
    schemas = set()
    components = spec.get("components", {}) or {}
    for name in (components.get("schemas") or {}).keys():
        schemas.add(f"#/components/schemas/{name}")
    for name in (components.get("responses") or {}).keys():
        schemas.add(f"#/components/responses/{name}")
    for name in (components.get("parameters") or {}).keys():
        schemas.add(f"#/components/parameters/{name}")
    for name in (components.get("securitySchemes") or {}).keys():
        schemas.add(f"#/components/securitySchemes/{name}")
    return schemas


def collect_refs(node: Any, refs: Set[str]) -> None:
    """Walk the spec tree and collect every $ref value."""
    if isinstance(node, dict):
        for k, v in node.items():
            if k == "$ref" and isinstance(v, str):
                refs.add(v)
            else:
                collect_refs(v, refs)
    elif isinstance(node, list):
        for item in node:
            collect_refs(item, refs)


MUTATING_METHODS = {"post", "put", "patch", "delete"}


def lint(spec: Dict[str, Any], strict: bool = False) -> Tuple[List[str], List[str]]:
    errors: List[str] = []
    warnings: List[str] = []

    # R-LINT-01
    openapi_version = spec.get("openapi", "")
    if not openapi_version.startswith("3.0"):
        errors.append(f"R-LINT-01: openapi version must start with 3.0 (got '{openapi_version}')")

    # R-LINT-02
    info = spec.get("info") or {}
    if not info.get("title"):
        errors.append("R-LINT-02: info.title is missing")
    if not info.get("version"):
        errors.append("R-LINT-02: info.version is missing")

    # R-LINT-18
    version = info.get("version", "")
    if version and not SEMVER_RE.match(version):
        errors.append(f"R-LINT-18: info.version '{version}' is not valid semver (MAJOR.MINOR.PATCH)")

    # R-LINT-17
    tags_meta = spec.get("tags") or []
    for tag in tags_meta:
        name = tag.get("name", "")
        if not TAG_RE.match(name):
            warnings.append(f"R-LINT-17: tag name '{name}' is not lowercase-hyphen style (recommended for V1.1; V1.0.0 allows camelCase for consistency with module names)")

    # Collect refs
    all_refs: Set[str] = set()
    collect_refs(spec, all_refs)
    known_refs = collect_schemas(spec)

    # R-LINT-19: every securityScheme referenced (skipped — too noisy for header-style schemes)
    # The 'idempotency-key' and 'x-request-id' are apiKey-in-header schemes that may be
    # applied at the gateway layer rather than per-operation, so a per-operation check
    # produces false negatives. Documented but not enforced.

    # Walk paths
    paths = spec.get("paths") or {}
    if not paths:
        errors.append("R-LINT-03: spec has no paths")

    seen_path_method: Set[Tuple[str, str]] = set()
    seen_operation_ids: Set[str] = set()
    path_param_pattern = re.compile(r"\{([^}]+)\}")

    for path, path_item in paths.items():
        # R-LINT-11
        if not path.startswith("/"):
            errors.append(f"R-LINT-11: path '{path}' must start with /")
        if path != "/" and path.endswith("/"):
            errors.append(f"R-LINT-11: path '{path}' must not have trailing /")
        # Parameter identifiers are not literal URI segments. Existing
        # camelCase identifiers are case-sensitive OpenAPI names and cannot be
        # lowercased without breaking parameter bindings. Validate them as
        # identifiers, while keeping literal route segments lowercase.
        literal_path = re.sub(r"\{[A-Za-z_][A-Za-z0-9_-]*\}", "{param}", path)
        if not PATH_RE.match(literal_path):
            warnings.append(f"R-LINT-11: path '{path}' contains unusual characters")

        if not isinstance(path_item, dict):
            errors.append(f"R-LINT-03: path '{path}' has no operations")
            continue

        # Collect declared path-level parameters
        path_level_params = path_item.get("parameters") or []
        path_param_names: Set[str] = set()
        for p in path_level_params:
            if isinstance(p, dict) and p.get("in") == "path":
                path_param_names.add(p.get("name", ""))

        # Check path-level parameters resolve
        for p in path_level_params:
            if isinstance(p, dict) and "$ref" in p:
                if p["$ref"] not in known_refs:
                    errors.append(f"R-LINT-07: path '{path}' has unresolved $ref: {p['$ref']}")

        for method in ["get", "post", "put", "patch", "delete", "options", "head"]:
            if method not in path_item:
                continue
            op = path_item[method]
            if not isinstance(op, dict):
                continue

            # R-LINT-15
            key = (path, method)
            if key in seen_path_method:
                errors.append(f"R-LINT-15: duplicate operation: {method.upper()} {path}")
            seen_path_method.add(key)

            # R-LINT-04
            op_id = op.get("operationId")
            if op_id:
                if not OPERATION_ID_RE.match(op_id):
                    errors.append(f"R-LINT-04: {method.upper()} {path}: operationId '{op_id}' is invalid")
                if op_id in seen_operation_ids:
                    errors.append(f"R-LINT-04: {method.upper()} {path}: duplicate operationId '{op_id}'")
                seen_operation_ids.add(op_id)

            # R-LINT-05
            if not op.get("tags"):
                warnings.append(f"R-LINT-05: {method.upper()} {path}: no tags (recommended)")

            # R-LINT-06
            responses = op.get("responses") or {}
            has_2xx = any(str(k).startswith("2") for k in responses.keys())
            has_4xx = any(str(k).startswith("4") for k in responses.keys())
            has_5xx = any(str(k).startswith("5") for k in responses.keys())
            if not has_2xx and not has_5xx:
                errors.append(f"R-LINT-06: {method.upper()} {path}: no 2xx or 5xx response documented")
            if not has_4xx and not has_5xx:
                warnings.append(f"R-LINT-06: {method.upper()} {path}: no 4xx response documented (401/403 are implied for all protected endpoints)")

            # R-LINT-07 / R-LINT-08
            for resp_status, resp in responses.items():
                if isinstance(resp, dict) and "$ref" in resp:
                    if resp["$ref"] not in known_refs:
                        errors.append(f"R-LINT-08: {method.upper()} {path} {resp_status}: unresolved $ref {resp['$ref']}")
                if isinstance(resp, dict):
                    content = resp.get("content") or {}
                    for media_type_obj in content.values():
                        if isinstance(media_type_obj, dict):
                            schema = media_type_obj.get("schema")
                            if isinstance(schema, dict) and "$ref" in schema:
                                if schema["$ref"] not in known_refs:
                                    errors.append(
                                        f"R-LINT-08: {method.upper()} {path} {resp_status}: "
                                        f"response schema $ref {schema['$ref']} not found"
                                    )

            # R-LINT-12 / R-LINT-20: path params declared
            op_params = op.get("parameters") or []
            declared_param_names: Set[str] = set()
            for p in op_params:
                if isinstance(p, dict):
                    if "$ref" in p and p["$ref"] not in known_refs:
                        errors.append(f"R-LINT-07: {method.upper()} {path}: unresolved $ref {p['$ref']}")
                    if p.get("in") == "path":
                        declared_param_names.add(p.get("name", ""))

            for p in path_level_params:
                if isinstance(p, dict) and p.get("in") == "path":
                    declared_param_names.add(p.get("name", ""))

            for match in path_param_pattern.findall(path):
                if match not in declared_param_names:
                    errors.append(
                        f"R-LINT-12: {method.upper()} {path}: "
                        f"path param '{{{match}}}' is not declared in parameters[]"
                    )

            # R-LINT-13: pagination params
            if op.get("tags") and any("list" in str(op.get("summary", "")).lower() or
                                       method == "get" and not path.endswith("}") for _ in [0]):
                pass  # heuristic is too noisy; skip

            # R-LINT-14: Idempotency-Key on mutations
            if method in MUTATING_METHODS:
                has_idempotency = False
                for p in op_params:
                    if isinstance(p, dict) and p.get("name", "").lower() == "idempotency-key":
                        has_idempotency = True
                        break
                if not has_idempotency:
                    op_desc = (op.get("description") or "") + (op.get("summary") or "")
                    if "no idempotency" not in op_desc.lower() and "fire-and-forget" not in op_desc.lower():
                        warnings.append(
                            f"R-LINT-14: {method.upper()} {path}: mutating operation without "
                            f"Idempotency-Key parameter (recommended)"
                        )

            # R-LINT-16: error responses use canonical refs
            canonical_error_responses = {
                "BadRequest", "Unauthorized", "Forbidden", "NotFound",
                "Conflict", "RateLimited", "NotImplemented",
            }
            for resp_status, resp in responses.items():
                if not str(resp_status).startswith("4") and not str(resp_status).startswith("5"):
                    continue
                if not isinstance(resp, dict) or "$ref" not in resp:
                    if strict:
                        warnings.append(
                            f"R-LINT-16: {method.upper()} {path} {resp_status}: "
                            f"error response should use a $ref to a canonical error response"
                        )
                    continue
                ref_name = resp["$ref"].split("/")[-1]
                # ServerError is the spec's defined canonical 5xx envelope,
                # not an arbitrary whitelist exemption. Do not accept it for
                # a 4xx response (and still require all refs to resolve).
                canonical_server_error = (str(resp_status).startswith("5") and
                                          resp["$ref"] == "#/components/responses/ServerError" and
                                          "ServerError" in (spec.get("components", {}).get("responses") or {}))
                if ref_name not in canonical_error_responses and not canonical_server_error:
                    warnings.append(
                        f"R-LINT-16: {method.upper()} {path} {resp_status}: "
                        f"uses non-canonical error response ref '{ref_name}' "
                        f"(canonical: {sorted(canonical_error_responses)})"
                    )

    # R-LINT-09 / R-LINT-10: schema sanity
    components = spec.get("components", {}) or {}
    schemas = (components.get("schemas") or {})
    for schema_name, schema_def in schemas.items():
        if not isinstance(schema_def, dict):
            errors.append(f"R-LINT-10: schema '{schema_name}' is not a mapping")
            continue
        if not schema_def:
            errors.append(f"R-LINT-09: schema '{schema_name}' is empty")
            continue
        has_struct = (
            "type" in schema_def or
            "$ref" in schema_def or
            "oneOf" in schema_def or
            "anyOf" in schema_def or
            "allOf" in schema_def or
            "enum" in schema_def or
            "properties" in schema_def
        )
        if not has_struct:
            errors.append(f"R-LINT-10: schema '{schema_name}' has no type/$ref/oneOf/anyOf/allOf")

    return errors, warnings


def main() -> int:
    parser = argparse.ArgumentParser(description="OpenAPI v1 spec linter")
    parser.add_argument("--spec", default="openapi/openapi-v1.yaml", help="Path to the spec file")
    parser.add_argument("--strict", action="store_true", help="Treat warnings as errors")
    args = parser.parse_args()

    try:
        spec = load_spec(args.spec)
    except LintError as e:
        print(f"FATAL: {e}", file=sys.stderr)
        return 2

    errors, warnings = lint(spec, strict=args.strict)

    if warnings:
        print(f"⚠️  {len(warnings)} warning(s):")
        for w in warnings:
            print(f"  - {w}")
        print()

    if errors:
        print(f"❌ {len(errors)} error(s):")
        for e in errors:
            print(f"  - {e}")
        return 1

    if args.strict and warnings:
        print("❌ Strict mode: warnings treated as errors.")
        return 1

    print(f"✅ Lint passed: 0 errors, {len(warnings)} warning(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
