// SIG-1744: client-side document.title per locale for the static public
// pages; dynamic/content titles keep the pt-BR server title (null).
import assert from "node:assert/strict";
import test from "node:test";
import { localizedDocumentTitle } from "./page-titles.ts";

test("home is absolute (no template suffix) in both locales", () => {
  assert.equal(
    localizedDocumentTitle("pt-br", "/"),
    "Xadrez Digital – análise de xadrez com engine",
  );
  assert.equal(
    localizedDocumentTitle("en", "/"),
    "Xadrez Digital – chess analysis with engine",
  );
});

test("static public pages get the root-template suffix in both locales", () => {
  assert.equal(localizedDocumentTitle("pt-br", "/courses"), "Cursos · Xadrez Digital");
  assert.equal(localizedDocumentTitle("en", "/courses"), "Courses · Xadrez Digital");
  assert.equal(localizedDocumentTitle("pt-br", "/login"), "Entrar · Xadrez Digital");
  assert.equal(localizedDocumentTitle("en", "/login"), "Sign in · Xadrez Digital");
  assert.equal(
    localizedDocumentTitle("en", "/login/update-password"),
    "Sign in · Xadrez Digital",
  );
  assert.equal(localizedDocumentTitle("pt-br", "/termos"), "Termos de Uso · Xadrez Digital");
  assert.equal(localizedDocumentTitle("en", "/termos"), "Terms of Use · Xadrez Digital");
  assert.equal(
    localizedDocumentTitle("pt-br", "/privacidade"),
    "Política de Privacidade · Xadrez Digital",
  );
  assert.equal(
    localizedDocumentTitle("en", "/privacidade"),
    "Privacy Policy · Xadrez Digital",
  );
});

test("a trailing slash still resolves the static title", () => {
  assert.equal(localizedDocumentTitle("en", "/courses/"), "Courses · Xadrez Digital");
});

test("dynamic and locale-identical titles keep the server title", () => {
  for (const path of [
    "/studio",
    "/puzzles",
    "/puzzles/play",
    "/courses/london-system",
    "/courses/london-system/v1",
    "/shared/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "/admin/users",
    "/coach-invite/token",
  ]) {
    assert.equal(localizedDocumentTitle("en", path), null, path);
    assert.equal(localizedDocumentTitle("pt-br", path), null, path);
  }
});

test("unmatched paths are the branded 404, titled per locale", () => {
  assert.equal(
    localizedDocumentTitle("pt-br", "/nao-existe-xyz"),
    "Página não encontrada · Xadrez Digital",
  );
  assert.equal(
    localizedDocumentTitle("en", "/nao-existe-xyz"),
    "Page not found · Xadrez Digital",
  );
});

test("a missing pathname leaves the server title untouched", () => {
  assert.equal(localizedDocumentTitle("en", null), null);
});
