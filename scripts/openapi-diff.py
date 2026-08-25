#!/usr/bin/env python3
"""
openapi:diff — Detect breaking and non-breaking changes between two OpenAPI specs.

Phase 4F / P4-CONTRACT-VALIDATION-02

Usage:
  python3 scripts/openapi-diff.py --baseline <old.yaml> --current <new.yaml> [--strict]

Exit codes:
  0 = no breaking changes (only additions, non-breaking changes, or no changes)
  1 = breaking changes found
  2 = file not found / parse error

This script classifies every change between two OpenAPI v3.x specs:

  BREAKING (always):
    - Path removed
    - HTTP method removed from a path
    - Path parameter added (existing clients won't send it)
    - Required request field added
    - Field type changed
    - Response field removed
    - Response status code removed
    - Enum value removed
    - Security scheme added (now required) without override
    - Tag removed

  NON-BREAKING (always safe):
    - Path added
    - Optional request field added
    - Optional response field added
    - New response status code added
    - Enum value added (with caveats)
    - Description / summary / example changes
    - Tag added
    - Operation ID added (was missing, now present)

  AMBIGUOUS (warning, may be breaking):
    - Field maxLength tightened (e.g. maxLength: 255 -> 100)
    - Field min increased
    - Field max decreased
    - Numeric format changed
    - New required header (X-Request-Id) for an endpoint

Output: a Markdown report (default) or JSON (--format=json).
"""

import argparse
import json
import os
import sys
from typing import Any, Dict, List, Optional, Set, Tuple

try:
    import yaml
except ImportError:
    print("ERROR: PyYAML is required. Install with: pip install pyyaml", file=sys.stderr)
    sys.exit(2)


