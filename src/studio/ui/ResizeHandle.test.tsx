// SIG-1704: ResizeHandle generalized beyond the Studio sidebar — custom
// limits, a right-hand panel, keyboard steps/Home/End and double-click reset —
// while the Studio call site (no new props) keeps its sidebar behaviour.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";

after(() => teardownDom());
afterEach(() => cleanup());
beforeEach(() => {
  setupDom();
  window.localStorage.clear();
});

const { ResizeHandle } = await import("./ResizeHandle.tsx");

function separator(container: HTMLElement): HTMLElement {
  const handle = container.querySelector('[role="separator"]');
  assert.ok(handle, "the separator renders");
  return handle as HTMLElement;
}

/** A left panel measured from its left edge, like the Studio sidebar. */
function LeftPanelHarness({ onResize }: { onResize: (width: number) => void }) {
  const ref = useRef<HTMLElement | null>(null);
  return (
    <div>
      <section ref={ref} data-testid="sidebar" />
      <ResizeHandle sidebarRef={ref} sidebarWidth={256} onResize={onResize} />
    </div>
  );
}

/** A right panel measured from its right edge, like the course study panel. */
function RightPanelHarness({
  onResize,
  onReset,
  value = 420,
}: {
  onResize: (width: number) => void;
  onReset?: () => void;
  value?: number;
}) {
  const ref = useRef<HTMLElement | null>(null);
  return (
    <div>
      <ResizeHandle
        panelRef={ref}
        value={value}
        onResize={onResize}
        onReset={onReset}
        min={340}
        max={620}
        defaultWidth={420}
        side="right"
        keyboardStep={16}
        ariaLabel="Resize lesson panel"
      />
      <section ref={ref} data-testid="panel" />
    </div>
  );
}

function stubRect(element: Element, rect: { left: number; right: number }) {
  (element as HTMLElement).getBoundingClientRect = () =>
    ({
      x: rect.left,
      y: 0,
      width: rect.right - rect.left,
      height: 600,
      top: 0,
      right: rect.right,
      bottom: 600,
      left: rect.left,
      toJSON: () => ({}),
    }) as DOMRect;
}

test("with no new props the Studio sidebar defaults and keyboard behaviour are unchanged", () => {
  const widths: number[] = [];
  const { container } = render(<LeftPanelHarness onResize={(w) => widths.push(w)} />);
  const handle = separator(container);
  assert.equal(handle.getAttribute("aria-orientation"), "vertical");
  assert.equal(handle.getAttribute("aria-valuenow"), "256");
  assert.equal(handle.getAttribute("aria-valuemin"), "160");
  // 40% of the 1024px test viewport bounds the maximum, as before.
  assert.equal(handle.getAttribute("aria-valuemax"), "409");
  assert.ok((handle.getAttribute("aria-label") ?? "").length > 0);

  fireEvent.keyDown(handle, { key: "ArrowRight" });
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  fireEvent.keyDown(handle, { key: "ArrowRight", shiftKey: true });
  fireEvent.keyDown(handle, { key: "Home" });
  fireEvent.keyDown(handle, { key: "End" });
  assert.deepEqual(widths, [264, 248, 272, 160, 409]);
});

test("the Studio sidebar drag still measures from the sidebar's left edge and clamps", () => {
  const widths: number[] = [];
  const { container } = render(<LeftPanelHarness onResize={(w) => widths.push(w)} />);
  const panel = container.querySelector('[data-testid="sidebar"]');
  assert.ok(panel);
  stubRect(panel, { left: 100, right: 356 });
  const handle = separator(container);
  fireEvent.pointerDown(handle, { button: 0, clientX: 356, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: 400, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: 50, pointerId: 1 });
  fireEvent.pointerUp(handle, { clientX: 50, pointerId: 1 });
  assert.deepEqual(widths, [300, 160]);
});

test("custom limits and label drive the ARIA values", () => {
  const { container } = render(<RightPanelHarness onResize={() => {}} />);
  const handle = separator(container);
  assert.equal(handle.getAttribute("aria-label"), "Resize lesson panel");
  assert.equal(handle.getAttribute("aria-valuemin"), "340");
  assert.equal(handle.getAttribute("aria-valuemax"), "620");
  assert.equal(handle.getAttribute("aria-valuenow"), "420");
});

test("on the right side ArrowLeft widens and ArrowRight narrows, in 16px steps (Shift doubles)", () => {
  const widths: number[] = [];
  const { container } = render(<RightPanelHarness onResize={(w) => widths.push(w)} />);
  const handle = separator(container);
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  fireEvent.keyDown(handle, { key: "ArrowLeft", shiftKey: true });
  assert.deepEqual(widths, [436, 404, 452]);
});

test("Home and End go to the custom min and max, and arrows clamp at the limits", () => {
  const widths: number[] = [];
  const { container } = render(<RightPanelHarness onResize={(w) => widths.push(w)} />);
  const handle = separator(container);
  fireEvent.keyDown(handle, { key: "Home" });
  fireEvent.keyDown(handle, { key: "End" });
  assert.deepEqual(widths, [340, 620]);

  cleanup();
  const clamped: number[] = [];
  const atMax = render(<RightPanelHarness value={620} onResize={(w) => clamped.push(w)} />);
  fireEvent.keyDown(separator(atMax.container), { key: "ArrowLeft" });
  assert.deepEqual(clamped, [620]);
});

test("double-click and Enter call onReset when given, without resizing", () => {
  const widths: number[] = [];
  let resets = 0;
  const { container } = render(
    <RightPanelHarness
      value={500}
      onResize={(w) => widths.push(w)}
      onReset={() => {
        resets += 1;
      }}
    />,
  );
  const handle = separator(container);
  fireEvent.doubleClick(handle);
  fireEvent.keyDown(handle, { key: "Enter" });
  assert.equal(resets, 2);
  assert.deepEqual(widths, []);
});

test("without onReset, double-click resets to the custom default width", () => {
  const widths: number[] = [];
  const { container } = render(<RightPanelHarness value={500} onResize={(w) => widths.push(w)} />);
  fireEvent.doubleClick(separator(container));
  assert.deepEqual(widths, [420]);
});

test("dragging left widens a right-hand panel measured from its right edge, clamped to the custom limits", () => {
  const widths: number[] = [];
  const { container } = render(<RightPanelHarness onResize={(w) => widths.push(w)} />);
  const panel = container.querySelector('[data-testid="panel"]');
  assert.ok(panel);
  stubRect(panel, { left: 580, right: 1000 });
  const handle = separator(container);
  fireEvent.pointerDown(handle, { button: 0, clientX: 580, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: 480, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: 990, pointerId: 1 });
  fireEvent.pointerUp(handle, { clientX: 990, pointerId: 1 });
  // 1000-480=520 (widened by dragging left), then clamped to 620 and 340.
  assert.deepEqual(widths, [520, 620, 340]);
});
