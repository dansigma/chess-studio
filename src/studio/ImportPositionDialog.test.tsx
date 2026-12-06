import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom";
import { cleanup, createEvent, fireEvent, render, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import type { ImagePosition } from "@/src/chess/image-to-fen";
import { Dialog } from "./ui/Dialog";

const position: ImagePosition = {
  fen: "4k3/8/8/8/8/8/8/4K3 w - - 0 1",
  confidence: 0.9,
  reliable: true,
  plausible: true,
  orientation: "white",
};
const recognizePositionImage = mock.fn<(file: Blob) => Promise<ImagePosition | null>>(async () => position);
class UnreadablePositionImage extends Error {}
mock.module("@/src/chess/image-to-fen", {
  namedExports: { recognizePositionImage, UnreadablePositionImage, warmUpImageScan: () => undefined },
});
const { default: ImportPositionDialog } = await import("./ImportPositionDialog.tsx");

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());
beforeEach(() => {
  recognizePositionImage.mock.resetCalls();
  recognizePositionImage.mock.mockImplementation(async () => position);
});

function mount({ nested = false } = {}) {
  const onApply = mock.fn();
  const onOuterClose = mock.fn();
  function Harness() {
    const [open, setOpen] = useState(true);
    const dialog = open && <ImportPositionDialog locale="en" onClose={() => setOpen(false)} onApply={(result) => {
      onApply(result);
      setOpen(false);
    }} />;
    return nested ? <Dialog title="Outer" onClose={onOuterClose}><input aria-label="Outer input" />{dialog}</Dialog> : dialog;
  }
  render(<Harness />);
  return { onApply, onOuterClose, page: within(document.body) };
}

function file() {
  return new File(["image"], "board.png", { type: "image/png" });
}

function pickImage() {
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file()] } });
}

test("a reliable file read applies the position and closes the image dialog", async () => {
  const { onApply, page } = mount();
  pickImage();
  await waitFor(() => assert.ok(!page.queryByRole("dialog")));
  assert.deepEqual(onApply.mock.calls[0].arguments, [position]);
});

test("a doubtful read waits for explicit application", async () => {
  const doubtful = { ...position, confidence: 0.58, reliable: false, orientation: "black" } as const;
  recognizePositionImage.mock.mockImplementation(async () => doubtful);
  const { onApply, page } = mount();
  pickImage();
  await page.findByText("Minimum confidence 58%");
  assert.ok(page.getByText(/Read from Black/));
  assert.equal(onApply.mock.callCount(), 0);
  fireEvent.click(page.getByRole("button", { name: "Apply anyway" }));
  assert.deepEqual(onApply.mock.calls[0].arguments, [doubtful]);
  assert.ok(!page.queryByRole("dialog"));
});

test("an image without a board reports an error without applying", async () => {
  recognizePositionImage.mock.mockImplementation(async () => null);
  const { onApply, page } = mount();
  pickImage();
  assert.match((await page.findByRole("alert")).textContent ?? "", /No board found/);
  assert.equal(onApply.mock.callCount(), 0);
});

test("paste skips inputs and reads the clipboard image elsewhere in the dialog", async () => {
  const { onApply, page } = mount({ nested: true });
  const clipboardData = { files: [file()] };
  page.getByRole("textbox").focus();
  let paste = createEvent.paste(document.body, { clipboardData });
  fireEvent(document.body, paste);
  assert.equal(paste.defaultPrevented, false);
  assert.equal(recognizePositionImage.mock.callCount(), 0);

  const picker = page.getByRole("button", { name: "Choose image" });
  picker.focus();
  paste = createEvent.paste(picker, { clipboardData });
  fireEvent(picker, paste);
  assert.equal(paste.defaultPrevented, true);
  await waitFor(() => assert.equal(onApply.mock.callCount(), 1));
});

test("paste reads a screenshot exposed only through clipboard items", async () => {
  const { onApply, page } = mount();
  const image = file();
  const clipboardData = { files: [], items: [{ kind: "file", type: "image/png", getAsFile: () => image }] };
  const picker = page.getByRole("button", { name: "Choose image" });
  picker.focus();
  const paste = createEvent.paste(picker, { clipboardData });
  fireEvent(picker, paste);
  assert.equal(paste.defaultPrevented, true);
  await waitFor(() => assert.equal(onApply.mock.callCount(), 1));
  assert.equal(recognizePositionImage.mock.calls[0].arguments[0], image);
});

test("cancel during a read closes the dialog and discards the result", async () => {
  let finish: (value: ImagePosition) => void = () => {};
  recognizePositionImage.mock.mockImplementation(() => new Promise<ImagePosition>((resolve) => { finish = resolve; }));
  const { onApply, page } = mount();
  pickImage();
  await page.findByRole("status");
  fireEvent.click(page.getByRole("button", { name: "Cancel" }));
  assert.ok(!page.queryByRole("dialog"));
  finish(position);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(onApply.mock.callCount(), 0);
});

test("dropping a non-image file reports it as unreadable without reading", async () => {
  const { onApply, page } = mount();
  const pdf = new File(["%PDF"], "book.pdf", { type: "application/pdf" });
  fireEvent.drop(page.getByRole("button", { name: "Choose image" }), { dataTransfer: { files: [pdf] } });
  assert.match((await page.findByRole("alert")).textContent ?? "", /Could not open this image/);
  assert.equal(recognizePositionImage.mock.callCount(), 0);
  assert.equal(onApply.mock.callCount(), 0);
});

test("Escape closes only the top dialog", () => {
  const { onOuterClose, page } = mount({ nested: true });
  fireEvent.keyDown(window, { key: "Escape" });
  assert.ok(page.getByRole("dialog", { name: "Outer" }));
  assert.ok(!page.queryByRole("dialog", { name: /Import a position/ }));
  assert.equal(onOuterClose.mock.callCount(), 0);
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(onOuterClose.mock.callCount(), 1);
});

test("a runtime failure can retry the same file", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  recognizePositionImage.mock.mockImplementationOnce(async () => { throw new Error("model unavailable"); });
  const { onApply, page } = mount();
  pickImage();
  assert.match((await page.findByRole("alert")).textContent ?? "", /Could not read the image/);
  assert.equal(onApply.mock.callCount(), 0);
  assert.equal(logged.mock.callCount(), 1);
  fireEvent.click(page.getByRole("button", { name: "Try again" }));
  await waitFor(() => assert.equal(onApply.mock.callCount(), 1));
  assert.equal(recognizePositionImage.mock.calls[0].arguments[0], recognizePositionImage.mock.calls[1].arguments[0]);
});
