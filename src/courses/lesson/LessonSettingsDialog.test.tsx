// SIG-1792: the lesson gear dialog — localized trigger and controls, live
// patches, reset to today's defaults, Escape/focus restore, and the
// per-device persistence behind `useLessonSettings`.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

before(() => setupDom());
after(async () => {
  await teardownDom();
});
afterEach(() => cleanup());

const { LessonSettingsDialog, LessonSettingsTrigger } = await import("./LessonSettingsDialog.tsx");
const {
  LESSON_SETTINGS_DEFAULTS,
  LESSON_SETTINGS_KEY,
  parseLessonSettings,
  useLessonSettings,
} = await import("./lesson-settings.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

beforeEach(() => {
  act(() => {
    useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "en", moveSound: false } });
  });
  window.localStorage.clear();
});

function Harness({ locale = "en" as const }: { locale?: "en" | "pt-br" }) {
  const [open, setOpen] = useState(false);
  const [settings, update, reset] = useLessonSettings();
  return (
    <>
      <LessonSettingsTrigger locale={locale} onOpen={() => setOpen(true)} />
      {open ? (
        <LessonSettingsDialog
          locale={locale}
          settings={settings}
          onChange={update}
          onReset={reset}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

test("the gear opens a localized dialog with today's defaults (EN)", () => {
  render(<Harness />);
  const trigger = screen.getByRole("button", { name: "Lesson settings" });
  assert.equal(trigger.getAttribute("aria-haspopup"), "dialog");
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Lesson settings" });
  assert.ok(dialog.contains(screen.getByLabelText("Teach speed")));
  assert.ok(dialog.contains(screen.getByLabelText("Quiz speed")));
  assert.equal(screen.getByLabelText<HTMLInputElement>("Highlight legal moves").checked, true);
  assert.equal(screen.getByLabelText<HTMLInputElement>("Guided key move while learning").checked, true);
  assert.equal(screen.getByLabelText<HTMLInputElement>("Guided key move while reviewing").checked, false);
  assert.equal(screen.getByLabelText<HTMLInputElement>("Retry a wrong move immediately").checked, false);
  // Attempts only matter with immediate retry on.
  assert.equal(screen.getByLabelText<HTMLInputElement>("Attempts before showing the answer").disabled, true);
});

test("the same dialog is fully localized in PT-BR", () => {
  render(<Harness locale="pt-br" />);
  fireEvent.click(screen.getByRole("button", { name: "Configurações da lição" }));
  assert.ok(screen.getByRole("dialog", { name: "Configurações da lição" }));
  assert.ok(screen.getByLabelText("Velocidade ao aprender"));
  assert.ok(screen.getByLabelText("Destacar lances legais"));
  assert.ok(screen.getByLabelText("Tentativas antes de mostrar a resposta"));
  assert.ok(screen.getByRole("button", { name: "Restaurar configurações da lição" }));
});

test("sliders and toggles patch the stored preferences live", () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Lesson settings" }));

  fireEvent.change(screen.getByLabelText("Teach speed"), { target: { value: "1.5" } });
  fireEvent.change(screen.getByLabelText("Quiz speed"), { target: { value: "0.5" } });
  let stored = parseLessonSettings(window.localStorage.getItem(LESSON_SETTINGS_KEY));
  assert.equal(stored.teachSpeed, 1.5);
  assert.equal(stored.quizSpeed, 0.5);
  assert.equal(window.localStorage.getItem(LESSON_SETTINGS_KEY)?.includes("1.5"), true);

  fireEvent.click(screen.getByLabelText<HTMLInputElement>("Highlight legal moves"));
  fireEvent.click(screen.getByLabelText<HTMLInputElement>("Guided key move while reviewing"));
  fireEvent.click(screen.getByLabelText<HTMLInputElement>("Retry a wrong move immediately"));
  stored = parseLessonSettings(window.localStorage.getItem(LESSON_SETTINGS_KEY));
  assert.equal(stored.highlightLegalMoves, false);
  assert.equal(stored.guidedWhileReviewing, true);
  assert.equal(stored.immediateRetry, true);

  const attempts = screen.getByLabelText<HTMLInputElement>("Attempts before showing the answer");
  assert.equal(attempts.disabled, false);
  fireEvent.change(attempts, { target: { value: "3" } });
  assert.equal(parseLessonSettings(window.localStorage.getItem(LESSON_SETTINGS_KEY)).maxAttempts, 3);
});

test("reset removes the stored record and restores today's defaults in the open dialog", () => {
  window.localStorage.setItem(
    LESSON_SETTINGS_KEY,
    JSON.stringify({ ...LESSON_SETTINGS_DEFAULTS, teachSpeed: 2, immediateRetry: true, maxAttempts: 5 }),
  );
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Lesson settings" }));
  assert.equal(screen.getByLabelText<HTMLInputElement>("Teach speed").value, "2");

  fireEvent.click(screen.getByRole("button", { name: "Reset lesson settings" }));
  assert.equal(window.localStorage.getItem(LESSON_SETTINGS_KEY), null);
  assert.equal(screen.getByLabelText<HTMLInputElement>("Teach speed").value, "1");
  assert.equal(screen.getByLabelText<HTMLInputElement>("Retry a wrong move immediately").checked, false);
  assert.equal(screen.getByLabelText<HTMLInputElement>("Attempts before showing the answer").value, "1");
});

test("Escape closes the dialog and restores focus to the gear trigger", () => {
  render(<Harness />);
  const trigger = screen.getByRole("button", { name: "Lesson settings" });
  trigger.focus();
  fireEvent.click(trigger);
  assert.ok(screen.getByRole("dialog", { name: "Lesson settings" }));
  assert.ok(
    (screen.getByRole("dialog") as HTMLElement).contains(document.activeElement),
    "focus moves inside the dialog",
  );
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
  assert.equal(document.activeElement, trigger);
});

test("a stored record is honored on open and out-of-range values clamp", () => {
  window.localStorage.setItem(
    LESSON_SETTINGS_KEY,
    JSON.stringify({ teachSpeed: 99, maxAttempts: 0, immediateRetry: true }),
  );
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Lesson settings" }));
  assert.equal(screen.getByLabelText<HTMLInputElement>("Teach speed").value, "2");
  assert.equal(screen.getByLabelText<HTMLInputElement>("Attempts before showing the answer").value, "1");
});

test("the hook writer rejects corrupt merges instead of persisting them", () => {
  function Probe() {
    const [settings, update] = useLessonSettings();
    return (
      <button
        type="button"
        onClick={() => update({ immediateRetry: true, maxAttempts: 99 })}
      >
        {settings.immediateRetry ? "on" : "off"}:{settings.maxAttempts}
      </button>
    );
  }
  render(<Probe />);
  fireEvent.click(screen.getByRole("button", { name: "off:1" }));
  assert.equal(screen.getByRole("button", { name: "on:5" }).textContent, "on:5");
  assert.equal(parseLessonSettings(window.localStorage.getItem(LESSON_SETTINGS_KEY)).maxAttempts, 5);
});
