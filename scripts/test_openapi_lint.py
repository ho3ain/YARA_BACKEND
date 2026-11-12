"""Regression tests: fix false positives without relaxing invalid contracts."""
import importlib.util
import pathlib
import unittest

loader = importlib.util.spec_from_file_location("openapi_lint", pathlib.Path(__file__).with_name("openapi-lint.py"))
module = importlib.util.module_from_spec(loader)
loader.loader.exec_module(module)


def spec(path="/items/{itemId}", ref="ServerError", status="500"):
    return {"openapi": "3.0.0", "info": {"title": "Test", "version": "1.0.0"}, "tags": [{"name": "items"}], "paths": {path: {"get": {"tags": ["items"], "operationId": "test", "parameters": [{"name": "itemId", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": {"description": "OK"}, "400": {"$ref": "#/components/responses/BadRequest"}, status: {"$ref": "#/components/responses/" + ref}}}}}, "components": {"schemas": {}, "responses": {"BadRequest": {"description": "Bad request"}, "ServerError": {"description": "Server error"}}}}


class ContractLintRegression(unittest.TestCase):
    def test_camelcase_parameter_does_not_change_literal_path_policy(self):
        _, warnings = module.lint(spec())
        self.assertFalse(any("R-LINT-11" in w for w in warnings))
        _, warnings = module.lint(spec(path="/Items/{itemId}"))
        self.assertTrue(any("R-LINT-11" in w for w in warnings))

    def test_invalid_parameter_identifier_still_warns(self):
        _, warnings = module.lint(spec(path="/items/{item Id}"))
        self.assertTrue(any("R-LINT-11" in w for w in warnings))

    def test_defined_server_error_is_canonical_only_for_server_status(self):
        errors, warnings = module.lint(spec())
        self.assertFalse(any("R-LINT-16" in w for w in warnings))
        self.assertEqual(errors, [])
        _, warnings = module.lint(spec(status="403"))
        self.assertTrue(any("R-LINT-16" in w for w in warnings))

    def test_arbitrary_or_unresolved_error_refs_remain_invalid(self):
        errors, warnings = module.lint(spec(ref="PretendError"))
        self.assertTrue(errors)
        self.assertTrue(any("R-LINT-16" in w for w in warnings))
        s = spec()
        del s["components"]["responses"]["ServerError"]
        errors, warnings = module.lint(s)
        self.assertTrue(errors)
        self.assertTrue(any("R-LINT-16" in w for w in warnings))

    def test_missing_idempotency_is_not_silently_exempted(self):
        s = spec()
        s["paths"]["/items"] = {"post": s["paths"].pop("/items/{itemId}")["get"]}
        _, warnings = module.lint(s)
        self.assertTrue(any("R-LINT-14" in w for w in warnings))


if __name__ == "__main__":
    unittest.main()
