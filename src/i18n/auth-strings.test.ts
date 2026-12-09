import assert from "node:assert/strict";
import test from "node:test";
import { assertStringTablesAligned } from "../test-utils/i18n.ts";
import { AUTH_STRING_KEYS, TABLES, tAuth } from "./auth-strings.ts";

test("auth string tables are aligned across locales", () => {
  assertStringTablesAligned(TABLES.en, TABLES["pt-br"]);
});

test("SIG-1731: pt-BR auth strings never call the puzzles feature puzzle/problema", () => {
  for (const [key, value] of Object.entries(TABLES["pt-br"])) {
    assert.doesNotMatch(value, /puzzle|problema/i, `pt-br:${key} must not contain puzzle/problema`);
  }
});

test("every auth string key renders non-empty in both locales", () => {
  const keys = new Set<string>(AUTH_STRING_KEYS);
  assert.equal(keys.size, AUTH_STRING_KEYS.length, "auth string keys must be unique");
  for (const key of AUTH_STRING_KEYS) {
    assert.ok(tAuth("en", key).length > 0, `en:${key} must not be empty`);
    assert.ok(tAuth("pt-br", key).length > 0, `pt-br:${key} must not be empty`);
  }
});

test("SIG-1739: signup confirmation is neutral in both locales (no account-existence claim)", () => {
  // Exact wording: conditional "se já tiver / if ... already has" — the
  // message never asserts whether the account exists.
  assert.equal(
    tAuth("pt-br", "auth.message.signupConfirm"),
    "Enviamos um e-mail de confirmação. Se este e-mail já tiver conta, entre ou redefina a senha.",
  );
  assert.equal(
    tAuth("en", "auth.message.signupConfirm"),
    "We've sent a confirmation email. If this email already has an account, sign in or reset your password.",
  );
  assert.equal(tAuth("pt-br", "auth.signupConfirm.signin"), "Entrar");
  assert.equal(tAuth("en", "auth.signupConfirm.signin"), "Sign in");
  assert.equal(tAuth("pt-br", "auth.signupConfirm.forgotPassword"), "Esqueceu a senha");
  assert.equal(tAuth("en", "auth.signupConfirm.forgotPassword"), "Forgot password");
  assert.equal(
    tAuth("pt-br", "auth.message.signupGoogleHint"),
    "Se você criou a conta com o Google, use Entrar com Google.",
  );
  assert.equal(
    tAuth("en", "auth.message.signupGoogleHint"),
    "If you created your account with Google, use Sign in with Google.",
  );
});

test("SIG-1744: email placeholder follows the locale", () => {
  assert.equal(tAuth("pt-br", "auth.field.emailPlaceholder"), "voce@exemplo.com");
  assert.equal(tAuth("en", "auth.field.emailPlaceholder"), "you@example.com");
});

test("auth outcome strings render whole sentences with vars", () => {  assert.equal(
    tAuth("en", "auth.error.passwordTooShort", { min: 10 }),
    "Password must be at least 10 characters.",
  );
  assert.equal(
    tAuth("pt-br", "auth.error.passwordTooShort", { min: 10 }),
    "A senha deve ter pelo menos 10 caracteres.",
  );
});

test("alignment util throws on a missing key", () => {
  assert.throws(
    () => assertStringTablesAligned({ a: "A" }, {} as Record<"a", string>),
    /same keys/,
  );
});

test("alignment util throws on an empty value", () => {
  assert.throws(
    () => assertStringTablesAligned({ a: "A" }, { a: "" }),
    /must not be empty/,
  );
});

test("alignment util throws on a placeholder mismatch", () => {
  assert.throws(
    () => assertStringTablesAligned({ a: "Hello {name}" }, { a: "Olá" }),
    /placeholders mismatch/,
  );
});
