import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CourseVariation, VariationProgress } from "../types.ts";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { LineCard } = await import("./LineCard.tsx");

const NOW = new Date("2026-01-10T12:00:00Z");
const PAST = "2026-01-09T00:00:00Z";
const FUTURE = "2026-01-20T00:00:00Z";

const variations: CourseVariation[] = [
  { id: "a", title: "Abertura", pgn: "" },
  { id: "b", title: "Meio-jogo", pgn: "" },
  { id: "c", title: "Final", pgn: "" },
];

const progress: Record<string, VariationProgress> = {
  b: { step: 4, learned: true, reviewLevel: 1, reviewDueAt: FUTURE },
  c: { step: 4, learned: true, reviewLevel: 1, reviewDueAt: PAST },
};

function view(locale: "en" | "pt-br" = "pt-br") {
  return render(
    <ul>
      {variations.map((variation, index) => (
        <LineCard
          key={variation.id}
          courseSlug="caro"
          variation={variation}
          number={index + 1}
          progress={progress}
          locale={locale}
          now={NOW}
        />
      ))}
    </ul>,
  ).container;
}

test("line card shows the order, the title and the status badge", () => {
  const cards = [...view().querySelectorAll("li")];
  assert.equal(cards.length, 3);
  const texts = cards.map((card) => card.textContent ?? "");
  assert.match(texts[0], /1/);
  assert.match(texts[0], /Abertura/);
  assert.match(texts[0], /Não aprendida/);
  assert.match(texts[1], /2/);
  assert.match(texts[1], /Meio-jogo/);
  assert.match(texts[1], /Em aprendizado/);
  assert.match(texts[2], /3/);
  assert.match(texts[2], /Final/);
  assert.match(texts[2], /Em aprendizado/);
});

test("line card opens the lesson and exposes the order to screen readers", () => {
  const cards = [...view().querySelectorAll("li")];
  assert.deepEqual(
    cards.map((card) => card.querySelector("a[data-line-open]")?.getAttribute("href")),
    ["/courses/caro/a", "/courses/caro/b", "/courses/caro/c"],
  );
  assert.match(cards[0].textContent ?? "", /Linha 1/);
  assert.equal(cards[0].querySelector("[aria-hidden]")?.textContent, "1");
});

test("line badges render in English too", () => {
  const texts = [...view("en").querySelectorAll("li")].map((card) => card.textContent ?? "");
  assert.match(texts[0], /Not learned/);
  assert.match(texts[1], /Learning/);
  assert.match(texts[2], /Learning/);
});

function one(props: Partial<Parameters<typeof LineCard>[0]> = {}, value: CourseVariation = variations[0]) {
  return render(
    <ul>
      <LineCard courseSlug="caro" variation={value} number={1} progress={progress} locale="en" now={NOW} {...props} />
    </ul>,
  ).container;
}

test("one contextual button: Learn N, Review N or View", () => {
  const learn = one({ newMoveCount: 3 });
  assert.equal(learn.querySelector("a[data-line-learn]")?.textContent, "Learn 3");
  assert.equal(learn.querySelectorAll("a[data-line-learn], a[data-line-review], a[data-line-view]").length, 1);
  const review = one({}, variations[2]);
  assert.equal(review.querySelector("a[data-line-review]")?.getAttribute("href"), "/courses/caro/revisar?linha=c");
  assert.equal(review.querySelectorAll("a[data-line-learn], a[data-line-review], a[data-line-view]").length, 1);
  cleanup();
  assert.equal(one({}, variations[1]).querySelector("a[data-line-view]")?.textContent, "View");
});

test("SIG-1703: Aprender CTA hides the default Não aprendida pill", () => {
  const c = one({ newMoveCount: 3 });
  assert.ok(c.querySelector("a[data-line-learn]"), "Aprender CTA shows");
  assert.equal(c.querySelector("a[data-line-learn]")?.textContent, "Learn 3");
  assert.ok(!(c.textContent ?? "").includes("Not learned"), "status pill hidden while CTA is Learn");
  cleanup();
  // Without new moves the CTA is Ver and the pill is back.
  const view = one({});
  assert.ok(view.querySelector("a[data-line-view]"));
  assert.match(view.textContent ?? "", /Not learned/);
  assert.ok(view.querySelector("a[data-line-view] svg"), "Ver carries the BookOpen icon");
});

