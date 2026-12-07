// SIG-1696: /courses/admin is two screens — the course list, or the editor
// with a "← Courses" link back (through the unsaved-changes guard).
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@/src/store/slices/settings";
import { useStudioStore } from "@/src/store/studio-store";
import { DEFAULT_CATALOG_FIELDS } from "@/src/courses/catalog-fields";
import type { Course } from "@/src/courses/types";

const navigation: { push: string[]; replace: string[] } = { push: [], replace: [] };
mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({
      push: (href: string) => navigation.push.push(href),
      replace: (href: string) => navigation.replace.push(href),
      refresh: () => {},
      back: () => {},
      prefetch: () => {},
    }),
    usePathname: () => "/courses/admin",
    useSearchParams: () => new URLSearchParams(),
  },
});

const saved: Course[] = [];
mock.module("@/src/courses/publish.ts", {
  namedExports: {
    currentUserRole: async () => session.role,
    listAdminCourses: async () => ({ ok: true as const, courses: [] }),
    saveCourseDraft: async (course: Course) => {
      saved.push(course);
      return { ok: true as const, course: { ...course, status: "draft" as const } };
    },
    publishCourse: async (course: Course) => ({ ok: true as const, course }),
    submitCourseForReview: async () => ({ ok: true as const }),
    archiveCourse: async () => ({ ok: true as const }),
    unpublishCourse: async () => ({ ok: true as const }),
    removePublishedCourse: async () => ({ ok: true as const }),
  },
});

mock.module("@/app/admin/courses/actions.ts", {
  namedExports: {
    reviewQueueCountAction: async () => ({ ok: true as const, data: { count: 0 } }),
  },
});

// Saving is what moves a new course to its address; the draft's own
// validation (chapters with playable lines, …) has its own suite.
const realValidate = await import("./validate-draft.ts");
mock.module("@/src/courses/validate-draft.ts", {
  namedExports: { ...realValidate, validateCourseDraft: () => ({ ok: true }) },
});

const session: { role: "admin" | "coach"; courses: Course[] } = { role: "admin", courses: [] };
mock.module("@/src/courses/use-admin-session.ts", {
  namedExports: {
    useAdminSession: () => ({
      allowed: true,
      role: session.role,
      courses: session.courses,
      setCourses: () => {},
      localDrafts: [],
      error: null,
      setError: () => {},
      importingId: null,
      importLocalDraft: async () => null,
      discardLocalDrafts: () => {},
      courseDetails: {},
      setCourseDetails: () => {},
      markCourseUpdated: () => {},
      loadingCourses: false,
    }),
  },
});

before(() => {
  setupDom();
  useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "en" } });
});
after(() => teardownDom());
beforeEach(() => {
  navigation.push = [];
  navigation.replace = [];
  saved.length = 0;
  session.role = "admin";
  session.courses = [];
});
afterEach(() => cleanup());

const { AdminView } = await import("./AdminView.tsx");

function makeCourse(overrides: Partial<Course> = {}): Course {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "caro-kann",
    title: "Caro-Kann",
    summary: "",
    theme: "openings",
    color: "black",
    chapters: [{ id: "c1", title: "Advance", variations: [{ id: "v1", title: "Main", pgn: "1. e4 c6" }] }],
    status: "draft",
    accessTier: "free",
    priceCents: null,
    ...DEFAULT_CATALOG_FIELDS,
    ...overrides,
  };
}

const backLink = () => screen.getByRole("link", { name: "← Courses" });

test("without params the page is only the list: heading, actions, table, no form", () => {
  session.courses = [makeCourse()];
  const { container } = render(<AdminView />);
  assert.ok(screen.getByRole("heading", { level: 1, name: "Courses" }));
  assert.equal(screen.getByRole("link", { name: "New course" }).getAttribute("href"), "/courses/admin?novo=1");
  fireEvent.click(screen.getByRole("button", { name: "Generate chapter with AI" }));
  assert.deepEqual(navigation.push, ["/courses/admin/ai-chapter"]);
  assert.ok(screen.getByRole("searchbox"));
  assert.ok(screen.getByRole("table"));
  assert.equal(container.querySelector("form"), null);
  assert.equal(screen.queryByRole("heading", { name: "Create a course" }), null);
  assert.equal(screen.queryByRole("tablist"), null);
});

// Phones: a grid's implicit column grows to the table's min-content width and
// pushes the page sideways; a minmax(0,1fr) column lets the table scroll instead.
test("the list and editor columns can shrink below the table width", () => {
  session.courses = [makeCourse()];
  const { container, unmount } = render(<AdminView />);
  assert.match(container.querySelector('[data-admin-view="list"]')?.className ?? "", /grid-cols-\[minmax\(0,1fr\)\]/);
  unmount();
  const editor = render(<AdminView startNew />);
  assert.match(editor.container.querySelector('[data-admin-view="editor"]')?.className ?? "", /grid-cols-\[minmax\(0,1fr\)\]/);
});

