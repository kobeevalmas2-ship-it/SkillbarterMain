import test from "node:test";
import assert from "node:assert/strict";
import { applyAction, emptyState, filterSnapshot, initializeState } from "../lib/server/domain.mjs";
import { addMemberReview, buildPublicProfile, memberIdentityId, memberRatingFor, memberReviewsFor, profileIdForEmail, readPublicProfile } from "../lib/server/public-profiles.mjs";
import { memberProfileHref } from "../lib/profile-links.mjs";

const now = "2026-12-02T08:00:00.000Z";
const alice = { id: "11111111-1111-4111-8111-111111111111", email: "alice@example.test", name: "Алиса", role: "user", verified: true };
const bob = { id: "22222222-2222-4222-8222-222222222222", email: "bob@example.test", name: "Боб", role: "user", verified: true };
const carol = { id: "33333333-3333-4333-8333-333333333333", email: "carol@example.test", name: "Каролина", role: "user", verified: true };
const admin = { id: "44444444-4444-4444-8444-444444444444", email: "admin@example.test", name: "Поддержка", role: "admin", verified: true };
const people = [alice, bob, carol, admin];
const directory = people.map((person) => ({ ...person, created_at: "2026-11-01T08:00:00.000Z", profile: {
  city: "Алматы", about: `О себе: ${person.name}`, skills: ["JavaScript"], avatar: "data:image/png;base64,aGVsbG8=",
  password: "private-profile-password", privateNote: "private-admin-note",
} }));
const offer = { t: "Урок JavaScript", d: "Помогу разобраться с практическими задачами.",
  cat: "Разработка", f: "Онлайн", l: "Начинающий", m1: 30, m2: 60 };
const act = (state, actor, action, values = {}, id) => applyAction(state, actor, { action, values, id }, people, now);
const reviewValues = { requestId: "request-alice", rating: 5, text: "Полезное занятие, всё объяснено понятно." };

function fixture(completed = true) {
  let state = people.reduce((current, person) => initializeState(current, person, people, now), emptyState());
  state = act(state, bob, "offer.add", offer, "offer-bob");
  state = act(state, alice, "request.create", { offerId: "offer-bob", minutes: 30,
    scheduledAt: "2027-01-01T10:00:00.000Z", message: "private-first-message" }, "request-alice");
  state = act(state, carol, "request.create", { offerId: "offer-bob", minutes: 30,
    scheduledAt: "2027-01-02T10:00:00.000Z", message: "private-pending-message" }, "private-pending-request");
  if (completed) {
    for (const status of ["accepted", "in_progress", "awaiting_confirmation"]) state = act(state, bob, "request.status", { status }, "request-alice");
    state = act(state, alice, "request.status", { status: "completed" }, "request-alice");
  }
  return state;
}

function card(state, target = bob, viewer = null, currentDirectory = directory) {
  return buildPublicProfile(state, currentDirectory.find((person) => person.id === target.id), currentDirectory, viewer);
}

test("member profile links accept only safe stable IDs and never email addresses", () => {
  assert.equal(memberProfileHref(alice), `/profile/${alice.id}`);
  assert.equal(memberProfileHref("legacy-user-id"), "/profile/legacy-user-id");
  for (const invalid of [null, {}, alice.email, "//attacker.example", "../profile", "x?next=evil", "x#hash", "x".repeat(101)]) {
    assert.equal(memberProfileHref(invalid), null);
  }
});

test("request identities follow the original UID and cannot attach to a reused email", () => {
  const state = fixture();
  assert.equal(profileIdForEmail(state, people, alice.email), alice.id);
  assert.equal(memberIdentityId(state, alice.email), alice.id);
  const replacement = { ...alice, id: "55555555-5555-4555-8555-555555555555", name: "Другой аккаунт" };
  assert.equal(profileIdForEmail(state, [replacement, bob], alice.email), null);
  assert.equal(profileIdForEmail({ accountEmails: {} }, [replacement], alice.email), replacement.id);
});

test("only actual exchange participants can review a completed and paid lesson", () => {
  const pending = fixture(false);
  assert.throws(() => addMemberReview(pending, alice, reviewValues, "review-early", now, people), /после завершённого/);
  const state = fixture();
  const original = JSON.stringify(state);
  assert.throws(() => addMemberReview(state, carol, reviewValues, "review-outsider", now, people), (error) => error.status === 403);
  assert.throws(() => addMemberReview(state, admin, reviewValues, "review-admin", now, people), (error) => error.status === 403);
  const unpaid = { ...state, ledger: { ...state.ledger, transactions: state.ledger.transactions.filter((entry) => entry.id !== "request:request-alice") } };
  assert.throws(() => addMemberReview(unpaid, alice, reviewValues, "review-unpaid", now, people), /после завершённого/);
  const forgedCompletion = structuredClone(state);
  forgedCompletion.ledger.activity.requests.find((entry) => entry.id === "request-alice").history = [{ status: "pending", by: alice.email, createdAt: now }];
  assert.throws(() => addMemberReview(forgedCompletion, alice, reviewValues, "review-no-history", now, people), /после завершённого/);
  assert.equal(JSON.stringify(state), original);
});