test("SIG-1703: notation is dense tabular text with muted move numbers", () => {
  const c = one({ notation: "1. e4 c6 2. d4 d5" });
  const notation = c.querySelector("[data-line-notation]");
  assert.equal(notation?.textContent, "1. e4 c6 2. d4 d5");
  assert.ok(notation?.className.includes("text-dense"), "dense notation");
  assert.ok(notation?.className.includes("tabular-nums"), "tabular numbers");
  const muted = [...(notation?.querySelectorAll("span") ?? [])].map((span) => span.textContent);
  assert.deepEqual(muted, ["1.", "2."], "only the move numbers are wrapped");
  assert.ok([...(notation?.querySelectorAll("span") ?? [])].every((span) => span.className.includes("text-studio-faint")));
});

test("shows the notation and the tags; informational lines only offer View", () => {
  const c = one({ notation: "1. e4 c6 2. d4 d5" }, { id: "i", title: "Plano", pgn: "", kind: "informational", priority: true, quickstart: true });
  assert.equal(c.querySelector("[data-line-notation]")?.textContent, "1. e4 c6 2. d4 d5");
  assert.deepEqual([...c.querySelectorAll("[data-line-tag]")].map((tag) => tag.textContent), ["Priority", "Quickstart", "Informational"]);
  assert.ok(c.querySelector("a[data-line-view]"));
  assert.equal(c.querySelector("[data-line-pause]"), null);
});

test("menu pauses and resets (with confirmation)", async () => {
  const calls: string[] = [];
  const c = one({
    onPause: async (id, paused) => { calls.push(`pause ${id} ${paused}`); return null; },
    onReset: async (id) => { calls.push(`reset ${id}`); return null; },
  });
  const { fireEvent } = await import("@testing-library/react");
  fireEvent.click(screen.getByRole("button", { name: "Options for Abertura" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Pause line" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Reset progress" }));
  assert.deepEqual(calls, ["pause a true"]);
  fireEvent.click(c.querySelector("[data-line-reset-confirm]")!);
  assert.deepEqual(calls, ["pause a true", "reset a"]);
});

// SIG-1697: the ⋯ menu closes on Escape and on an outside click, like Studio menus.
test("line menu closes on Escape and on an outside click", async () => {
  const c = one({ onPause: async () => null, onReset: async () => null });
  const { fireEvent } = await import("@testing-library/react");
  const trigger = screen.getByRole("button", { name: "Options for Abertura" });
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  fireEvent.click(trigger);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.ok(screen.getByRole("menuitem", { name: "Pause line" }));
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  assert.equal(screen.queryByRole("menuitem", { name: "Pause line" }), null);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");

  fireEvent.click(trigger);
  assert.ok(screen.getByRole("menuitem", { name: "Pause line" }));
  fireEvent.click(c.querySelector("button.fixed")!);
  assert.equal(screen.queryByRole("menuitem", { name: "Pause line" }), null);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
});

// SIG-1788: the line menu links straight into Read Mode for trainable
// lines; informational lines already open the reader, so they get no entry.
test("line menu offers Read line into ?modo=leitura for trainable lines only", () => {
  const c = one({ onPause: async () => null });
  fireEvent.click(screen.getByRole("button", { name: "Options for Abertura" }));
  const read = screen.getByRole("menuitem", { name: "Read line" });
  assert.equal(read.getAttribute("href"), "/courses/caro/a?modo=leitura");
  assert.ok(c.querySelector("a[data-line-read]"));
  cleanup();

  one({ onPause: async () => null }, { id: "i", title: "Plano", pgn: "", kind: "informational" });
  assert.equal(screen.queryByRole("button", { name: "Options for Plano" }), null);
});

test("a paused line offers Resume and no Learn/Review", () => {
  const c = one({ newMoveCount: 2, onPause: async () => null }, { ...variations[0], id: "p" });
  assert.ok(c.querySelector("a[data-line-learn]"));
  cleanup();
  const paused = render(
    <ul><LineCard courseSlug="caro" variation={variations[0]} number={1} progress={{ a: { step: 1, learned: false, paused: true } }} newMoveCount={2} locale="en" now={NOW} onPause={async () => null} /></ul>,
  ).container;
  fireEvent.click(screen.getByRole("button", { name: "Options for Abertura" }));
  assert.equal(screen.getByRole("menuitem", { name: "Resume line" }).textContent, "Resume line");
  assert.equal(paused.querySelector("a[data-line-learn]"), null);
  assert.ok(paused.querySelector("a[data-line-view]"));
});
