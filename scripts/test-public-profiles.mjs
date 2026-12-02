import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { applyAction, emptyState, initializeState } from "../lib/server/domain.mjs";

// Exercise the real Next.js routes and Supabase SDK with loopback-only data.
// All provider keys/URLs are overridden; no real account or database is used.
// Run separately from other SKILLBARTER_UX_CHECK builds and dev servers.
const alice = { id: "11111111-1111-4111-8111-111111111111", email: "alice@example.test", name: "Алиса", role: "user", verified: true };
const bob = { id: "22222222-2222-4222-8222-222222222222", email: "bob@example.test", name: "Боб", role: "user", verified: true };
const other = { id: "33333333-3333-4333-8333-333333333333", email: "other@example.test", name: "Другой участник", role: "user", verified: true };
const people = [alice, bob, other];
const now = "2026-12-02T08:00:00.000Z";
const fields = { t: "Разбор JavaScript", d: "Помогу разобраться с задачами и практикой JavaScript.", cat: "Разработка", f: "Онлайн", l: "Начинающий", m1: 30, m2: 120 };
const act = (state, person, action, values, id) => applyAction(state, person, { action, values, id }, people, now);
let state = people.reduce((current, person) => initializeState(current, person, people, now), emptyState());
state = act(state, bob, "offer.add", fields, "offer-public");
state = act(state, alice, "request.create", { offerId: "offer-public", minutes: 30,
  scheduledAt: "2031-01-01T10:00:00.000Z", message: "PRIVATE_COMPLETED_CHAT_MARKER" }, "completed-lesson");
for (const status of ["accepted", "in_progress", "awaiting_confirmation"]) state = act(state, bob, "request.status", { status }, "completed-lesson");
state = act(state, alice, "request.status", { status: "completed" }, "completed-lesson");
state = act(state, bob, "offer.add", { ...fields, t: "PRIVATE_PENDING_TITLE_MARKER" }, "offer-second");
state = act(state, other, "request.create", { offerId: "offer-second", minutes: 30,
  scheduledAt: "2031-01-02T10:00:00.000Z", message: "PRIVATE_PENDING_CHAT_MARKER" }, "pending-private");
state = act(state, bob, "offer.update", { ...fields, t: "Вторая открытая услуга" }, "offer-second");
state = act(state, other, "support.create", { requestId: "pending-private", text: "PRIVATE_SUPPORT_DETAILS_MARKER" }, "private-complaint");
let revision = 1;
let commits = 0;
const profiles = people.map((person) => ({ ...person, created_at: "2026-01-01T00:00:00.000Z",
  profile: { city: person.id === bob.id ? "Кызылорда" : "", about: "Участник учебного обмена навыками.", skills: ["JavaScript"], privateNote: "PRIVATE_PROFILE_FIELD_MARKER" } }));
const publicKey = "local-public-profile-test-key";
const secretKey = "local-server-profile-test-key";
const sessions = new Map();
const unexpected = [];
let checks = 0;
const sessionExpires = Math.floor(Date.now() / 1000) + 3600;