test("an admin opens a course by its address", () => {
  session.courses = [makeCourse()];
  render(<AdminView />);
  fireEvent.click(screen.getByText("Caro-Kann"));
  assert.deepEqual(navigation.push, ["/courses/admin?course=11111111-1111-4111-8111-111111111111"]);
});

test("?novo=1 shows only the editor, with a back link and no list", () => {
  session.courses = [makeCourse()];
  const { container } = render(<AdminView startNew />);
  assert.ok(container.querySelector("form"));
  assert.ok(screen.getByRole("heading", { level: 1, name: "Create a course" }));
  assert.ok(screen.getByRole("tablist"));
  assert.equal(backLink().getAttribute("href"), "/courses/admin");
  assert.equal(screen.queryByRole("table"), null);
  assert.equal(screen.queryByRole("searchbox"), null);
  assert.equal(screen.queryByRole("link", { name: "New course" }), null);
  assert.equal(screen.queryByText("Caro-Kann"), null);
  // Admins keep the AI entry in the editor header.
  assert.ok(screen.getByRole("button", { name: "Generate chapter with AI" }));

  fireEvent.click(backLink());
  assert.deepEqual(navigation.push, ["/courses/admin"]);
});

test("a loaded course shows the editor; the AI entry preselects it", () => {
  const course = makeCourse({ status: "published" });
  render(<AdminView initialCourse={course} />);
  assert.ok(screen.getByRole("heading", { level: 1, name: "Caro-Kann" }));
  assert.equal(screen.queryByRole("table"), null);
  fireEvent.click(screen.getByRole("button", { name: "Generate chapter with AI" }));
  assert.deepEqual(navigation.push, [`/courses/admin/ai-chapter?course=${course.id}`]);
});

test("a failed ?course load keeps the alert and the back link", () => {
  const { container } = render(<AdminView courseLoadFailed />);
  assert.ok(screen.getByRole("alert"));
  assert.ok(backLink());
  assert.equal(container.querySelector("form")?.hidden, true);
  assert.equal(screen.queryByRole("table"), null);
});

test("a coach's click opens the editor in place and the back link returns to the list", () => {
  session.role = "coach";
  session.courses = [makeCourse()];
  const { container } = render(<AdminView />);
  assert.equal(container.querySelector("form"), null);
  // Coaches have no AI entry and no admin table.
  assert.equal(screen.queryByRole("button", { name: "Generate chapter with AI" }), null);
  assert.equal(screen.queryByRole("table"), null);

  fireEvent.click(screen.getByRole("button", { name: /Caro-Kann/ }));
  assert.deepEqual(navigation.push, []);
  assert.ok(container.querySelector("form"));
  assert.ok(screen.getByRole("heading", { level: 1, name: "Caro-Kann" }));
  assert.equal(screen.queryByRole("link", { name: "New course" }), null);

  fireEvent.click(backLink());
  assert.deepEqual(navigation.push, []);
  assert.equal(container.querySelector("form"), null);
  assert.ok(screen.getByRole("heading", { level: 1, name: "Courses" }));
  assert.ok(screen.getByRole("button", { name: /Caro-Kann/ }));
});

test("the back link asks before discarding unsaved changes", () => {
  session.role = "coach";
  session.courses = [makeCourse()];
  const { container } = render(<AdminView />);
  fireEvent.click(screen.getByRole("button", { name: /Caro-Kann/ }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Caro-Kann, edited" } });

  fireEvent.click(backLink());
  const dialog = screen.getByRole("dialog");
  assert.ok(dialog);
  // Keep editing: still in the editor with the change.
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  assert.equal(screen.queryByRole("dialog"), null);
  assert.ok(container.querySelector("form"));
  assert.equal((screen.getByLabelText("Title") as HTMLInputElement).value, "Caro-Kann, edited");

  fireEvent.click(backLink());
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  assert.equal(container.querySelector("form"), null);
  assert.ok(screen.getByRole("heading", { level: 1, name: "Courses" }));
});

test("the routed editor's back link is guarded too", () => {
  render(<AdminView startNew />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Fresh course" } });
  fireEvent.click(backLink());
  assert.ok(screen.getByRole("dialog"));
  assert.deepEqual(navigation.push, []);
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  assert.deepEqual(navigation.push, ["/courses/admin"]);
});

test("an admin's first save of a new course moves to its address", async () => {
  render(<AdminView startNew />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Fresh course" } });
  fireEvent.change(screen.getByLabelText("Theme"), { target: { value: "openings" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await act(async () => {});
  assert.equal(saved.length, 1, String(document.querySelector("[role=alert]")?.textContent));
  assert.deepEqual(navigation.replace, [`/courses/admin?course=${encodeURIComponent(saved[0].id)}`]);
});
