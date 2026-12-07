// SIG-1175: component tests for the admin review queue. A failed approve or
// reject keeps the row and shows the translated error (locale-aware via the
// studio store); success still removes the row. The mobile card layout renders
// the same rows and actions as the desktop table.
import assert from "node:assert/strict";
import { after, before, test, mock } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, fireEvent, render, screen, cleanup, waitFor } from "@testing-library/react";
import { useStudioStore } from "../store/studio-store.ts";
import type { ReviewQueueRowData } from "@/app/admin/courses/actions.ts";
import { routerStub } from "../test-utils/stubs/next-navigation.ts";

const publishCtl: {
  approveOk: boolean;
  approveErrorKey: "course.admin.error.serverUnavailable" | "course.admin.error.changedAfterReview";
  lastApprove: [string, string | null] | null;
} = {
  approveOk: false,
  approveErrorKey: "course.admin.error.serverUnavailable",
  lastApprove: null,
};

mock.module("@/src/courses/publish.ts", {
  namedExports: {
    approveCourse: async (id: string, reviewHash: string | null = null) => {
      publishCtl.lastApprove = [id, reviewHash];
      return publishCtl.approveOk
        ? ({ ok: true as const })
        : ({ ok: false as const, error: { key: publishCtl.approveErrorKey } });
    },
    rejectCourse: async () => ({ ok: false as const, error: { key: "course.admin.error.serverUnavailable" } }),
  },
});

const { CourseReviewQueue } = await import("./CourseReviewQueue.tsx");

const ROW: ReviewQueueRowData = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "London System",
  authorName: "Coach",
  tier: "free",
  priceCents: null,
  submittedAt: "2026-10-20",
  reviewHash: "a".repeat(64),
};

function renderQueue() {
  return render(<CourseReviewQueue initialRows={[ROW]} />);
}

before(() => {
  setupDom();
});

after(() => {
  teardownDom();
});

test("failed approve keeps the row and shows the error", async () => {
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  try {
    renderQueue();
    // Both the desktop table and the mobile card render the actions; the
    // first match is enough to exercise the approve failure path.
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /unavailable|Try again/i);
    assert.ok(screen.getAllByText("London System").length >= 1);
  } finally {
    cleanup();
  }
});

test("failed approve shows the Portuguese error after a locale switch", async () => {
  act(() => {
    useStudioStore.getState().setLocale("pt-br");
  });
  try {
    renderQueue();
    fireEvent.click(screen.getAllByRole("button", { name: "Rejeitar" })[0]);
    // Opening the dialog must not decide the row; close it, then fail approve.
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Aprovar" })[0]);
    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /indisponível|tente/i);
    assert.ok(screen.getAllByText("London System").length >= 1);
  } finally {
    act(() => {
      useStudioStore.getState().setLocale("en");
    });
    cleanup();
  }
});

