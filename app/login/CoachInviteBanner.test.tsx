// SIG-1760: the login invite banner appears only for a validated
// coach-invite `next`, in both locales, and never echoes the raw token.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";

before(() => setupDom());
after(async () => {
  await teardownDom();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const { CoachInviteBanner } = await import("./CoachInviteBanner.tsx");

test("SIG-1760: pt-br banner for a coach-invite next, without the raw token", () => {
  render(<CoachInviteBanner locale="pt-br" next="/coach-invite/tok-secret-123" />);
  const banner = screen.getByRole("status");
  assert.equal(banner.textContent, "Você foi convidado por um treinador — crie sua conta ou entre");
  assert.ok(!banner.textContent.includes("tok-secret-123"));
});

test("SIG-1760: en banner for a coach-invite next with a query string", () => {
  render(<CoachInviteBanner locale="en" next="/coach-invite/abc123?x=1" />);
  const banner = screen.getByRole("status");
  assert.equal(banner.textContent, "You've been invited by a coach — create your account or sign in");
  assert.ok(!banner.textContent.includes("abc123"));
});

test("SIG-1760: no banner for any other next", () => {
  for (const next of [
    "/studio",
    "/courses",
    "/puzzles/play?mode=daily",
    "",
    "/coach-invite",
    "/coach-invitex/abc123",
    "//evil.example/coach-invite/abc123",
    "https://evil.example/coach-invite/abc123",
  ]) {
    const { container } = render(<CoachInviteBanner locale="pt-br" next={next} />);
    assert.equal(container.firstChild, null, `next=${next} must not render the banner`);
    assert.equal(screen.queryByRole("status"), null);
    cleanup();
  }
});