test("review target and author come from verified identity rather than submitted fields", () => {
  const state = fixture();
  const next = act(state, alice, "member-review.add", { ...reviewValues, authorId: admin.id, targetId: alice.id,
    authorName: "Поддельный автор", email: bob.email }, "review-bob");
  assert.equal(next.memberReviews[0].authorId, alice.id);
  assert.equal(next.memberReviews[0].targetId, bob.id);
  assert.equal(next.memberReviews[0].authorName, alice.name);
  assert.notEqual(next.memberReviews[0].authorId, next.memberReviews[0].targetId);
  assert.throws(() => addMemberReview(state, { ...alice, id: admin.id }, reviewValues, "forged-author", now, people), (error) => error.status === 409);
});

test("one review per author and lesson is idempotent while the other participant may also review", () => {
  let state = fixture();
  state = addMemberReview(state, alice, reviewValues, "review-bob", now, people);
  assert.equal(addMemberReview(state, alice, reviewValues, "review-bob", now, people), state);
  assert.throws(() => addMemberReview(state, alice, reviewValues, "review-duplicate", now, people), /уже оставили/);
  assert.throws(() => addMemberReview(state, alice, { ...reviewValues, rating: 1 }, "review-bob", now, people), /номер отзыва/);
  state = addMemberReview(state, bob, { ...reviewValues, rating: 4 }, "review-alice", now, people);
  assert.deepEqual(memberRatingFor(state, bob.id), { rating: 5, reviewCount: 1 });
  assert.deepEqual(memberRatingFor(state, alice.id), { rating: 4, reviewCount: 1 });
  assert.equal(memberReviewsFor(state).length, 2);
});

test("invalid review input cannot create a score or mutate history", () => {
  const state = fixture();
  for (const values of [{ ...reviewValues, rating: 0 }, { ...reviewValues, rating: 6 }, { ...reviewValues, rating: 3.5 },
    { ...reviewValues, text: "short" }, { ...reviewValues, text: "x".repeat(1001) }, { ...reviewValues, requestId: "../private" }]) {
    assert.throws(() => addMemberReview(state, alice, values, "invalid-review", now, people));
  }
  assert.equal(state.memberReviews, undefined);
  assert.throws(() => memberReviewsFor({ memberReviews: [{ id: "corrupt" }] }), /Не удалось прочитать/);
});

test("public profile contains verified history and public offers without private payloads", () => {
  const state = act(fixture(), alice, "member-review.add", reviewValues, "review-bob");
  const profile = card(state);
  assert.equal(profile.profile.name, bob.name);
  assert.equal(profile.stats.rating, 5);
  assert.equal(profile.stats.completedExchanges, 1);
  assert.equal(profile.stats.providedCount, 1);
  assert.equal(profile.stats.receivedCount, 0);
  assert.equal(profile.stats.partnersCount, 1);
  assert.equal(profile.interactions.length, 1);
  assert.equal(profile.interactions[0].partner.id, alice.id);
  assert.equal(profile.interactions[0].direction, "provided");
  assert.equal(profile.reviews[0].author.id, alice.id);
  assert.equal(profile.offers[0].ownerId, bob.id);
  assert.equal(profile.viewer.sharedRequests.length, 0);
  assert.equal(profile.viewer.eligibleReviews.length, 0);
  const serialized = JSON.stringify(profile);
  for (const secret of [alice.email, bob.email, carol.email, admin.email, "private-first-message", "private-pending-message",
    "private-pending-request", "private-profile-password", "private-admin-note", "transactions", "available_minutes", "scheduledAt", "accountEmails", "reverses"]) {
    assert.ok(!serialized.includes(secret), `public profile leaked ${secret}`);
  }
  assert.equal(profile.interactions[0].id, undefined);
});

test("viewer-specific review eligibility and private request links are limited to shared exchanges", () => {
  const state = fixture();
  const aliceView = card(state, bob, alice);
  assert.deepEqual(aliceView.viewer.eligibleReviews.map((entry) => entry.requestId), ["request-alice"]);
  assert.deepEqual(aliceView.viewer.sharedRequests.map((entry) => entry.id), ["request-alice"]);
  const outsiderView = card(state, bob, carol);
  assert.equal(outsiderView.viewer.eligibleReviews.length, 0);
  assert.deepEqual(outsiderView.viewer.sharedRequests.map((entry) => entry.id), ["private-pending-request"]);
  const ownView = card(state, bob, bob);
  assert.equal(ownView.viewer.isOwn, true);
  assert.equal(ownView.viewer.eligibleReviews.length, 0);
});