function jwt(person) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: person.id, exp: sessionExpires })}.${encode("local-test-signature")}`;
}
function authUser(person) {
  return { id: person.id, email: person.email, aud: "authenticated", role: "authenticated",
    app_metadata: { role: person.role, provider: "email" }, user_metadata: { name: person.name },
    email_confirmed_at: "2026-01-01T00:00:00.000Z", identities: [] };
}
for (const person of people) sessions.set(jwt(person), person);
function cookies(person) { return new Map([["skillbarter-access", jwt(person)], ["skillbarter-refresh", `local-refresh-${person.id}`]]); }
function cookieHeader(jar = new Map()) { return [...jar].map(([name, value]) => `${name}=${value}`).join("; "); }
function checked(message) { checks++; console.log(`OK: ${message}`); }
async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}
function json(response, status, value) {
  response.writeHead(status, { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" });
  response.end(JSON.stringify(value));
}
function matches(value, filter) {
  if (!filter) return true;
  if (filter.startsWith("eq.")) return String(value) === filter.slice(3);
  if (filter.startsWith("in.(") && filter.endsWith(")")) {
    return filter.slice(4, -1).split(",").map((entry) => entry.replace(/^"|"$/g, "")).includes(String(value));
  }
  throw new Error("Unsupported fixture filter");
}
const provider = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    const person = sessions.get(token);
    if (url.pathname === "/auth/v1/user" && request.method === "GET") {
      return person ? json(response, 200, { user: authUser(person) })
        : json(response, 401, { code: "bad_jwt", message: "Invalid local session" });
    }
    if (url.pathname === "/auth/v1/token" && request.method === "POST") {
      const values = await body(request);
      const owner = people.find((entry) => values.refresh_token === `local-refresh-${entry.id}`);
      return owner ? json(response, 200, { access_token: jwt(owner), refresh_token: values.refresh_token,
        token_type: "bearer", expires_in: 3600, user: authUser(owner) })
        : json(response, 400, { code: "refresh_token_not_found", message: "Invalid local refresh token" });
    }
    if (url.pathname === "/rest/v1/profiles" && request.method === "GET") {
      assert.equal(request.headers.apikey, secretKey);
      let rows = profiles.filter((entry) => matches(entry.id, url.searchParams.get("id")) && matches(entry.email, url.searchParams.get("email")));
      rows = rows.sort((a, b) => a.id.localeCompare(b.id));
      const offset = Number(url.searchParams.get("offset") || 0);
      const limit = Number(url.searchParams.get("limit") || 1000);
      rows = rows.slice(offset, offset + limit);
      if (request.headers.accept?.includes("application/vnd.pgrst.object+json")) {
        return rows.length === 1 ? json(response, 200, rows[0])
          : json(response, 406, { code: "PGRST116", message: "Local fixture row missing", details: "The result contains 0 rows" });
      }
      return json(response, 200, rows);
    }
    if (url.pathname === "/rest/v1/application_state" && request.method === "GET") {
      assert.equal(request.headers.apikey, secretKey);
      return json(response, 200, { id: 1, revision, state });
    }
    if (url.pathname === "/rest/v1/rpc/skillbarter_commit_monitored_state" && request.method === "POST") {
      assert.equal(request.headers.apikey, secretKey);
      const values = await body(request);
      if (values.p_revision !== revision) return json(response, 200, false);
      assert.ok(profiles.some((entry) => entry.id === values.p_actor_id && entry.email === values.p_actor_email));
      assert.equal(values.p_action, "member-review.add");
      state = values.p_state;
      revision++;
      commits++;
      return json(response, 200, true);
    }
    unexpected.push(`${request.method} ${url.pathname}`);
    return json(response, 500, { code: "unexpected_test_request", message: "Unexpected local provider request" });
  } catch {
    unexpected.push("Local provider assertion failed");
    return json(response, 500, { code: "fixture_failure", message: "Local provider assertion failed" });
  }
});

async function listen(server) {
  await new Promise((accept, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", accept); });
  return server.address().port;
}
let child;
let log = "";
try {
  const providerPort = await listen(provider);
  const reservation = createServer();
  const appPort = await listen(reservation);
  await new Promise((accept) => reservation.close(accept));
  const origin = `http://localhost:${appPort}`;
  child = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--hostname", "localhost", "--port", String(appPort)], {
    cwd: process.cwd(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${providerPort}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publicKey,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey, SUPABASE_SECRET_KEY: secretKey, SUPABASE_SERVICE_ROLE_KEY: secretKey,
      SITE_URL: origin, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1", SKILLBARTER_UX_CHECK: "1",
    },
  });
  const capture = (value) => { log = (log + value.toString()).slice(-18000); };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  const deadline = Date.now() + 90000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Test server exited (code ${child.exitCode}).`);
    try {
      if ((await fetch(`${origin}/api/auth`, { signal: AbortSignal.timeout(8000) })).ok) { ready = true; break; }
    } catch { /* Startup/first route compilation is still in progress. */ }
    await delay(300);
  }
  if (!ready) throw new Error("Test server did not become ready within 90 seconds.");
  async function get(path, jar) {
    const response = await fetch(`${origin}${path}`, { headers: { cookie: cookieHeader(jar) }, signal: AbortSignal.timeout(20000) });
    const result = await response.json();
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return { response, result };
  }
  async function review(person, id, requestId = "completed-lesson", extra = {}) {
    const response = await fetch(`${origin}/api/state`, { method: "POST", headers: {
      "content-type": "application/json", origin, cookie: cookieHeader(cookies(person)),
    }, body: JSON.stringify({ action: "member-review.add", id, expectedActorId: person.id,
      values: { requestId, rating: 5, text: "Понятное объяснение, занятие прошло отлично.", ...extra } }), signal: AbortSignal.timeout(20000) });
    return { response, result: await response.json() };
  }

  const anonymous = await get(`/api/profiles/${bob.id}`);
  assert.equal(anonymous.response.status, 200, JSON.stringify(anonymous.result));
  assert.equal(anonymous.result.profile.id, bob.id);
  assert.equal(anonymous.result.stats.completedExchanges, 1);
  assert.equal(anonymous.result.stats.rating, null);
  assert.equal(anonymous.result.interactions.length, 1);
  assert.equal(anonymous.result.interactions[0].partner.id, alice.id);
  assert.deepEqual(anonymous.result.viewer.sharedRequests, []);
  assert.deepEqual(anonymous.result.viewer.eligibleReviews, []);
  const publicJson = JSON.stringify(anonymous.result);
  for (const marker of [...people.map((entry) => entry.email), "PRIVATE_PENDING_TITLE_MARKER", "PRIVATE_PENDING_CHAT_MARKER",
    "PRIVATE_COMPLETED_CHAT_MARKER", "PRIVATE_SUPPORT_DETAILS_MARKER", "PRIVATE_PROFILE_FIELD_MARKER", "scheduledAt", "wallet", "transactions"]) {
    assert.ok(!publicJson.includes(marker), `Public profile leaked ${marker}`);
  }
  checked("anonymous profiles expose completed exchange facts without emails, private bookings, chats, support or wallet data");

  assert.equal((await get("/api/profiles/me")).response.status, 401);
  assert.equal((await get("/api/profiles/99999999-9999-4999-8999-999999999999")).response.status, 404);
  const own = await get("/api/profiles/me", cookies(alice));
  assert.equal(own.response.status, 200);
  assert.equal(own.result.profile.id, alice.id);
  assert.equal(own.result.viewer.isOwn, true);
  assert.deepEqual(own.result.viewer.eligibleReviews, []);
  checked("self profiles require authentication and missing member IDs return 404");

  const asAlice = await get(`/api/profiles/${bob.id}`, cookies(alice));
  assert.deepEqual(asAlice.result.viewer.sharedRequests.map((entry) => entry.id), ["completed-lesson"]);
  assert.deepEqual(asAlice.result.viewer.eligibleReviews.map((entry) => entry.requestId), ["completed-lesson"]);
  const asOther = await get(`/api/profiles/${bob.id}`, cookies(other));
  assert.deepEqual(asOther.result.viewer.sharedRequests.map((entry) => entry.id), ["pending-private"]);
  assert.deepEqual(asOther.result.viewer.eligibleReviews, []);
  checked("viewer-only shared requests and review eligibility are limited to that viewer's real interactions");

  const snapshot = await get("/api/state", cookies(alice));
  assert.equal(snapshot.response.status, 200);
  const lesson = snapshot.result.ledger.activity.requests.find((entry) => entry.id === "completed-lesson");
  assert.equal(lesson.customer.id, alice.id);
  assert.equal(lesson.provider.id, bob.id);
  assert.ok(lesson.history.every((entry) => [alice.id, bob.id].includes(entry.actorId)));
  assert.equal(snapshot.result.ledger.activity.messages[0].authorId, alice.id);
  assert.equal(snapshot.result.catalog.offers.find((entry) => entry.id === "offer-public").ownerId, bob.id);
  assert.equal(commits, 0);
  checked("request cards, history, messages and offers receive stable member IDs without changing source state");

  assert.equal((await review(other, "outsider-review")).response.status, 403);
  assert.equal((await review(other, "premature-review", "pending-private")).response.status, 400);
  assert.equal(commits, 0);
  const added = await review(alice, "verified-review", "completed-lesson", { targetId: other.id, authorId: other.id });
  assert.equal(added.response.status, 200, JSON.stringify(added.result));
  assert.equal(state.memberReviews.length, 1);
  assert.equal(state.memberReviews[0].authorId, alice.id);
  assert.equal(state.memberReviews[0].targetId, bob.id);
  assert.equal(commits, 1);
  checked("only a completed exchange participant can submit a review and the server chooses the real reviewer and recipient");

  const rated = await get(`/api/profiles/${bob.id}`);
  assert.equal(rated.result.stats.rating, 5);
  assert.equal(rated.result.stats.reviewCount, 1);
  assert.equal(rated.result.reviews[0].author.id, alice.id);
  assert.ok(!JSON.stringify(rated.result).includes(alice.email));
  const reviewed = await get(`/api/profiles/${bob.id}`, cookies(alice));
  assert.deepEqual(reviewed.result.viewer.eligibleReviews, []);
  const ratedSnapshot = await get("/api/state");
  const offer = ratedSnapshot.result.catalog.offers.find((entry) => entry.id === "offer-public");
  assert.equal(offer.ownerRating, 5);
  assert.equal(offer.ownerReviewCount, 1);
  assert.equal((await review(alice, "duplicate-review")).response.status, 409);
  checked("verified reviews update the public rating and catalog, remove eligibility and reject duplicate reviews");

  profiles.splice(profiles.findIndex((entry) => entry.id === other.id), 1);
  assert.equal((await get(`/api/profiles/${other.id}`)).response.status, 404);
  assert.deepEqual(unexpected, []);
  checked("a deleted profile is unavailable while existing history remains in the source");
  console.log(`Public profile HTTP checks passed: ${checks}. All accounts, keys and database records were local substitutes.`);
} catch (error) {
  console.error(`Public profile HTTP regression failed: ${error.message}`);
  if (log) console.error(log);
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null) {
    child.kill();
    await Promise.race([new Promise((accept) => child.once("exit", accept)), delay(5000)]);
  }
  provider.closeAllConnections();
  await new Promise((accept) => provider.close(accept));
}
