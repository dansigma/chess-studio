import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "../store/slices/settings.ts";
import { useStudioStore } from "../store/studio-store.ts";
import type { CourseChapter } from "./types.ts";

before(() => {
  setupDom();
  useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "en" } });
});
after(() => teardownDom());
afterEach(() => cleanup());

const { ChapterDraft } = await import("./ChapterDraft.tsx");

const chapter: CourseChapter = {
  id: "c1",
  title: "Openings",
  variations: [
    { id: "v1", title: "One", pgn: "1. e4 e5" },
    { id: "v2", title: "Two", pgn: "1. d4 d5" },
    { id: "v3", title: "Three", pgn: "1. c4 e5" },
  ],
};

function setup() {
  const calls = { moves: [] as unknown[], dups: [] as string[][], dels: [] as string[][], sorts: [] as string[] };
  const noop = () => {};
  const view = render(
    <ChapterDraft
      chapter={chapter}
      chapters={[chapter]}
      editingLine={null}
      onEditLine={noop}
      index={0}
      total={1}
      error={null}
      onTitle={noop}
      onDescription={noop}
      onVideo={noop}
      onKind={noop}
      onAddExercise={noop}
      onMove={noop}
      onReorder={noop}
      onDuplicate={noop}
      onRemove={noop}
      color="white"
      onImport={noop}
      onAddLine={noop}
      onVariationTitle={noop}
      onVariationPgn={noop}
      onVariationMetadata={noop}
      onMoveVariation={noop}
      onReorderVariation={noop}
      onDuplicateVariation={noop}
      onRemoveVariation={noop}
      bulk={{
        targets: [{ id: "c2", title: "Other" }],
        onMoveLines: (ids, target) => calls.moves.push([ids, target]),
        onDuplicateLines: (ids) => calls.dups.push(ids),
        onDeleteLines: (ids) => calls.dels.push(ids),
        onSort: (by) => calls.sorts.push(by),
        onExport: noop,
      }}
    />,
  );
  return { calls, view };
}

test("select all selects every line and shows the count", () => {
  const { view } = setup();
  fireEvent.click(view.getByLabelText("Select all lines"));
  for (const box of view.getAllByLabelText("Select line")) assert.equal((box as HTMLInputElement).checked, true);
  assert.ok(view.getByText("3 selected"));
  fireEvent.click(view.getByLabelText("Select all lines"));
  assert.equal(view.queryByText("3 selected"), null);
});

test("moves the chosen lines to a new chapter in one action", () => {
  const { calls, view } = setup();
  fireEvent.click(view.getByLabelText("Select all lines"));
  fireEvent.change(view.getByLabelText("Move to…"), { target: { value: "__new__" } });
  fireEvent.click(view.getByRole("button", { name: "Move" }));
  assert.deepEqual(calls.moves, [[["v1", "v2", "v3"], { newChapterTitle: "New chapter" }]]);
  assert.equal(view.queryByText("3 selected"), null);
});

test("duplicates and deletes only the selected lines", () => {
  const { calls, view } = setup();
  const boxes = view.getAllByLabelText("Select line");
  fireEvent.click(boxes[0]);
  fireEvent.click(boxes[2]);
  fireEvent.click(view.getByRole("button", { name: "Duplicate selected" }));
  assert.deepEqual(calls.dups, [["v1", "v3"]]);
  fireEvent.click(view.getAllByLabelText("Select line")[1]);
  fireEvent.click(view.getByRole("button", { name: "Delete selected" }));
  assert.deepEqual(calls.dels, [["v2"]]);
});

test("sorts lines from the toolbar", () => {
  const { calls, view } = setup();
  fireEvent.change(view.getByLabelText("Sort lines…"), { target: { value: "length" } });
  assert.deepEqual(calls.sorts, ["length"]);
});
