import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { act, renderHook } from "@testing-library/react";
import { useUrlSearchParams } from "./use-url-params.ts";

// SIG-1714: the lesson route reads URL params from state (CourseView
// pattern) so the ISR prerender never bails out. The effect syncs from
// the address on mount and on popstate.
function setTestUrl(path: string) {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    `http://localhost${path}`,
  );
}

before(() => {
  setupDom();
});

after(async () => {
  await teardownDom();
});

test("useUrlSearchParams syncs the study filter (and drill params) from the address on mount", () => {
  setTestUrl("/courses/curso-x/v1?linhas=priority&modo=treinar&move=e2e4");
  const { result } = renderHook(() => useUrlSearchParams());
  assert.equal(result.current.get("linhas"), "priority");
  assert.equal(result.current.get("modo"), "treinar");
  assert.equal(result.current.get("move"), "e2e4");
});

test("useUrlSearchParams follows popstate (Back/Forward)", () => {
  setTestUrl("/courses/curso-x/v1?linhas=priority");
  const { result } = renderHook(() => useUrlSearchParams());
  assert.equal(result.current.get("linhas"), "priority");
  setTestUrl("/courses/curso-x/v1");
  act(() => {
    window.dispatchEvent(new window.Event("popstate"));
  });
  assert.equal(result.current.get("linhas"), null);
});