test("website reviews never become member reputation and unrated profiles show no fabricated stars", () => {
  const state = fixture();
  state.reviews = [{ id: "site-review", authorId: alice.id, name: alice.name, rating: 5, text: "Отзыв только о сайте SkillBarter.", date: now }];
  assert.deepEqual(memberRatingFor(state, bob.id), { rating: null, reviewCount: 0 });
  assert.equal(card(state).reviews.length, 0);
  assert.equal(card(state).stats.rating, null);
});

test("partial and full refunds remain visible without counting a fully refunded lesson as completed", () => {
  let state = act(fixture(), alice, "member-review.add", reviewValues, "review-bob");
  state = act(state, admin, "admin.refund", { minutes: 10, reason: "Частичный возврат по результатам рассмотрения" }, "request-alice");
  const partial = card(state);
  assert.equal(partial.stats.completedExchanges, 1);
  assert.equal(partial.stats.refundedExchanges, 1);
  assert.equal(partial.interactions[0].refundedMinutes, 10);
  assert.equal(partial.interactions[0].status, "completed");
  state = act(state, admin, "admin.refund", { reason: "Полный возврат оставшихся минут по решению" }, "request-alice");
  const full = card(state);
  assert.equal(full.stats.completedExchanges, 0);
  assert.equal(full.stats.refundedExchanges, 1);
  assert.equal(full.interactions[0].refundedMinutes, 30);
  assert.equal(full.interactions[0].status, "refunded");
  assert.equal(full.reviews[0].rating, 5);
});

test("deleted participants retain historical reputation without linking reused addresses to new people", () => {
  const state = act(fixture(), alice, "member-review.add", reviewValues, "review-bob");
  const replacement = { ...directory[0], id: "55555555-5555-4555-8555-555555555555", name: "Новый участник" };
  const currentDirectory = [replacement, ...directory.filter((person) => person.id !== alice.id)];
  const oldHistory = card(state, bob, null, currentDirectory);
  assert.equal(oldHistory.stats.reviewCount, 1);
  assert.equal(oldHistory.reviews[0].author.id, null);
  assert.equal(oldHistory.interactions[0].partner.id, null);
  const newcomer = card(state, replacement, replacement, currentDirectory);
  assert.equal(newcomer.stats.completedExchanges, 0);
  assert.equal(newcomer.interactions.length, 0);
  assert.equal(newcomer.viewer.sharedRequests.length, 0);
});

test("snapshot names and offer reputation use stable public profile links and private review rows stay private", () => {
  const state = act(fixture(), alice, "member-review.add", reviewValues, "review-bob");
  const snapshot = filterSnapshot(state, alice, people);
  const request = snapshot.ledger.activity.requests.find((entry) => entry.id === "request-alice");
  assert.equal(request.customer.id, alice.id);
  assert.equal(request.provider.id, bob.id);
  assert.ok(request.history.every((entry) => entry.actorId));
  assert.ok(snapshot.ledger.activity.messages.every((entry) => entry.authorId));
  assert.equal(snapshot.catalog.offers[0].ownerId, bob.id);
  assert.equal(snapshot.catalog.offers[0].ownerRating, 5);
  assert.equal(snapshot.catalog.offers[0].ownerReviewCount, 1);
  assert.equal(snapshot.memberReviews, undefined);
});

test("profile loader reads snapshots without commits and safely reports missing users", async () => {
  const state = fixture();
  const calls = [];
  const client = { from(table) {
    calls.push(table);
    return { select: () => ({
      eq: (_column, id) => ({ maybeSingle: async () => ({ data: directory.find((entry) => entry.id === id) || null, error: null }),
        single: async () => ({ data: { state }, error: null }) }),
      in: async (column, values) => ({ data: directory.filter((entry) => values.includes(entry[column])), error: null }),
    }) };
  }, rpc() { throw new Error("Public profile reads must not write or grant a bonus"); } };
  assert.equal((await readPublicProfile(bob.id, alice, client)).profile.id, bob.id);
  assert.equal((await readPublicProfile("me", alice, client)).viewer.isOwn, true);
  await assert.rejects(readPublicProfile("me", null, client), (error) => error.status === 401);
  await assert.rejects(readPublicProfile("missing-user", null, client), (error) => error.status === 404);
  assert.ok(calls.includes("profiles") && calls.includes("application_state"));
});
