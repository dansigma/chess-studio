import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, render } from "@testing-library/react";
import { CourseCoverImg } from "./CourseCoverImg.tsx";

// SIG-1730: uploaded covers get AVIF/WebP <picture> sources with
// srcset/sizes; external covers keep the plain original URL.
// Lazy by default; priority only for an above-the-fold cover.

before(() => {
  setupDom();
});

after(() => {
  teardownDom();
});

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const SHA = "a".repeat(64);
const UPLOADED = `/media/course-covers/${COURSE_ID}/${SHA}.jpg`;

test("uploaded cover: picture with avif+webp srcsets, original img fallback, lazy", () => {
  try {
    const { container } = render(<CourseCoverImg coverUrl={UPLOADED} sizes="320px" className="c" />);
    const picture = container.querySelector("picture");
    assert.ok(picture);
    const sources = [...container.querySelectorAll("source")];
    assert.equal(sources.length, 2);
    assert.equal(sources[0].getAttribute("type"), "image/avif");
    assert.equal(
      sources[0].getAttribute("srcset"),
      `/media/course-covers/${COURSE_ID}/${SHA}-w480.avif 480w, ` +
        `/media/course-covers/${COURSE_ID}/${SHA}-w960.avif 960w`,
    );
    assert.equal(sources[0].getAttribute("sizes"), "320px");
    assert.equal(sources[1].getAttribute("type"), "image/webp");
    assert.match(sources[1].getAttribute("srcset") ?? "", /-w480\.webp 480w/);
    const img = container.querySelector("img");
    assert.ok(img);
    assert.equal(img.getAttribute("src"), UPLOADED);
    assert.equal(img.getAttribute("loading"), "lazy");
    assert.equal(img.getAttribute("fetchpriority"), null);
    assert.equal(img.getAttribute("decoding"), "async");
  } finally {
    cleanup();
  }
});

test("priority cover: eager + high fetch priority", () => {
  try {
    const { container } = render(<CourseCoverImg coverUrl={UPLOADED} sizes="64px" priority />);
    const img = container.querySelector("img");
    assert.ok(img);
    assert.equal(img.getAttribute("loading"), "eager");
    assert.equal(img.getAttribute("fetchpriority"), "high");
  } finally {
    cleanup();
  }
});

test("external cover: plain img with the original URL, no picture/srcset", () => {
  try {
    const { container } = render(
      <CourseCoverImg coverUrl="https://images.unsplash.com/photo-1" sizes="320px" />,
    );
    assert.equal(container.querySelector("picture"), null);
    assert.equal(container.querySelector("source"), null);
    const img = container.querySelector("img");
    assert.ok(img);
    assert.equal(img.getAttribute("src"), "https://images.unsplash.com/photo-1");
    assert.equal(img.getAttribute("loading"), "lazy");
  } finally {
    cleanup();
  }
});

test("no usable cover: renders nothing (caller shows the fallback)", () => {
  try {
    const { container } = render(<CourseCoverImg coverUrl={undefined} sizes="320px" />);
    assert.equal(container.querySelector("img"), null);
    const second = render(<CourseCoverImg coverUrl="http://insecure.example/x.jpg" sizes="320px" />);
    assert.equal(second.container.querySelector("img"), null);
  } finally {
    cleanup();
  }
});
