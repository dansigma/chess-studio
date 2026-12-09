// SIG-1744: with English selected, legal pages scroll to the English
// version; an explicit URL hash always wins over the locale scroll.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, render } from "@testing-library/react";
import { LegalLocaleScroll, legalScrollTarget } from "./LegalLocaleScroll.tsx";
import { usePreferencesStore } from "@/src/store/preferences-store.ts";

before(() => {
  setupDom();
});

after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.location.hash = "";
  act(() => {
    usePreferencesStore.getState().setLocale("pt-br");
  });
});

function scrollSpy(id: string): { calls: number } {
  const el = document.createElement("article");
  el.id = id;
  const spy = { calls: 0 };
  (el as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {
    spy.calls += 1;
  };
  document.body.appendChild(el);
  return spy;
}

test("legalScrollTarget: English scrolls to #en, pt-BR stays put on load and returns from English", () => {
  assert.equal(legalScrollTarget("en", "", "en"), "en");
  assert.equal(legalScrollTarget("en", "", "pt-br"), "en");
  assert.equal(legalScrollTarget("pt-br", "", "pt-br"), null);
  assert.equal(legalScrollTarget("pt-br", "", "en"), "pt-br");
});

test("legalScrollTarget: any URL hash wins over the locale", () => {
  assert.equal(legalScrollTarget("en", "#pt-br", "pt-br"), null);
  assert.equal(legalScrollTarget("en", "#en-contact", "pt-br"), null);
  assert.equal(legalScrollTarget("pt-br", "#en", "en"), null);
});

test("scrolls to the English version on mount when English is selected", () => {
  const en = scrollSpy("en");
  const pt = scrollSpy("pt-br");
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });
  try {
    render(<LegalLocaleScroll />);
    assert.equal(en.calls, 1);
    assert.equal(pt.calls, 0);
  } finally {
    cleanup();
  }
});

test("does not scroll on a pt-BR load, but returns to the top version when switching back", () => {
  const en = scrollSpy("en");
  const pt = scrollSpy("pt-br");
  try {
    render(<LegalLocaleScroll />);
    assert.equal(en.calls + pt.calls, 0);
    act(() => {
      usePreferencesStore.getState().setLocale("en");
    });
    assert.equal(en.calls, 1);
    act(() => {
      usePreferencesStore.getState().setLocale("pt-br");
    });
    assert.equal(pt.calls, 1);
  } finally {
    cleanup();
  }
});

test("an explicit hash prevents the locale scroll", () => {
  const en = scrollSpy("en");
  window.location.hash = "pt-br";
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });
  try {
    render(<LegalLocaleScroll />);
    assert.equal(en.calls, 0);
  } finally {
    cleanup();
  }
});