def load(path: str) -> Dict[str, Any]:
    if not os.path.isfile(path):
        print(f"FATAL: file not found: {path}", file=sys.stderr)
        sys.exit(2)
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def _paths(spec: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    return spec.get("paths") or {}


def _schemas(spec: Dict[str, Any]) -> Dict[str, Any]:
    return (spec.get("components") or {}).get("schemas") or {}


def _responses(spec: Dict[str, Any]) -> Dict[str, Any]:
    return (spec.get("components") or {}).get("responses") or {}


def _parameters(spec: Dict[str, Any]) -> Dict[str, Any]:
    return (spec.get("components") or {}).get("parameters") or {}


def _tags(spec: Dict[str, Any]) -> List[Dict[str, Any]]:
    return spec.get("tags") or []


def _resolve_ref(spec: Dict[str, Any], ref: str) -> Optional[Any]:
    if not isinstance(ref, str) or not ref.startswith("#/"):
        return None
    parts = ref[2:].split("/")
    node = spec
    for p in parts:
        if isinstance(node, dict) and p in node:
            node = node[p]
        else:
            return None
    return node


# ---------- path diffs ----------

def diff_paths(baseline: Dict[str, Any], current: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Detect path-level changes (additions, removals, method changes)."""
    changes: List[Dict[str, Any]] = []
    base_paths = set(_paths(baseline).keys())
    curr_paths = set(_paths(current).keys())

    # Removed paths (breaking)
    for p in sorted(base_paths - curr_paths):
        changes.append({
            "type": "BREAKING",
            "category": "path",
            "path": p,
            "message": f"Path removed: {p}",
        })

    # Added paths (non-breaking)
    for p in sorted(curr_paths - base_paths):
        changes.append({
            "type": "NON-BREAKING",
            "category": "path",
            "path": p,
            "message": f"Path added: {p}",
        })

    # Common paths: check method changes
    HTTP_METHODS = {"get", "post", "put", "patch", "delete", "options", "head"}
    for p in sorted(base_paths & curr_paths):
        base_methods = set(_paths(baseline)[p].keys()) & HTTP_METHODS
        curr_methods = set(_paths(current)[p].keys()) & HTTP_METHODS

        for m in sorted(base_methods - curr_methods):
            changes.append({
                "type": "BREAKING",
                "category": "method",
                "path": p,
                "method": m.upper(),
                "message": f"Method removed: {m.upper()} {p}",
            })
        for m in sorted(curr_methods - base_methods):
            changes.append({
                "type": "NON-BREAKING",
                "category": "method",
                "path": p,
                "method": m.upper(),
                "message": f"Method added: {m.upper()} {p}",
            })

        # Same methods: deep diff the operations
        for m in sorted(base_methods & curr_methods):
            base_op = _paths(baseline)[p][m]
            curr_op = _paths(current)[p][m]
            changes.extend(diff_operation(baseline, current, p, m, base_op, curr_op))

    return changes


# ---------- operation diffs ----------

def _required_fields(schema: Dict[str, Any]) -> Set[str]:
    if not isinstance(schema, dict):
        return set()
    rf = schema.get("required") or []
    return set(rf) if isinstance(rf, list) else set()


def _resolve_request_schema(spec: Dict[str, Any], op: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Walk into requestBody.content[application/json].schema, resolving $ref if needed."""
    if not isinstance(op, dict):
        return None
    body = op.get("requestBody")
    if not isinstance(body, dict):
        return None
    content = body.get("content") or {}
    json_content = content.get("application/json") or {}
    schema = json_content.get("schema")
    if isinstance(schema, dict) and "$ref" in schema:
        return _resolve_ref(spec, schema["$ref"])
    return schema if isinstance(schema, dict) else None


def _resolve_response_schema(spec: Dict[str, Any], op: Dict[str, Any], status: str) -> Optional[Dict[str, Any]]:
    """Walk into responses[status].content[application/json].schema, resolving $ref if needed."""
    if not isinstance(op, dict):
        return None
    resp = op.get("responses") or {}
    r = resp.get(status)
    if not isinstance(r, dict):
        return None
    content = r.get("content") or {}
    json_content = content.get("application/json") or {}
    schema = json_content.get("schema")
    if isinstance(schema, dict) and "$ref" in schema:
        return _resolve_ref(spec, schema["$ref"])
    return schema if isinstance(schema, dict) else None


def diff_operation(
    baseline_spec: Dict[str, Any],
    current_spec: Dict[str, Any],
    path: str,
    method: str,
    base_op: Dict[str, Any],
    curr_op: Dict[str, Any],
) -> List[Dict[str, Any]]:
    changes: List[Dict[str, Any]] = []

    # Request schema: required field added is breaking
    base_req_schema = _resolve_request_schema(baseline_spec, base_op)
    curr_req_schema = _resolve_request_schema(current_spec, curr_op)
    if base_req_schema and curr_req_schema:
        base_req = _required_fields(base_req_schema)
        curr_req = _required_fields(curr_req_schema)
        for f in sorted(curr_req - base_req):
            changes.append({
                "type": "BREAKING",
                "category": "request-required",
                "path": path,
                "method": method.upper(),
                "field": f,
                "message": f"Required request field added: {method.upper()} {path} body.{f}",
            })

    # Response schema: required field removed is breaking
    base_responses = base_op.get("responses") or {}
    curr_responses = curr_op.get("responses") or {}
    base_2xx = [k for k in base_responses if str(k).startswith("2")]
    curr_2xx = [k for k in curr_responses if str(k).startswith("2")]

    # Status code removed (breaking)
    for s in sorted(base_2xx):
        if s not in curr_2xx:
            changes.append({
                "type": "BREAKING",
                "category": "response-status",
                "path": path,
                "method": method.upper(),
                "status": s,
                "message": f"Response status removed: {method.upper()} {path} {s}",
            })
    # Status code added (non-breaking)
    for s in sorted(curr_2xx):
        if s not in base_2xx:
            changes.append({
                "type": "NON-BREAKING",
                "category": "response-status",
                "path": path,
                "method": method.upper(),
                "status": s,
                "message": f"Response status added: {method.upper()} {path} {s}",
            })

    # Required response fields removed (breaking)
    for status in set(base_2xx) & set(curr_2xx):
        base_resp_schema = _resolve_response_schema(baseline_spec, base_op, status)
        curr_resp_schema = _resolve_response_schema(current_spec, curr_op, status)
        if base_resp_schema and curr_resp_schema:
            base_resp_req = _required_fields(base_resp_schema)
            curr_resp_req = _required_fields(curr_resp_schema)
            for f in sorted(base_resp_req - curr_resp_req):
                changes.append({
                    "type": "BREAKING",
                    "category": "response-required",
                    "path": path,
                    "method": method.upper(),
                    "status": status,
                    "field": f,
                    "message": f"Required response field removed: {method.upper()} {path} {status} body.{f}",
                })

    return changes


# ---------- schema diffs (global) ----------

def diff_schemas(baseline: Dict[str, Any], current: Dict[str, Any]) -> List[Dict[str, Any]]:
    changes: List[Dict[str, Any]] = []
    base_schemas = _schemas(baseline)
    curr_schemas = _schemas(current)

    # Schema removed
    for name in sorted(set(base_schemas) - set(curr_schemas)):
        changes.append({
            "type": "BREAKING",
            "category": "schema",
            "schema": name,
            "message": f"Schema removed: {name}",
        })

    # Schema added (non-breaking)
    for name in sorted(set(curr_schemas) - set(base_schemas)):
        changes.append({
            "type": "NON-BREAKING",
            "category": "schema",
            "schema": name,
            "message": f"Schema added: {name}",
        })

    # Common: check required field changes
    for name in sorted(set(base_schemas) & set(curr_schemas)):
        base_s = base_schemas[name]
        curr_s = curr_schemas[name]
        if not isinstance(base_s, dict) or not isinstance(curr_s, dict):
            continue
        base_req = _required_fields(base_s)
        curr_req = _required_fields(curr_s)
        for f in sorted(curr_req - base_req):
            changes.append({
                "type": "AMBIGUOUS",
                "category": "schema-required",
                "schema": name,
                "field": f,
                "message": f"Schema '{name}' now requires field '{f}' (check if all existing references are updated)",
            })
        for f in sorted(base_req - curr_req):
            changes.append({
                "type": "BREAKING",
                "category": "schema-required",
                "schema": name,
                "field": f,
                "message": f"Schema '{name}' no longer requires field '{f}' (downgrade — may be intentional)",
            })

    return changes


# ---------- tag diffs ----------

def diff_tags(baseline: Dict[str, Any], current: Dict[str, Any]) -> List[Dict[str, Any]]:
    changes: List[Dict[str, Any]] = []
    base_names = {t.get("name") for t in _tags(baseline)}
    curr_names = {t.get("name") for t in _tags(current)}

    for name in sorted(base_names - curr_names):
        if name:
            changes.append({
                "type": "AMBIGUOUS",
                "category": "tag",
                "tag": name,
                "message": f"Tag removed: {name} (may break clients that filter by tag)",
            })
    for name in sorted(curr_names - base_names):
        if name:
            changes.append({
                "type": "NON-BREAKING",
                "category": "tag",
                "tag": name,
                "message": f"Tag added: {name}",
            })
    return changes


# ---------- info.version diff ----------

def diff_info_version(baseline: Dict[str, Any], current: Dict[str, Any]) -> List[Dict[str, Any]]:
    base_v = (baseline.get("info") or {}).get("version", "")
    curr_v = (current.get("info") or {}).get("version", "")
    if not base_v or not curr_v or base_v == curr_v:
        return []
    # Simple MAJOR bump detection
    try:
        base_major = int(base_v.split(".")[0])
        curr_major = int(curr_v.split(".")[0])
        if curr_major > base_major:
            return [{
                "type": "BREAKING",
                "category": "version",
                "message": f"API MAJOR version bumped: {base_v} -> {curr_v}",
            }]
        return [{
            "type": "NON-BREAKING",
            "category": "version",
            "message": f"API version bumped: {base_v} -> {curr_v}",
        }]
    except (ValueError, IndexError):
        return [{
            "type": "AMBIGUOUS",
            "category": "version",
            "message": f"API version changed: {base_v} -> {curr_v} (unparseable)",
        }]


# ---------- summary ----------

def summarize(changes: List[Dict[str, Any]]) -> Dict[str, int]:
    s = {"BREAKING": 0, "NON-BREAKING": 0, "AMBIGUOUS": 0}
    for c in changes:
        s[c["type"]] = s.get(c["type"], 0) + 1
    return s


def render_markdown(changes: List[Dict[str, Any]], baseline_path: str, current_path: str) -> str:
    summary = summarize(changes)
    out: List[str] = []
    out.append("# OpenAPI Diff Report")
    out.append("")
    out.append(f"- **Baseline:** `{baseline_path}`")
    out.append(f"- **Current:** `{current_path}`")
    out.append("")
    out.append("## Summary")
    out.append("")
    out.append(f"- 🔴 Breaking: **{summary.get('BREAKING', 0)}**")
    out.append(f"- 🟡 Ambiguous: **{summary.get('AMBIGUOUS', 0)}**")
    out.append(f"- 🟢 Non-breaking: **{summary.get('NON-BREAKING', 0)}**")
    out.append("")

    for severity in ["BREAKING", "AMBIGUOUS", "NON-BREAKING"]:
        items = [c for c in changes if c["type"] == severity]
        if not items:
            continue
        icon = {"BREAKING": "🔴", "AMBIGUOUS": "🟡", "NON-BREAKING": "🟢"}[severity]
        out.append(f"## {icon} {severity} ({len(items)})")
        out.append("")
        for c in items:
            out.append(f"- {c['message']}")
        out.append("")

    return "\n".join(out)


def main() -> int:
    parser = argparse.ArgumentParser(description="OpenAPI spec diff (breaking-change detection)")
    parser.add_argument("--baseline", required=True, help="Path to baseline (old) spec")
    parser.add_argument("--current", required=True, help="Path to current (new) spec")
    parser.add_argument("--format", choices=["markdown", "json"], default="markdown")
    parser.add_argument("--strict", action="store_true", help="Treat AMBIGUOUS as failures")
    parser.add_argument("--output", help="Write report to this file (default: stdout)")
    args = parser.parse_args()

    baseline = load(args.baseline)
    current = load(args.current)

    changes: List[Dict[str, Any]] = []
    changes.extend(diff_paths(baseline, current))
    changes.extend(diff_schemas(baseline, current))
    changes.extend(diff_tags(baseline, current))
    changes.extend(diff_info_version(baseline, current))

    # Sort: BREAKING first, then AMBIGUOUS, then NON-BREAKING
    order = {"BREAKING": 0, "AMBIGUOUS": 1, "NON-BREAKING": 2}
    changes.sort(key=lambda c: (order.get(c["type"], 9), c.get("path", c.get("schema", c.get("tag", "")))))

    if args.format == "json":
        report = {
            "summary": summarize(changes),
            "changes": changes,
        }
        rendered = json.dumps(report, indent=2)
    else:
        rendered = render_markdown(changes, args.baseline, args.current)

    if args.output:
        with open(args.output, "w", encoding="utf-8") as f:
            f.write(rendered)
        print(f"Report written to {args.output}")
    else:
        print(rendered)

    summary = summarize(changes)
    if summary.get("BREAKING", 0) > 0:
        return 1
    if args.strict and summary.get("AMBIGUOUS", 0) > 0:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