test("failed reject keeps the dialog, the note, and the row", async () => {
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  try {
    renderQueue();
    fireEvent.click(screen.getAllByRole("button", { name: "Reject" })[0]);
    const note = screen.getByLabelText(/Review note/);
    fireEvent.change(note, { target: { value: "needs more work" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject course" }));
    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /unavailable|Try again/i);
    // Dialog stays open with the note intact for retry.
    assert.equal((screen.getByLabelText(/Review note/) as HTMLTextAreaElement).value, "needs more work");
    assert.ok(screen.getAllByText("London System").length >= 1);
  } finally {
    cleanup();
  }
});

test("mobile cards render the same rows and actions as the table", async () => {
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  try {
    renderQueue();
    const card = document.querySelector('[data-review-card="11111111-1111-4111-8111-111111111111"]');
    assert.ok(card, "expected a mobile card for the row");
    assert.ok(card!.textContent?.includes("London System"));
    const buttons = Array.from(card!.querySelectorAll("button")).map((button) => button.textContent);
    assert.ok(buttons.includes("Approve"));
    assert.ok(buttons.includes("Reject"));
    assert.ok(card!.querySelector('a[href="/admin/courses/11111111-1111-4111-8111-111111111111/preview"]'));
    // Desktop table still renders the row.
    await waitFor(() => assert.ok(screen.getAllByText("London System").length >= 2));
  } finally {
    cleanup();
  }
});

test("places reject actions in the Dialog footer", () => {
  act(() => {
    useStudioStore.getState().setLocale("pt-br");
  });
  try {
    render(<CourseReviewQueue initialRows={[ROW]} />);

    // Reject dialog buttons are placed inside the pinned Dialog footer.
    fireEvent.click(screen.getAllByRole("button", { name: "Rejeitar" })[0]);
    const cancelBtn = screen.getByRole("button", { name: "Cancelar" });
    const confirmBtn = screen.getByRole("button", { name: "Rejeitar curso" });
    const footer = cancelBtn.parentElement!;
    assert.equal(confirmBtn.parentElement, footer);
    assert.match(footer.className, /\bshrink-0\b/);
    assert.match(footer.className, /\bborder-t\b/);
    assert.ok(!footer.className.includes("overflow-y-auto"));
  } finally {
    act(() => {
      useStudioStore.getState().setLocale("en");
    });
    cleanup();
  }
});

test("a failed approve's error does not follow into the reject dialog", async () => {
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  try {
    renderQueue();
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    await screen.findByRole("alert");
    fireEvent.click(screen.getAllByRole("button", { name: "Reject" })[0]);
    const dialog = screen.getByRole("dialog");
    assert.equal(dialog.querySelector('[role="alert"]'), null);
    assert.equal(screen.queryByRole("alert"), null);
  } finally {
    cleanup();
  }
});

test("reports the remaining count as courses are decided", async () => {
  const second: ReviewQueueRowData = { ...ROW, id: "22222222-2222-4222-8222-222222222222", title: "Caro-Kann" };
  const counts: number[] = [];
  publishCtl.approveOk = true;
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  try {
    render(<CourseReviewQueue initialRows={[ROW, second]} onRemainingChange={(n) => counts.push(n)} />);
    assert.deepEqual(counts, [2]);
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    await waitFor(() => assert.deepEqual(counts, [2, 1]));
  } finally {
    publishCtl.approveOk = false;
    cleanup();
  }
});

// SIG-1691: approval sends the row's stored fingerprint, and a
// changed-after-review refusal surfaces its own message (not "unavailable").
test("approve passes the row's review hash to the server action", async () => {
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  try {
    publishCtl.lastApprove = null;
    renderQueue();
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    await screen.findByRole("alert");
    assert.deepEqual(publishCtl.lastApprove, [ROW.id, ROW.reviewHash]);
  } finally {
    cleanup();
  }
});

test("changed-after-review refusal shows the reopen-preview message and keeps the row", async () => {
  publishCtl.approveErrorKey = "course.admin.error.changedAfterReview";
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  const before = routerStub.refreshes;
  try {
    renderQueue();
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /The course changed after review — open the preview again/);
    assert.ok(screen.getAllByText("London System").length >= 1);
    assert.ok(routerStub.refreshes > before, "refusal reloads the queue rows");
  } finally {
    publishCtl.approveErrorKey = "course.admin.error.serverUnavailable";
    cleanup();
  }
});

test("changed-after-review refusal shows the Portuguese message", async () => {
  publishCtl.approveErrorKey = "course.admin.error.changedAfterReview";
  act(() => {
    useStudioStore.getState().setLocale("pt-br");
  });
  try {
    renderQueue();
    fireEvent.click(screen.getAllByRole("button", { name: "Aprovar" })[0]);
    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /O curso mudou depois da revisão — abra a prévia de novo/);
  } finally {
    publishCtl.approveErrorKey = "course.admin.error.serverUnavailable";
    act(() => {
      useStudioStore.getState().setLocale("en");
    });
    cleanup();
  }
});

test("returning to the queue tab reloads the rows (fresh review_hash after a preview)", () => {
  try {
    renderQueue();
    const before = routerStub.refreshes;
    act(() => {
      fireEvent.focus(window);
    });
    assert.equal(routerStub.refreshes, before + 1);
  } finally {
    cleanup();
  }
});
