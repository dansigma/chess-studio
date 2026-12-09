// SIG-1688: the dashboard funnel shows the first-training and first-review
// milestones plus the returned-within-7-days line, in both locales.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useStudioStore } from "../store/studio-store.ts";
import { buildDashboard, type StudentSourceRow } from "./course-dashboard.ts";

const { CourseDashboardView } = await import("./CourseDashboardView.tsx");

const NOW = new Date("2026-12-03T12:00:00Z");
const OUTLINE = [{ id: "c1", title: "One", variations: [{ id: "a", title: "A" }] }];

function row(over: Partial<StudentSourceRow>): StudentSourceRow {
  return {
    user_id: "u",
    email: "u@x.com",
    name: null,
    first_opened_at: "2026-12-01T10:00:00Z",
    completed_at: null,
    last_activity_at: "2026-12-02T10:00:00Z",
    learned_ids: ["a"],
    started_ids: ["a"],
    access_type: "free",
    ...over,
  };
}

function dashboard() {
  return buildDashboard(
    [row({ user_id: "1" }), row({ user_id: "2" })],
    [],
    OUTLINE,
    NOW,
    [
      { user_id: "1", first_train_at: "2026-12-01T10:00:00Z", first_review_at: "2026-12-02T10:00:00Z" },
      { user_id: "2", first_train_at: "2026-12-01T10:00:00Z", first_review_at: null },
    ],
  );
}

before(() => {
  setupDom();
});

after(() => {
  teardownDom();
});

test("funnel renders the training/review steps and the 7-day return line (EN)", () => {
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  try {
    render(<CourseDashboardView courseId="course-1" title="Course" dashboard={dashboard()} />);
    assert.ok(screen.getByText("First training completed"));
    assert.ok(screen.getByText("First review completed"));
    assert.ok(screen.getByText("Returned to review within 7 days: 1 of 2"));
  } finally {
    cleanup();
  }
});

test("funnel renders the training/review steps and the 7-day return line (PT-BR)", () => {
  act(() => {
    useStudioStore.getState().setLocale("pt-br");
  });
  try {
    render(<CourseDashboardView courseId="course-1" title="Curso" dashboard={dashboard()} />);
    assert.ok(screen.getByText("Primeiro treino concluído"));
    assert.ok(screen.getByText("Primeira revisão concluída"));
    assert.ok(screen.getByText("Voltaram para revisar em até 7 dias: 1 de 2"));
  } finally {
    act(() => {
      useStudioStore.getState().setLocale("en");
    });
    cleanup();
  }
});
