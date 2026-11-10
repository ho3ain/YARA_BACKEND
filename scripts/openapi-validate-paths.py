#!/usr/bin/env python3
"""
openapi:validate-paths — Cross-check OpenAPI spec paths against actual controller source code.

Phase 4F / P4-CONTRACT-VALIDATION-03

Usage:
  python3 scripts/openapi-validate-paths.py [--spec openapi/openapi-v1.yaml] [--src src/modules]

Exit codes:
  0 = no discrepancies (spec covers all implemented endpoints)
  1 = discrepancies found (paths in spec not in code, or vice versa)
  2 = file not found

This is a **best-effort static check** that:
  1. Scans `src/modules/*/controllers/*.controller.ts` for `@Controller('path')` and `@Get/@Post/...`
  2. Compares against the OpenAPI spec paths
  3. Reports:
     - Paths in code but not in spec (UNDOCUMENTED — potential gap)
     - Paths in spec but not in code (DEPRECATED — should be removed or marked as 501)
     - Method mismatches (e.g. POST in code, GET in spec)

Note: This script is intentionally permissive. The OpenAPI spec is hand-curated and
may include endpoint stubs (Communication, PharmacyMedication) that are not in source.
The goal is to catch *new* undocumented endpoints, not to enforce full coverage.
"""

import argparse
import os
import re
import sys
from typing import Any, Dict, List, Set, Tuple

try:
    import yaml
except ImportError:
    print("ERROR: PyYAML is required.", file=sys.stderr)
    sys.exit(2)


CONTROLLER_RE = re.compile(r"@Controller\(['\"]([^'\"]+)['\"]\)")
ROUTE_RE = re.compile(r"@(Get|Post|Put|Patch|Delete|Options|Head)\(\s*(?:['\"]([^'\"]*)['\"])?\s*\)")  # Exact decorator calls: neither @Header nor @Headers is HEAD.
HTTP_METHODS = {"get", "post", "put", "patch", "delete", "options", "head"}


def scan_controllers(src_dir: str) -> Dict[str, Set[str]]:
    """Scan all controller files and return {path: {methods}}.

    Paths are normalized to start with /. If a path parameter is {id} in code,
    we keep it as {id}.
    """
    result: Dict[str, Set[str]] = {}
    if not os.path.isdir(src_dir):
        return result

    for root, _, files in os.walk(src_dir):
        for f in files:
            if not f.endswith(".controller.ts"):
                continue
            full = os.path.join(root, f)
            with open(full, "r", encoding="utf-8") as fp:
                content = fp.read()
            controllers = list(CONTROLLER_RE.finditer(content))
            for index, controller in enumerate(controllers):
                base = controller.group(1)
                base = base if base.startswith("/") else "/" + base
                # Associate routes with their own controller, not every class in the file.
                end = controllers[index + 1].start() if index + 1 < len(controllers) else len(content)
                body = content[controller.end():end]
                for match in ROUTE_RE.finditer(body):
                    method = match.group(1)
                    route = match.group(2) or ""  # empty string if no arg
                    if route.startswith("/"):
                        full_path = base.rstrip("/") + route
                    else:
                        full_path = base.rstrip("/") + "/" + route
                    full_path = re.sub(r"//+", "/", full_path)
                    # Strip trailing slash
                    if len(full_path) > 1 and full_path.endswith("/"):
                        full_path = full_path.rstrip("/")
                    # Normalize :paramName to {param} (NestJS uses :param, OpenAPI uses {param})
                    full_path = re.sub(r":([A-Za-z_][A-Za-z0-9_]*)", r"{\1}", full_path)
                    full_path = re.sub(r"\{[^}]+\}", "{param}", full_path)
                    result.setdefault(full_path, set()).add(method.lower())

    return result


def load_spec(path: str) -> Dict[str, Any]:
    if not os.path.isfile(path):
        print(f"FATAL: spec not found: {path}", file=sys.stderr)
        sys.exit(2)
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def spec_endpoints(spec: Dict[str, Any]) -> Dict[str, Set[str]]:
    """Extract endpoints from OpenAPI spec as {path: {methods}}."""
    result: Dict[str, Set[str]] = {}
    for path, path_item in (spec.get("paths") or {}).items():
        if not isinstance(path_item, dict):
            continue
        # Normalize path params
        norm_path = re.sub(r"\{[^}]+\}", "{param}", path)
        methods = set()
        for k in path_item.keys():
            if k in HTTP_METHODS:
                methods.add(k)
        if methods:
            result[norm_path] = methods
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Cross-check OpenAPI paths against controllers")
    parser.add_argument("--spec", default="openapi/openapi-v1.yaml")
    parser.add_argument("--src", default="src/modules")
    args = parser.parse_args()

    code = scan_controllers(args.src)
    spec = load_spec(args.spec)
    spec_paths = spec_endpoints(spec)

    # Group operations in code by method
    code_paths: Set[str] = set(code.keys())
    spec_path_set: Set[str] = set(spec_paths.keys())

    # Some paths are explicit stubs in spec (Communication, etc.) — exclude from "undocumented" report
    STUB_PATHS = {
        "/communication",
        "/medication/stats",
        "/medication/pharmacy/analytics",
        "/medication/pharmacy/inventory/{param}",
    }

    undocumented = sorted(code_paths - spec_path_set - STUB_PATHS)
    deprecated = sorted(spec_path_set - code_paths - STUB_PATHS)

    # Method mismatches
    method_mismatches: List[Tuple[str, str, str, str]] = []
    for p in sorted(code_paths & spec_path_set):
        code_methods = code.get(p, set())
        spec_methods = spec_paths.get(p, set())
        # Code has method but spec doesn't
        for m in sorted(code_methods - spec_methods):
            method_mismatches.append((p, m, "in code, missing in spec", "MISSING_IN_SPEC"))
        # Spec has method but code doesn't
        for m in sorted(spec_methods - code_methods):
            method_mismatches.append((p, m, "in spec, missing in code", "MISSING_IN_CODE"))

    print(f"Scanned {len(code)} paths in {args.src}/")
    print(f"Found {len(spec_paths)} paths in spec")
    print()
    print(f"📊 Summary:")
    print(f"  - Code paths:   {len(code_paths)}")
    print(f"  - Spec paths:   {len(spec_path_set)}")
    print(f"  - Undocumented: {len(undocumented)}")
    print(f"  - Deprecated:   {len(deprecated)}")
    print(f"  - Method mismatches: {len(method_mismatches)}")
    print()

    fail = False

    if undocumented:
        fail = True
        print(f"❌ Paths in code but not in spec (UNDOCUMENTED):")
        for p in undocumented:
            print(f"  - {p} ({', '.join(sorted(code.get(p, []))).upper()})")
        print()

    if deprecated:
        # Deprecated is informational (could be intentional stubs)
        print(f"ℹ️  Paths in spec but not in code (DEPRECATED/STUB):")
        for p in deprecated:
            print(f"  - {p} ({', '.join(sorted(spec_paths.get(p, []))).upper()})")
        print()

    if method_mismatches:
        fail = True
        print(f"❌ Method mismatches:")
        for p, m, why, code_ in method_mismatches:
            print(f"  - {m.upper()} {p}: {why}")
        print()

    if not fail:
        print("✅ All code paths are documented in spec (or marked as stub).")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
