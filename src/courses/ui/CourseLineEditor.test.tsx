import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { useState } from "react";
import { setupDom, teardownDom } from "@/src/test-utils/dom";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { importPgn } from "@/src/chess/pgn";
import { useStudioStore } from "@/src/store/studio-store";
import { CourseLineEditor } from "./CourseLineEditor";

before(() => setupDom());
afterEach(() => cleanup());
after(() => teardownDom());

test("authors play a move on Studio's board, annotate it and reopen the saved PGN", () => {
  const priorId = useStudioStore.getState().active().id;
  function Draft() {
    const [pgn, setPgn] = useState("");
    const [open, setOpen] = useState(true);
    return (
      <>
        <button onClick={() => setOpen(!open)}>Toggle editor</button>
        <output>{pgn}</output>
        {open && <CourseLineEditor line={{ id: "line", title: "Line", pgn }}
          chapters={[]} color="white" locale="en" onPgn={setPgn} />}
      </>
    );
  }
  const view = render(<Draft />);
  function square(name: string) {
    const element = view.container.querySelector(`[data-square="${name}"]`);
    assert.ok(element);
    return element;
  }
  fireEvent.click(square("e2"));
  fireEvent.click(square("e4"));
  const editor = within(view.getByRole("region", { name: "Line board" }));
  fireEvent.click(editor.getByRole("checkbox", { name: "Key move" }));
  fireEvent.click(editor.getByRole("button", { name: "!!", exact: true }));
  fireEvent.click(editor.getByRole("button", { name: "Comment before the move" }));
  const comment = editor.getByRole("textbox");
  fireEvent.change(comment, { target: { value: "Fight for the center" } });
  fireEvent.blur(comment);
  const pgn = view.container.querySelector("output")?.textContent ?? "";
  const move = importPgn(pgn).tree.children[0];
  assert.equal(move?.san, "e4");
  assert.equal(move?.keyMove, true);
  assert.equal(move?.commentBefore, "Fight for the center");
  assert.deepEqual(move?.nags, [3]);
  const toggle = view.getByRole("button", { name: "Toggle editor" });
  fireEvent.click(toggle);
  assert.equal(useStudioStore.getState().active().id, priorId);
  fireEvent.click(toggle);
  assert.equal((editorFor(view).getByRole("checkbox", { name: "Key move" }) as HTMLInputElement).checked, true);
});

function editorFor(view: ReturnType<typeof render>) {
  return within(view.getByRole("region", { name: "Line board" }));
}
