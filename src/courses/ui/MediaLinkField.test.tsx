// SIG-1365: the media link field validates live and previews what the student sees.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { MediaLinkField } = await import("./MediaLinkField.tsx");

function field(kind: "cover" | "video", value: string, onRemove?: () => void) {
  return (
    <MediaLinkField
      kind={kind}
      field={kind === "cover" ? "coverUrl" : "videoUrl"}
      label="Link"
      value={value}
      onChange={() => {}}
      onRemove={onRemove}
      error={null}
      debounceMs={0}
    />
  );
}

test("an empty link shows no preview and no error", () => {
  const { container } = render(field("video", ""));
  assert.equal(container.querySelector("iframe, video, img, [role=alert]"), null);
});

test("a valid video link shows the player", () => {
  const { container } = render(field("video", "https://youtu.be/dQw4w9WgXcQ"));
  assert.ok(container.querySelector("iframe"));
  assert.equal(container.querySelector("[role=alert]"), null);
});

test("a valid cover link shows an image preview", () => {
  const { container } = render(field("cover", "https://images.unsplash.com/photo-1"));
  assert.equal(container.querySelector("img")?.getAttribute("src"), "https://images.unsplash.com/photo-1");
});

test("an invalid link shows the message right away and no preview", () => {
  const { container } = render(field("video", "https://example.com/page"));
  assert.match(container.querySelector("[role=alert]")?.textContent ?? "", /Link inválido|Invalid link/);
  assert.equal(container.querySelector("iframe, video"), null);
  assert.equal(container.querySelector("input")?.getAttribute("aria-invalid"), "true");
  const cover = render(field("cover", "https://evil.example/x.png"));
  assert.ok(cover.container.querySelector("[role=alert]"));
  assert.equal(cover.container.querySelector("img"), null);
});

const SAVED_COURSE_ID = "11111111-1111-4111-8111-111111111111";
const UPLOADED_URL = `/media/course-covers/${SAVED_COURSE_ID}/${"b".repeat(64)}.png`;

function coverField(options: {
  value?: string;
  courseId?: string;
  onChange?: (value: string) => void;
  onRemove?: () => void;
}) {
  return (
    <MediaLinkField
      kind="cover"
      field="coverUrl"
      label="Capa"
      value={options.value ?? ""}
      onChange={options.onChange ?? (() => {})}
      onRemove={options.onRemove}
      courseId={options.courseId}
      error={null}
      debounceMs={0}
    />
  );
}

const pngFile = () => new File(["png-bytes"], "cover.png", { type: "image/png" });

function stubFetch(handler: () => Response) {
  const original = globalThis.fetch;
  const calls: Array<{ input: unknown; init?: RequestInit }> = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    calls.push({ input, init });
    return handler();
  }) as typeof fetch;
  afterEach(() => {
    globalThis.fetch = original;
  });
  return calls;
}

test("upload success sets the cover to the returned /media path", async () => {
  const calls = stubFetch(() => Response.json({ url: UPLOADED_URL }));
  const changed: string[] = [];
  const { container } = render(coverField({ courseId: SAVED_COURSE_ID, onChange: (v) => changed.push(v) }));
  const input = container.querySelector('input[type="file"]');
  assert.ok(input, "expected a file input");
  fireEvent.change(input, { target: { files: [pngFile()] } });
  await waitFor(() => assert.deepEqual(changed, [UPLOADED_URL]));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init?.method, "POST");
});

test("an upload error keeps the draft unchanged and shows the message", async () => {
  stubFetch(() => Response.json({ error: "course.admin.error.coverUploadType" }, { status: 415 }));
  const changed: string[] = [];
  const { container } = render(coverField({ courseId: SAVED_COURSE_ID, onChange: (v) => changed.push(v) }));
  const input = container.querySelector('input[type="file"]');
  assert.ok(input);
  fireEvent.change(input, { target: { files: [pngFile()] } });
  await waitFor(() => {
    assert.match(container.querySelector("[role=alert]")?.textContent ?? "", /JPEG| inválida|Invalid/);
  });
  assert.deepEqual(changed, []);
});

test("a wrong-type file is rejected client-side without uploading", async () => {
  const calls = stubFetch(() => Response.json({ url: UPLOADED_URL }));
  const { container } = render(coverField({ courseId: SAVED_COURSE_ID }));
  const input = container.querySelector('input[type="file"]');
  assert.ok(input);
  fireEvent.change(input, {
    target: { files: [new File(["<svg/>"], "cover.svg", { type: "image/svg+xml" })] },
  });
  await waitFor(() => {
    assert.match(container.querySelector("[role=alert]")?.textContent ?? "", /JPEG| inválida|Invalid/);
  });
  assert.equal(calls.length, 0);
});

test("Remover on a cover clears it through onRemove", async () => {
  let removed = 0;
  const { getByText } = render(
    coverField({ value: UPLOADED_URL, courseId: SAVED_COURSE_ID, onRemove: () => removed++ }),
  );
  fireEvent.click(getByText(/Remover|Remove/));
  assert.equal(removed, 1);
});

test("upload is disabled without a saved course id, with the save-first hint", () => {
  const { getByRole, container } = render(coverField({}));
  const button = getByRole("button", { name: /Enviar imagem|Upload image/ });
  assert.equal((button as HTMLButtonElement).disabled, true);
  assert.match(container.textContent ?? "", /Salve o curso primeiro|Save the course first/);
});

test("Remover appears with a value and calls onRemove", () => {
  let removed = 0;
  const { getByRole, rerender, container } = render(field("video", "https://youtu.be/dQw4w9WgXcQ", () => removed++));
  fireEvent.click(getByRole("button"));
  assert.equal(removed, 1);
  rerender(field("video", "", () => removed++));
  assert.equal(container.querySelector("button"), null);
});
