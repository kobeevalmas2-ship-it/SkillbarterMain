import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Real Next.js HTTP routes + real Supabase SDK, with a local provider substitute.
// No .env values are read, mail is sent, or real accounts are changed.
// Run separately from other SKILLBARTER_UX_CHECK builds/dev servers.
const user = {
  id: "11111111-1111-4111-8111-111111111111", email: "recovery@example.test",
  aud: "authenticated", role: "authenticated", email_confirmed_at: "2026-01-01T00:00:00Z",
  app_metadata: { role: "user", provider: "email", providers: ["email"] },
  user_metadata: { name: "Recovery Test" }, identities: [],
};
const oldPassword = "old-local-test-password";
const newPassword = "new-local-test-password";
const publicKey = "local-test-publishable-key";
const secretKey = "local-test-server-key";
let currentPassword = oldPassword;
let updates = 0;
let sessionNumber = 0;
const sessions = new Map();
const deliveries = [];
const unexpected = [];
const passwordHeaders = [];
let checks = 0;

function jwt(label, expires = Math.floor(Date.now() / 1000) + 3600) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, aud: "authenticated", role: "authenticated", email: user.email, exp: expires, session_id: label })}.${Buffer.from("local-provider-test-signature").toString("base64url")}`;
}
function session() {
  const number = ++sessionNumber;
  const data = { access_token: jwt(`session-${number}`), refresh_token: `local-refresh-${number}`,
    token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  sessions.set(data.access_token, data);
  return data;
}
async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}
function json(response, status, value) {
  response.writeHead(status, { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" });
  response.end(JSON.stringify(value));
}
const provider = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    const active = sessions.get(token);
    if (url.pathname === "/auth/v1/recover" && request.method === "POST") {
      deliveries.push({ ...await body(request), redirectTo: url.searchParams.get("redirect_to"), apikey: request.headers.apikey });
      return json(response, 200, {});
    }
    if (url.pathname === "/auth/v1/user" && request.method === "GET") {
      return active ? json(response, 200, { user }) : json(response, 401, { code: "bad_jwt", message: "Invalid local session" });
    }
    if (url.pathname === "/auth/v1/user" && request.method === "PUT") {
      if (!active) return json(response, 401, { code: "session_not_found", message: "Invalid local session" });
      const values = await body(request);
      passwordHeaders.push({ apikey: request.headers.apikey, accessToken: token });
      assert.deepEqual(Object.keys(values).filter((key) => values[key] != null), ["password"]);
      currentPassword = values.password;
      updates++;
      return json(response, 200, { user });
    }
    if (url.pathname === "/auth/v1/logout" && request.method === "POST") {
      if (!active) return json(response, 401, { code: "session_not_found", message: "Invalid local session" });
      sessions.clear();
      return json(response, 200, {});
    }
    if (url.pathname === "/auth/v1/token" && request.method === "POST") {
      const values = await body(request);
      if (url.searchParams.get("grant_type") === "password" && values.email === user.email && values.password === currentPassword) {
        return json(response, 200, session());
      }
      if (url.searchParams.get("grant_type") === "refresh_token") {
        const previous = [...sessions.values()].find((entry) => entry.refresh_token === values.refresh_token);
        if (previous) return json(response, 200, session());
      }
      return json(response, 400, { code: "invalid_credentials", message: "Invalid local credentials" });
    }
    if (url.pathname === "/rest/v1/profiles" && request.method === "GET") {
      assert.equal(request.headers.apikey, secretKey);
      return json(response, 200, { id: user.id, email: user.email, name: "Recovery Test", role: "user", profile: {} });
    }
    unexpected.push(`${request.method} ${url.pathname}`);
    return json(response, 500, { code: "unexpected_test_request", message: "Unexpected local provider request" });
  } catch {
    unexpected.push("Local provider assertion failed");
    return json(response, 500, { code: "local_test_failure", message: "Local provider assertion failed" });
  }
});

async function listen(server) {
  await new Promise((accept, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", accept); });
  return server.address().port;
}
function checked(message) { checks++; console.log(`OK: ${message}`); }
function saveCookies(response, jar) {
  for (const item of response.headers.getSetCookie()) {
    const pair = item.split(";", 1)[0];
    const split = pair.indexOf("=");
    const name = pair.slice(0, split);
    const value = pair.slice(split + 1);
    if (/max-age=0(?:;|$)/i.test(item) || !value) jar.delete(name);
    else jar.set(name, value);
  }
}

let child;
let log = "";
try {
  const providerPort = await listen(provider);
  const reservation = createServer();
  const appPort = await listen(reservation);
  await new Promise((accept) => reservation.close(accept));
  const origin = `http://localhost:${appPort}`;
  const childEnv = { ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${providerPort}`,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publicKey,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SECRET_KEY: secretKey,
    SUPABASE_SERVICE_ROLE_KEY: secretKey,
    SITE_URL: origin, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1", SKILLBARTER_UX_CHECK: "1",
  };
  child = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--hostname", "localhost", "--port", String(appPort)],
    { cwd: process.cwd(), env: childEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const capture = (value) => { log = (log + value.toString()).slice(-16000); };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  let ready = false;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Test server exited before readiness (code ${child.exitCode}).`);
    try {
      const response = await fetch(`${origin}/api/auth`, { signal: AbortSignal.timeout(8000) });
      if (response.ok) { ready = true; break; }
    } catch { /* Startup/first route compilation is still in progress. */ }
    await delay(300);
  }
  if (!ready) throw new Error("Test server did not become ready within 90 seconds.");

  async function request(action, values, jar = new Map(), actor = undefined) {
    const response = await fetch(`${origin}/api/auth`, { method: "POST",
      headers: { "content-type": "application/json", origin,
        cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(actor === undefined ? {} : { "x-skillbarter-actor": actor }) },
      body: JSON.stringify({ action, values }), signal: AbortSignal.timeout(15000) });
    const result = await response.json();
    saveCookies(response, jar);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.doesNotMatch(JSON.stringify(result), new RegExp(`${oldPassword}|${newPassword}`));
    return { response, result, jar };
  }

  const forgotten = await request("forgot-password", { email: "  RECOVERY@example.test  " });
  assert.equal(forgotten.response.status, 200, JSON.stringify(forgotten.result));
  assert.deepEqual(forgotten.result, { sent: true });
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].email, user.email);
  assert.equal(deliveries[0].redirectTo, `${origin}/auth/callback?type=recovery`);
  assert.equal(deliveries[0].apikey, publicKey);
  const invalidEmail = await request("forgot-password", { email: "not-an-email" });
  assert.equal(invalidEmail.response.status, 400);
  assert.equal(deliveries.length, 1);
  checked("forgot-password validates and normalizes email and submits the trusted recovery redirect");

  const expired = await request("confirm", { access_token: jwt("expired", 1), refresh_token: "invalid-expired-refresh" });
  assert.equal(expired.response.status, 400);
  assert.equal(expired.jar.size, 0);
  checked("an expired recovery session with rejected refresh cannot establish authentication");

  const recoverySession = session();
  const confirmed = await request("confirm", { access_token: recoverySession.access_token, refresh_token: recoverySession.refresh_token });
  assert.equal(confirmed.response.status, 200);
  assert.equal(confirmed.result.user.id, user.id);
  assert.ok(confirmed.jar.has("skillbarter-access"));
  assert.ok(confirmed.jar.has("skillbarter-refresh"));
  checked("callback confirmation verifies the recovered user and establishes server session cookies");

  assert.equal((await request("reset-password", { password: newPassword }, new Map(), user.id)).response.status, 401);
  assert.equal((await request("reset-password", { password: newPassword }, new Map(confirmed.jar), "other-user")).response.status, 409);
  assert.equal((await request("reset-password", { password: "short" }, new Map(confirmed.jar), user.id)).response.status, 400);
  assert.equal(updates, 0);
  checked("anonymous, account-switched and invalid-password requests cannot update a password");

  const changed = await request("reset-password", { password: newPassword }, confirmed.jar, user.id);
  assert.equal(changed.response.status, 200);
  assert.equal(changed.result.updated, true);
  assert.equal(updates, 1);
  assert.equal(passwordHeaders[0].apikey, publicKey);
  assert.equal(passwordHeaders[0].accessToken, recoverySession.access_token);
  assert.equal(changed.jar.has("skillbarter-access"), false);
  assert.equal(changed.jar.has("skillbarter-refresh"), false);
  checked("reset uses the recovered user's public Auth session and clears browser session cookies");

  assert.equal((await request("login", { email: user.email, password: oldPassword })).response.status, 401);
  const login = await request("login", { email: user.email, password: newPassword });
  assert.equal(login.response.status, 200);
  assert.equal(login.result.user.id, user.id);
  assert.deepEqual(unexpected, []);
  checked("the old password is rejected and the new password signs in through the real application route");
  console.log(`Password recovery HTTP checks passed: ${checks}. Provider and credentials were entirely local test substitutes.`);
} catch (error) {
  // Server diagnostics contain only the overridden fake provider configuration.
  console.error(`Password recovery HTTP regression failed: ${error.message}`);
  if (log) console.error(log.replaceAll(oldPassword, "[test-password]").replaceAll(newPassword, "[test-password]"));
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null) {
    // Next's worker follows its parent IPC connection and exits with it.
    child.kill();
    await Promise.race([new Promise((accept) => child.once("exit", accept)), delay(5000)]);
  }
  provider.closeAllConnections();
  await new Promise((accept) => provider.close(accept));
}
