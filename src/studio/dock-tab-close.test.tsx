// SIG-1752: dock tab close buttons carry a localized accessible name in both
// locales (dockview's React default tab hardcoded "Close tab").
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StudioTab } from "./StudioDock.tsx";
import { useStudioStore } from "@/src/store/studio-store.ts";
import type { DockviewApi, IDockviewPanelHeaderProps } from "dockview-react";

before(() => setupDom());
afterEach(() => cleanup());
after(() => teardownDom());

function stubProps(id: string, title: string, onClose: () => void): IDockviewPanelHeaderProps {
  const disposable = { dispose() {} };
  const api = {
    id,
    title,
    isPinned: false,
    onDidTitleChange: () => disposable,
    onDidChangePinned: () => disposable,
    close: onClose,
  };
  return {
    api,
    containerApi: {} as DockviewApi,
    params: {},
    tabLocation: "header",
  } as unknown as IDockviewPanelHeaderProps;
}

function setLocale(locale: "en" | "pt-br"): void {
  useStudioStore.setState((state) => ({ settings: { ...state.settings, locale } }));
}

test("SIG-1752: close button announces 'Close tab <title>' in en and closes the panel", () => {
  setLocale("en");
  let closes = 0;
  render(<StudioTab {...stubProps("engine", "Engine", () => { closes += 1; })} />);
  fireEvent.click(screen.getByRole("button", { name: "Close tab Engine" }));
  assert.equal(closes, 1);
});

test("SIG-1752: close button announces 'Fechar a aba <title>' in pt-br", () => {
  setLocale("pt-br");
  let closes = 0;
  render(<StudioTab {...stubProps("engine", "Engine", () => { closes += 1; })} />);
  fireEvent.click(screen.getByRole("button", { name: "Fechar a aba Engine" }));
  assert.equal(closes, 1);
});

test("SIG-1752: board tab close label carries the localized board title in pt-br", () => {
  setLocale("pt-br");
  render(<StudioTab {...stubProps("board:b1", "Tabuleiro · 3", () => {})} />);
  assert.ok(screen.getByText("Tabuleiro · 3"));
  assert.ok(screen.getByRole("button", { name: "Fechar a aba Tabuleiro · 3" }));
});
