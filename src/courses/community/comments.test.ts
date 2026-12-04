import assert from "node:assert/strict";
import test from "node:test";
import { postComment, postCommentErrorReason } from "./comments.ts";
import { cleanPublicDisplayName, suggestPublicDisplayName } from "./public-profile.ts";
import { tCommunity } from "../../i18n/course-community-strings.ts";

function fakeFetch(status: number, body: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;
}

test("postCommentErrorReason maps database trigger errors", () => {
  assert.equal(postCommentErrorReason({ code: "P0001", message: "rate_limited" }), "rate_limited");
  assert.equal(postCommentErrorReason({ code: "P0001", message: "links_not_allowed" }), "links_not_allowed");
  assert.equal(postCommentErrorReason({ code: "42501", message: "permission denied" }), "error");
  assert.equal(postCommentErrorReason({}), "error");
});

test("postComment sends POST to /api/course-comments and maps success/held/failures", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const okFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(JSON.stringify({ ok: true, held: false }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  assert.deepEqual(await postComment("c1", "v1", "Nf3", false, okFetch), { ok: true, held: false });
  assert.equal(capturedUrl, "/api/course-comments");
  assert.equal(capturedInit?.method, "POST");
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
    courseId: "c1",
    variationId: "v1",
    body: "Nf3",
    isPrivate: false,
  });

  assert.deepEqual(
    await postComment("c1", "v1", "spam", false, fakeFetch(200, { ok: true, held: true })),
    { ok: true, held: true },
  );
  assert.deepEqual(
    await postComment("c1", "v1", "Nf3", false, fakeFetch(400, { ok: false, reason: "rate_limited" })),
    { ok: false, reason: "rate_limited" },
  );
  assert.deepEqual(
    await postComment("c1", "v1", "evil.com", false, fakeFetch(400, { ok: false, reason: "links_not_allowed" })),
    { ok: false, reason: "links_not_allowed" },
  );
  assert.deepEqual(
    await postComment("c1", "v1", "Nf3", false, fakeFetch(500, { ok: false, reason: "error" })),
    { ok: false, reason: "error" },
  );
  assert.deepEqual(
    await postComment("c1", "v1", "Nf3", false, (async () => {
      throw new TypeError("network");
    }) as typeof fetch),
    { ok: false, reason: "error" },
  );
});

test("rate limit, link allowlist, and held notice messages exist in pt-BR and EN", () => {
  assert.equal(
    tCommunity("pt-br", "community.comments.rateLimited"),
    "Você comentou muito em pouco tempo. Tente de novo mais tarde.",
  );
  assert.equal(
    tCommunity("en", "community.comments.rateLimited"),
    "You commented a lot in a short time. Try again later.",
  );
  assert.equal(
    tCommunity("pt-br", "community.comments.linksNotAllowed"),
    "Links só para sites de xadrez conhecidos.",
  );
  assert.equal(
    tCommunity("en", "community.comments.linksNotAllowed"),
    "Links only to known chess sites.",
  );
  assert.equal(
    tCommunity("pt-br", "community.comments.heldNotice"),
    "Seu comentário foi retido para revisão.",
  );
  assert.equal(
    tCommunity("en", "community.comments.heldNotice"),
    "Your comment is held for review.",
  );
});

test("postComment maps needs_name and public-profile helpers validate/suggest names", async () => {
  assert.deepEqual(
    await postComment("c1", "v1", "Nf3", false, fakeFetch(400, { ok: false, reason: "needs_name" })),
    { ok: false, reason: "needs_name" },
  );
  assert.equal(cleanPublicDisplayName("  GM   Ana  "), "GM Ana");
  assert.equal(cleanPublicDisplayName("A"), null);
  assert.equal(cleanPublicDisplayName("x".repeat(25)), null);
  assert.equal(suggestPublicDisplayName("  Danilo Alves  "), "Danilo");
  assert.equal(suggestPublicDisplayName("A Silva"), "");
  assert.equal(suggestPublicDisplayName(null), "");
  assert.equal(tCommunity("pt-br", "community.comments.namePrompt"), "Como você quer aparecer nos comentários?");
  assert.equal(tCommunity("en", "community.comments.namePrompt"), "How do you want to appear in comments?");
  assert.equal(tCommunity("pt-br", "community.comments.nameRejected"), "Escolha outro nome.");
  assert.equal(tCommunity("en", "community.comments.nameRejected"), "Choose another name.");
});
