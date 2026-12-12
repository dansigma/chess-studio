// SIG-1373: the Aprender summary shows moves, mistakes and the strategic plan.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { LessonSummaryPanel } = await import("./LessonSummary.tsx");

test("summary lists moves, mistakes and the last comment in Portuguese", () => {
  const { container } = render(
    <LessonSummaryPanel
      locale="pt-br"
      moves={7}
      mistakes={2}
      comment="O plano é trocar o bispo e jogar ...e6."
    />,
  );
  screen.getByRole("heading", { name: "Linha concluída" });
  screen.getByText("Lances jogados: 7");
  screen.getByText("Erros: 2");
  screen.getByRole("heading", { name: "Plano estratégico" });
  screen.getByText("O plano é trocar o bispo e jogar ...e6.");
  assert.ok(container.querySelector("[data-lesson-summary]"));
});

test("Train shows the original quiz results", () => {
  render(
    <LessonSummaryPanel locale="pt-br" moves={4} mistakes={3} comment=""
      quiz={{ rightFirstTime: 2, neededRetry: 1 }} />,
  );
  screen.getByText("Acertos de primeira: 2");
  screen.getByText("Precisaram de nova tentativa: 1");
});

test("SIG-1721: a guest summary invites sign-up back to the course, in both locales", () => {
  const { container } = render(
    <LessonSummaryPanel
      locale="pt-br"
      moves={7}
      mistakes={2}
      comment="Plano."
      guestSignupHref="/login?next=%2Fcourses%2Flondon-review&mode=signup"
    />,
  );
  const invite = screen.getByRole("link", {
    name: "Crie uma conta grátis para salvar seu progresso e receber as revisões",
  });
  assert.equal(invite.getAttribute("href"), "/login?next=%2Fcourses%2Flondon-review&mode=signup");
  assert.ok(container.querySelector("[data-lesson-guest-signup]")?.contains(invite));
  cleanup();

  render(
    <LessonSummaryPanel
      locale="en"
      moves={0}
      mistakes={0}
      comment=""
      guestSignupHref="/login?next=%2Fcourses&mode=signup"
    />,
  );
  assert.ok(
    screen.getByRole("link", {
      name: "Create a free account to save your progress and get your reviews",
    }),
  );
});

test("SIG-1721: no guest invite for signed-in students", () => {
  render(<LessonSummaryPanel locale="pt-br" moves={1} mistakes={0} comment="" />);
  assert.equal(screen.queryByText(/Crie uma conta grátis/), null);
});

// SIG-1787: the chapter tally heads the summary and the stat cards carry
// moves, mistakes and hints.
test("summary shows the chapter tally and the hints card in both locales", () => {
  const { container } = render(
    <LessonSummaryPanel
      locale="pt-br"
      moves={7}
      mistakes={2}
      hints={3}
      chapterCompleted={{ learned: 2, total: 5 }}
      comment="Plano."
    />,
  );
  const tally = container.querySelector("[data-lesson-summary-chapter]");
  assert.ok(tally);
  assert.equal(tally.textContent, "Concluído · 2/5 variações neste capítulo");
  screen.getByText("Dicas: 3");
  screen.getByText("Lances jogados: 7");
  screen.getByText("Erros: 2");
  cleanup();

  render(
    <LessonSummaryPanel
      locale="en"
      moves={0}
      mistakes={0}
      hints={0}
      chapterCompleted={{ learned: 5, total: 5 }}
      comment=""
    />,
  );
  screen.getByText("Completed · 5/5 variations in this chapter");
  screen.getByText("Hints: 0");
});

test("Train summary keeps the quiz result alongside moves, mistakes and hints", () => {
  render(
    <LessonSummaryPanel
      locale="en"
      moves={9}
      mistakes={1}
      hints={2}
      chapterCompleted={{ learned: 1, total: 4 }}
      quiz={{ rightFirstTime: 3, neededRetry: 1 }}
      comment=""
    />,
  );
  screen.getByText("Right first time: 3");
  screen.getByText("Needed a retry: 1");
  screen.getByText("Moves played: 9");
  screen.getByText("Mistakes: 1");
  screen.getByText("Hints: 2");
});

test("summary omits an empty plan comment and renders English labels", () => {
  render(<LessonSummaryPanel locale="en" moves={0} mistakes={0} comment="" />);
  screen.getByRole("heading", { name: "Line complete" });
  screen.getByText("Moves played: 0");
  screen.getByText("Mistakes: 0");
  screen.getByRole("heading", { name: "Strategic plan" });
});
