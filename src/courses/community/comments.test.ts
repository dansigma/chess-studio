import assert from "node:assert/strict";
import test from "node:test";
import { postComment, postCommentErrorReason } from "./comments.ts";
import { tCommunity } from "../../i18n/course-community-strings.ts";

function fakeClient(error: { code?: string; message?: string } | null) {
  return {
    from() {
      return {
        async insert() {
          return { error };
        },
      };
    },
  } as unknown as Parameters<typeof postComment>[0];
}

test("postCommentErrorReason maps database trigger errors", () => {
  assert.equal(postCommentErrorReason({ code: "P0001", message: "rate_limited" }), "rate_limited");
  assert.equal(postCommentErrorReason({ code: "P0001", message: "links_not_allowed" }), "links_not_allowed");
  assert.equal(postCommentErrorReason({ code: "42501", message: "permission denied" }), "error");
  assert.equal(postCommentErrorReason({}), "error");
});

test("postComment returns typed result for success and each failure reason", async () => {
  assert.deepEqual(await postComment(fakeClient(null), "c1", "v1", "Nf3", false), { ok: true });
  assert.deepEqual(
    await postComment(fakeClient({ code: "P0001", message: "rate_limited" }), "c1", "v1", "Nf3", false),
    { ok: false, reason: "rate_limited" },
  );
  assert.deepEqual(
    await postComment(fakeClient({ code: "P0001", message: "links_not_allowed" }), "c1", "v1", "evil.com", false),
    { ok: false, reason: "links_not_allowed" },
  );
  assert.deepEqual(
    await postComment(fakeClient({ code: "500", message: "network" }), "c1", "v1", "Nf3", false),
    { ok: false, reason: "error" },
  );
});

test("rate limit and link allowlist messages exist in pt-BR and EN", () => {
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
});
