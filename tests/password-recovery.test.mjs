import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createClient } from "@supabase/supabase-js";
import { requestPasswordReset, resetUserPassword } from "../lib/server/password-recovery.mjs";
import { passwordRecoveryRedirect } from "../lib/server/site-url.mjs";

const actor = { id: "11111111-1111-4111-8111-111111111111", email: "alice@example.test" };
const otherId = "22222222-2222-4222-8222-222222222222";
const user = { ...actor, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
const password = "A-new-test-password-123";
function jwt(id = actor.id, exp = Math.floor(Date.now() / 1000) + 3600) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: id, exp })}.${part("test-signature")}`;
}
const session = () => ({ access_token: jwt(), refresh_token: "test-refresh-token" });

// A real Supabase SDK talks only to this loopback Auth fixture. No .env.local,
// real account, provider email delivery or remote password change is involved.
async function localAuth(t, overrides = {}) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const entry = { method: request.method, path: url.pathname, query: url.searchParams,
      authorization: request.headers.authorization, apikey: request.headers.apikey,
      body: rawBody ? JSON.parse(rawBody) : null };
    requests.push(entry);
    let status = 200;
    let body;
    if (entry.path === "/auth/v1/recover") body = overrides.recover || {};
    else if (entry.path === "/auth/v1/token") body = { access_token: jwt(), refresh_token: "rotated-refresh-token", expires_in: 3600, token_type: "bearer", user };
    else if (entry.path === "/auth/v1/user" && entry.method === "GET") body = overrides.user || user;
    else if (entry.path === "/auth/v1/user" && entry.method === "PUT") body = overrides.update || user;
    else if (entry.path === "/auth/v1/logout") body = {};
    else { status = 404; body = { message: "Unexpected fixture request" }; }
    if (overrides.errorPath === entry.path && (!overrides.errorMethod || overrides.errorMethod === entry.method)) {
      status = overrides.status || 422;
      body = { code: overrides.errorCode || "weak_password", message: "private-provider-detail", weak_password: { reasons: ["length"] } };
    }
    response.writeHead(status, { "Content-Type": "application/json", "X-Supabase-Api-Version": "2024-01-01" });
    response.end(JSON.stringify(body));
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { requests, auth: createClient(origin, "sb_publishable_test_key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }) };
}

test("recovery sends normalized email through Supabase with the trusted callback URL", async (t) => {
  const { auth, requests } = await localAuth(t);
  const redirect = passwordRecoveryRedirect(new Request("https://spoofed.example/api/auth", {
    headers: { "x-forwarded-host": "attacker.example" },
  }), { NODE_ENV: "production", SITE_URL: "https://skillbarter.example" });
  assert.deepEqual(await requestPasswordReset(auth, "  ALICE@EXAMPLE.TEST  ", redirect), { sent: true });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, "/auth/v1/recover");
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].body.email, actor.email);
  assert.equal(requests[0].query.get("redirect_to"), "https://skillbarter.example/auth/callback?type=recovery");
  assert.equal(requests[0].apikey, "sb_publishable_test_key");
});

test("invalid recovery addresses are rejected before calling the provider", async () => {
  let calls = 0;
  const auth = { auth: { resetPasswordForEmail: async () => { calls++; return { error: null }; } } };
  for (const email of ["", "missing-at-sign", "a@", "@example.test", "a b@example.test", "x".repeat(255) + "@example.test"]) {
    await assert.rejects(requestPasswordReset(auth, email, "https://skillbarter.example/auth/callback?type=recovery"));
  }
  assert.equal(calls, 0);
});

test("provider recovery rate limits are reported without exposing provider details", async (t) => {
  const { auth } = await localAuth(t, { errorPath: "/auth/v1/recover", status: 429, errorCode: "over_email_send_rate_limit" });
  await assert.rejects(requestPasswordReset(auth, actor.email, "https://skillbarter.example/auth/callback?type=recovery"), (error) => {
    assert.equal(error.status, 429);
    assert.doesNotMatch(error.message, /private-provider-detail/);
    return true;
  });
});

test("requesting recovery for an unknown account keeps the same neutral response", async (t) => {
  const { auth } = await localAuth(t, { errorPath: "/auth/v1/recover", status: 404, errorCode: "user_not_found" });
  assert.deepEqual(await requestPasswordReset(auth, "unknown@example.test", "https://skillbarter.example/auth/callback?type=recovery"), { sent: true });
});

test("password reset verifies the user session, uses the user API and signs out globally", async (t) => {
  const { auth, requests } = await localAuth(t);
  const tokens = session();
  const saved = [];
  const result = await resetUserPassword(auth, { actor, expectedActorId: actor.id, password, session: tokens,
    saveSession: async (value) => saved.push(value),
  });
  assert.deepEqual(result, { updated: true });
  const update = requests.find((entry) => entry.method === "PUT" && entry.path === "/auth/v1/user");
  assert.ok(update);
  assert.equal(update.body.password, password);
  assert.equal(update.body.id, undefined);
  assert.equal(update.body.email, undefined);
  assert.equal(update.authorization, `Bearer ${tokens.access_token}`);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].user.id, actor.id);
  assert.ok(requests.some((entry) => entry.path === "/auth/v1/user" && entry.method === "GET"));
  assert.ok(requests.some((entry) => entry.path === "/auth/v1/logout" && entry.query.get("scope") === "global"));
  assert.ok(requests.every((entry) => !entry.path.includes("/admin/")));
});

test("invalid actor, changed account, invalid password or missing session cannot mutate a password", async () => {
  const calls = [];
  const auth = { auth: {
    setSession: async () => { calls.push("session"); throw new Error("Provider should not be called"); },
    updateUser: async () => { calls.push("update"); throw new Error("Provider should not be called"); },
  } };
  const valid = { actor, expectedActorId: actor.id, password, session: session() };
  for (const values of [{ ...valid, actor: null }, { ...valid, expectedActorId: otherId },
    { ...valid, password: "short" }, { ...valid, password: "x".repeat(1025) },
    { ...valid, session: null }, { ...valid, session: { access_token: "token" } }]) {
    await assert.rejects(resetUserPassword(auth, values));
  }
  assert.deepEqual(calls, []);
});

test("a session belonging to another account is rejected before password update", async (t) => {
  const { auth, requests } = await localAuth(t, { user: { ...user, id: otherId } });
  let saved = false;
  await assert.rejects(resetUserPassword(auth, { actor, expectedActorId: actor.id, password, session: session(),
    saveSession: async () => { saved = true; },
  }));
  assert.equal(saved, false);
  assert.ok(requests.every((entry) => entry.method !== "PUT" && entry.path !== "/auth/v1/logout"));
});

test("an invalid or expired provider session cannot change the password or be saved", async () => {
  const calls = [];
  const auth = { auth: {
    setSession: async () => ({ data: { session: null, user: null }, error: { status: 401, code: "refresh_token_not_found", message: "private-provider-detail" } }),
    updateUser: async () => { calls.push("update"); },
    signOut: async () => { calls.push("logout"); },
  } };
  await assert.rejects(resetUserPassword(auth, { actor, expectedActorId: actor.id, password, session: session(),
    saveSession: async () => calls.push("save"),
  }), (error) => { assert.doesNotMatch(error.message, /private-provider-detail/); return true; });
  assert.deepEqual(calls, []);
});

test("a failure to persist refreshed session cookies stops the password change", async () => {
  const calls = [];
  const auth = { auth: {
    setSession: async () => ({ data: { session: { ...session(), user }, user }, error: null }),
    updateUser: async () => { calls.push("update"); },
    signOut: async () => { calls.push("logout"); },
  } };
  await assert.rejects(resetUserPassword(auth, { actor, expectedActorId: actor.id, password, session: session(),
    saveSession: async () => { throw new Error("Cookie persistence failed"); },
  }), /Cookie persistence failed/);
  assert.deepEqual(calls, []);
});

test("rotated refresh tokens are saved before a rejected password update, so retry remains possible", async (t) => {
  const { auth, requests } = await localAuth(t, { errorPath: "/auth/v1/user", errorMethod: "PUT", errorCode: "weak_password" });
  const saved = [];
  await assert.rejects(resetUserPassword(auth, { actor, expectedActorId: actor.id, password,
    session: { access_token: jwt(actor.id, 1), refresh_token: "expired-session-refresh" },
    saveSession: async (value) => saved.push(value),
  }), (error) => { assert.doesNotMatch(error.message, /private-provider-detail/); return true; });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].refresh_token, "rotated-refresh-token");
  assert.ok(requests.some((entry) => entry.path === "/auth/v1/token" && entry.query.get("grant_type") === "refresh_token"));
  assert.ok(requests.some((entry) => entry.path === "/auth/v1/user" && entry.method === "PUT"));
  assert.ok(requests.every((entry) => entry.path !== "/auth/v1/logout"));
});

test("a logout error after password persistence does not claim that password update failed", async () => {
  const tokens = session();
  let signedOut = false;
  const auth = { auth: {
    setSession: async () => ({ data: { session: { ...tokens, user }, user }, error: null }),
    updateUser: async () => ({ data: { user }, error: null }),
    signOut: async () => { signedOut = true; return { error: { status: 503, message: "private-provider-detail" } }; },
  } };
  assert.deepEqual(await resetUserPassword(auth, { actor, expectedActorId: actor.id, password, session: tokens }), { updated: true });
  assert.equal(signedOut, true);
});
