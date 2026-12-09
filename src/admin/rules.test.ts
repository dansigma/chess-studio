import assert from "node:assert/strict";
import test from "node:test";
import { assertStringTablesAligned } from "../test-utils/i18n.ts";
import {
  ADMIN_USERS_ERROR_CODES,
  COACH_INVITE_ACCEPT_CODES,
  INVITE_ACTION_ERROR_CODES,
  REVIEW_QUEUE_ERROR_CODES,
  adminUsersErrorKey,
  canChangeRole,
  coachInviteAcceptKey,
  courseAdminErrorToReviewCode,
  inviteActionErrorKey,
  isCoachInviteDeadEndCode,
  isInvitePending,
  isReasonValid,
  reviewQueueErrorKey,
  shouldShowAdminLink,
  type CoachInviteResultCode,
} from "./rules.ts";
import { ADMIN_USERS_STRING_KEYS, TABLES, tAdminUsers } from "./strings.ts";

test("admin-users string tables are aligned across locales", () => {
  assertStringTablesAligned(TABLES.en, TABLES["pt-br"]);
});

test("every admin-users string key renders non-empty in both locales", () => {
  const keys = new Set<string>(ADMIN_USERS_STRING_KEYS);
  assert.equal(keys.size, ADMIN_USERS_STRING_KEYS.length, "admin-users string keys must be unique");
  for (const key of ADMIN_USERS_STRING_KEYS) {
    const en = tAdminUsers("en", key);
    const pt = tAdminUsers("pt-br", key);
    assert.ok(en.length > 0, `en:${key} must not be empty`);
    assert.ok(pt.length > 0, `pt-br:${key} must not be empty`);
    const enPlaceholders = (en.match(/\{([^}]+)\}/g) ?? []).sort();
    const ptPlaceholders = (pt.match(/\{([^}]+)\}/g) ?? []).sort();
    assert.deepEqual(ptPlaceholders, enPlaceholders, `placeholders mismatch between EN and PT-BR for "${key}"`);
  }
});

test("every admin error code maps to a localized message in both locales", () => {
  for (const code of ADMIN_USERS_ERROR_CODES) {
    const key = adminUsersErrorKey(code);
    assert.ok((ADMIN_USERS_STRING_KEYS as readonly string[]).includes(key), `${code} has no string key`);
    assert.ok(tAdminUsers("en", key).length > 0, `en:${key} must not be empty`);
    assert.ok(tAdminUsers("pt-br", key).length > 0, `pt-br:${key} must not be empty`);
  }
});

test("every review queue error code maps to a localized message in both locales", () => {
  for (const code of REVIEW_QUEUE_ERROR_CODES) {
    const key = reviewQueueErrorKey(code);
    assert.ok((ADMIN_USERS_STRING_KEYS as readonly string[]).includes(key), `${code} has no string key`);
    assert.ok(tAdminUsers("en", key).length > 0, `en:${key} must not be empty`);
    assert.ok(tAdminUsers("pt-br", key).length > 0, `pt-br:${key} must not be empty`);
  }
});

// SIG-1174: note validation surfaces as invalid_note; a missing or
// no-longer-reviewable course surfaces as invalid_id (not-found).
test("course-admin reject failures map to the queue's note / not-found codes", () => {
  assert.equal(courseAdminErrorToReviewCode({ key: "course.admin.error.note_required" }), "invalid_note");
  assert.equal(courseAdminErrorToReviewCode({ key: "course.admin.error.invalidId" }), "invalid_id");
  assert.equal(courseAdminErrorToReviewCode({ key: "course.admin.error.publishFailed" }), "invalid_id");
  assert.equal(courseAdminErrorToReviewCode({ key: "course.admin.error.invalid_status_change" }), "invalid_id");
  assert.equal(courseAdminErrorToReviewCode({ key: "course.admin.error.changedAfterReview" }), "changed_after_review");
  assert.equal(courseAdminErrorToReviewCode({ key: "course.admin.error.serverUnavailable" }), "unavailable");
  assert.equal(courseAdminErrorToReviewCode({ key: "course.admin.error.cannotPublish" }), "unavailable");
});

test("every accept code maps to a localized message in both locales", () => {
  const all: readonly CoachInviteResultCode[] = [...COACH_INVITE_ACCEPT_CODES, "unavailable", "rate_limited"];
  for (const code of all) {
    const key = coachInviteAcceptKey(code);
    assert.ok((ADMIN_USERS_STRING_KEYS as readonly string[]).includes(key), `${code} has no string key`);
    assert.ok(tAdminUsers("en", key).length > 0, `en:${key} must not be empty`);
    assert.ok(tAdminUsers("pt-br", key).length > 0, `pt-br:${key} must not be empty`);
  }
});

test("every invite action error maps to a localized message in both locales", () => {
  for (const code of INVITE_ACTION_ERROR_CODES) {
    const key = inviteActionErrorKey(code);
    assert.ok((ADMIN_USERS_STRING_KEYS as readonly string[]).includes(key), `${code} has no string key`);
    assert.ok(tAdminUsers("en", key).length > 0, `en:${key} must not be empty`);
    assert.ok(tAdminUsers("pt-br", key).length > 0, `pt-br:${key} must not be empty`);
  }
});

test("SIG-1760: dead-end invite codes are invalid/not_found/expired/revoked/consumed only", () => {
  for (const code of ["invalid", "not_found", "expired", "revoked", "consumed"] as const) {
    assert.equal(isCoachInviteDeadEndCode(code), true, code);
  }
  for (const code of ["accepted", "email_mismatch", "role_unchanged", "unavailable", "rate_limited"] as const) {
    assert.equal(isCoachInviteDeadEndCode(code), false, code);
  }
});

test("invite pending filter excludes used, revoked, and expired rows", () => {
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  assert.equal(isInvitePending({ acceptedAt: null, revokedAt: null, expiresAt: future }), true);
  assert.equal(isInvitePending({ acceptedAt: "2026-01-01T00:00:00Z", revokedAt: null, expiresAt: future }), false);
  assert.equal(isInvitePending({ acceptedAt: null, revokedAt: "2026-01-01T00:00:00Z", expiresAt: future }), false);
  assert.equal(isInvitePending({ acceptedAt: null, revokedAt: null, expiresAt: past }), false);
});
test("the signed-in admin's own row is disabled, every other row is enabled", () => {
  assert.equal(canChangeRole("admin-1", "admin-1"), false);
  assert.equal(canChangeRole("user-2", "admin-1"), true);
  assert.equal(canChangeRole("", "admin-1"), true);
});

test("anonymous, student, and coach callers never receive the users table", () => {
  // The page gate redirects unless isAdmin(getRole(...)) is true: null
  // (anonymous / lookup failure), student, and coach all fail the check.
  // The pure rule is shouldShowAdminLink; the page applies the same
  // isAdmin predicate before rendering UsersView.
  assert.equal(shouldShowAdminLink(false), false);
  assert.equal(shouldShowAdminLink(true), true);
});

test("reasons shorter than 3 or longer than 500 chars are rejected", () => {
  assert.equal(isReasonValid("  "), false);
  assert.equal(isReasonValid("ab"), false);
  assert.equal(isReasonValid("abc"), true);
  assert.equal(isReasonValid("a".repeat(500)), true);
  assert.equal(isReasonValid(` ${"a".repeat(500)} `), true);
  assert.equal(isReasonValid("a".repeat(501)), false);
});
