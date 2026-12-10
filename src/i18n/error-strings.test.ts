import assert from "node:assert/strict";
import test from "node:test";
import { assertStringTablesAligned } from "../test-utils/i18n.ts";
import { ERROR_STRING_KEYS, TABLES, tError } from "./error-strings.ts";

test("error string tables are aligned across locales", () => {
  assertStringTablesAligned(TABLES.en, TABLES["pt-br"]);
});

test("every error string key renders non-empty in both locales", () => {
  const keys = new Set<string>(ERROR_STRING_KEYS);
  assert.equal(keys.size, ERROR_STRING_KEYS.length, "error string keys must be unique");
  for (const key of ERROR_STRING_KEYS) {
    assert.ok(tError("en", key).length > 0, `en:${key} must not be empty`);
    assert.ok(tError("pt-br", key).length > 0, `pt-br:${key} must not be empty`);
  }
});

test("error boundary copy renders in both locales (pt-br is the default)", () => {
  assert.equal(tError("pt-br", "error.title"), "Algo deu errado");
  assert.equal(tError("en", "error.title"), "Something went wrong");
  assert.equal(tError("pt-br", "error.retry"), "Tentar novamente");
  assert.equal(tError("en", "error.retry"), "Try again");
  assert.equal(tError("pt-br", "error.home"), "Início");
  assert.equal(tError("en", "error.home"), "Home");
  assert.match(tError("pt-br", "error.body"), /Algo deu errado/);
  assert.match(tError("en", "error.body"), /Something went wrong/);
});
