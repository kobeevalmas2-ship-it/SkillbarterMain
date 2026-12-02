import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { applyAction, emptyState, initializeState } from "../lib/server/domain.mjs";

// Optional test dependency, kept outside the application's package/lock files.
// npm.cmd install --prefix .tmp/database-test --cache .tmp/npm-cache --no-save --package-lock=false @electric-sql/pglite
let PGlite;
try {
  const require = createRequire(resolve(".tmp/database-test/package.json"));
  ({ PGlite } = await import(pathToFileURL(require.resolve("@electric-sql/pglite")).href));
} catch {
  console.error("Install the isolated SQL test dependency first: npm.cmd install --prefix .tmp/database-test --cache .tmp/npm-cache --no-save --package-lock=false @electric-sql/pglite");
  process.exit(1);
}

const db = new PGlite();
const alice = { id: "11111111-1111-4111-8111-111111111111", email: "alice@example.test", name: "Алиса", role: "user", verified: true };
const bob = { id: "22222222-2222-4222-8222-222222222222", email: "bob@example.test", name: "Боб", role: "user", verified: true };
const admin = { id: "33333333-3333-4333-8333-333333333333", email: "admin@example.test", name: "Поддержка", role: "admin", verified: true };
const people = [alice, bob, admin];
const now = "2026-12-02T08:00:00.000Z";
let actionTime = now;
const act = (state, actor, action, values = {}, id) => applyAction(state, actor, { action, values, id }, people, actionTime);
let checks = 0;
function checked(message) { checks++; console.log(`OK: ${message}`); }
async function rows(sql, params = []) { return (await db.query(sql, params)).rows; }
async function one(sql, params = []) { return (await rows(sql, params))[0]; }
async function count(table, where = "true", params = []) { return Number((await one(`select count(*) as count from public.${table} where ${where}`, params)).count); }
async function serviceCall(sql, params) {
  await db.exec("set role service_role");
  try { return await one(sql, params); }
  finally { await db.exec("reset role"); }
}

try {
  // Only the Supabase-owned authentication schema is simulated. Every app
  // migration, PostgreSQL constraint, permission, RPC and trigger runs as SQL.
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (
      id uuid primary key,
      email text,
      phone text,
      encrypted_password text,
      email_confirmed_at timestamptz,
      phone_confirmed_at timestamptz,
      confirmed_at timestamptz,
      last_sign_in_at timestamptz,
      banned_until timestamptz,
      created_at timestamptz default now(),
      updated_at timestamptz default now(),
      raw_user_meta_data jsonb default '{}'::jsonb,
      raw_app_meta_data jsonb default '{}'::jsonb,
      confirmation_token text,
      recovery_token text
    );
  `);
  const migrations = (await readdir("supabase/migrations")).filter((file) => file.endsWith(".sql")).sort();
  for (const migration of migrations.filter((file) => file < "202612020001")) {
    await db.exec(await readFile(`supabase/migrations/${migration}`, "utf8"));
  }
  for (const person of people) {
    await db.query("insert into auth.users (id,email,raw_user_meta_data,raw_app_meta_data) values ($1,$2,$3,$4)",
      [person.id, person.email, JSON.stringify({ name: person.name }), JSON.stringify({ role: person.role })]);
  }

  // Seed through the real domain before applying the new migrations, so this
  // also tests upgrading a database that already contains user operations.
  let state = people.reduce((current, person) => initializeState(current, person, people, now), emptyState());
  state = act(state, bob, "offer.add", { t: "Разбор JavaScript", d: "Разберём задачи и подготовимся к занятию.", cat: "Разработка", f: "Онлайн", l: "Начинающий", m1: 30, m2: 120 }, "offer-bob");
  state = act(state, alice, "favorite.set", { selected: true }, "offer-bob");
  state = act(state, bob, "availability.add", { startAt: "2027-01-01T10:00:00.000Z", endAt: "2027-01-01T13:00:00.000Z", timeZone: "Asia/Qyzylorda" }, "shared-window");
  state = act(state, alice, "availability.add", { startAt: "2027-01-02T10:00:00.000Z", endAt: "2027-01-02T13:00:00.000Z", timeZone: "UTC" }, "shared-window");
  state = act(state, alice, "request.create", { offerId: "offer-bob", minutes: 60, scheduledAt: "2027-01-01T10:00:00.000Z", message: "Первое сообщение участника" }, "request-alice");
  state = act(state, bob, "request.status", { status: "accepted" }, "request-alice");
  state = act(state, bob, "request.message", { text: "Встреча подтверждена", messageId: "message-bob" }, "request-alice");
  state = act(state, alice, "support.create", { requestId: "request-alice", text: "Нужна помощь с условиями занятия." }, "case-alice");
  state = act(state, admin, "support.message", { text: "Уточняем условия занятия", messageId: "message-admin" }, "case-alice");
  state = act(state, admin, "admin.transfer", { from: alice.email, to: bob.email, minutes: 5, reason: "Корректировка по согласованию участников" }, "admin-transfer");
  state = act(state, alice, "review.add", { rating: 5, text: "Удобный сервис для обмена полезными навыками." }, "review-alice");
  await db.query("select public.skillbarter_commit_state(0,$1::jsonb)", [JSON.stringify(state)]);

  for (const migration of migrations.filter((file) => file >= "202612020001")) {
    await db.exec(await readFile(`supabase/migrations/${migration}`, "utf8"));
  }
  const expectedCounts = { favorites: 1, wallet_accounts: 3, wallet_reservations: 1, request_status_history: 2,
    request_messages: 2, notifications: state.ledger.activity.notifications.length,
    availability_calendars: 2, availability_windows: 2, support_messages: 2, admin_actions: 1 };
  for (const [table, expected] of Object.entries(expectedCounts)) assert.equal(await count(table), expected, `backfill ${table}`);
  checked("existing favorites, accounts, requests, messages, notifications, calendars and admin actions are backfilled");
  assert.equal(Number((await serviceCall('select count(*) as count from reports."Избранное"')).count), 1);
  assert.equal((await serviceCall('select "Почта участника" as email, "ID услуги" as offer_id from reports."Избранное"')).email, alice.email);
  assert.equal((await serviceCall('select "Заказчик" as customer, "Статус" as status from reports."Заявки"')).status, "Согласована");
  assert.equal(Number((await one("select count(*) as count from pg_catalog.pg_views where schemaname='reports'")).count), 19);
  checked("all Russian reporting names and column headers select the original data with server permissions");
  assert.equal((await one("select user_id from public.wallet_accounts where email=$1", [alice.email])).user_id, alice.id);
  assert.equal((await one("select reserved_minutes from public.wallet_balances where email=$1", [alice.email])).reserved_minutes, 60);
  assert.equal(await count("availability_windows", "id = 'shared-window'"), 2);
  checked("identity mapping, reserved balance and owner-scoped calendar IDs survive migration");

  async function commit(next, actor, action, operationId = null, revision = undefined) {
    const currentRevision = revision ?? (await one("select revision from public.application_state where id=1")).revision;
    const result = await serviceCall("select public.skillbarter_commit_monitored_state($1,$2::jsonb,$3::uuid,$4,$5,$6) as committed",
      [currentRevision, JSON.stringify(next), actor.id, actor.email, action, operationId]);
    if (result.committed) state = next;
    return result.committed;
  }
  async function action(actor, name, values = {}, id) {
    assert.equal(await commit(act(state, actor, name, values, id), actor, name, id || values.messageId || null), true);
  }

  const auditBeforeNoop = await count("operation_log");
  assert.equal(auditBeforeNoop, 0, "historical state must not be presented as newly observed operations");
  assert.equal(await commit(state, alice, "state.initialize"), true);
  assert.equal(await count("operation_log"), auditBeforeNoop);
  checked("an unchanged source state produces no false row-change audit records");

  await action(alice, "favorite.set", { selected: false }, "offer-bob");
  assert.equal(await count("favorites"), 0);
  assert.equal(Number((await serviceCall('select count(*) as count from reports."Избранное"')).count), 0);
  const removed = await one("select * from public.operation_log where entity_table='favorites' and operation='DELETE' order by id desc limit 1");
  assert.equal(removed.actor_id, alice.id);
  assert.equal(removed.actor_email, alice.email);
  assert.equal(removed.action, "favorite.set");
  assert.equal(removed.operation_id, "offer-bob");
  assert.equal(removed.before_data.offer_id, "offer-bob");
  assert.equal(removed.after_data, null);
  await action(alice, "favorite.set", { selected: true }, "offer-bob");
  assert.equal(await count("favorites"), 1);
  assert.equal(await count("operation_log", "entity_table='favorites' and operation='DELETE'"), 1);
  checked("favorite add/remove changes rows while retaining attributed deletion history");

  const auditBeforeStale = await count("operation_log");
  const staleState = act(state, alice, "favorite.set", { selected: false }, "offer-bob");
  assert.equal(await commit(staleState, alice, "favorite.set", "offer-bob", -1), false);
  assert.equal(await count("favorites"), 1);
  assert.equal(await count("operation_log"), auditBeforeStale);
  checked("a stale compare-and-swap does not alter projections or append audit records");

  await assert.rejects(async () => serviceCall("select public.skillbarter_commit_monitored_state($1,$2::jsonb,$3::uuid,$4,$5,$6)",
    [(await one("select revision from public.application_state where id=1")).revision, JSON.stringify(state), alice.id, bob.email, "favorite.set", "offer-bob"]));
  assert.equal(await count("operation_log"), auditBeforeStale);
  checked("an actor ID/email mismatch cannot attribute or commit a state change");

  await action(bob, "request.read", {}, "request-alice");
  assert.ok((await one("select read_by from public.request_messages where id='request-alice:first-message'")).read_by.includes(bob.email));
  assert.equal(await count("notifications", "recipient_email=$1 and type <> 'support' and read_at is null", [bob.email]), 0);
  checked("message read receipts and notification read times are synchronized");

  await action(admin, "admin.requestStatus", { status: "pending", reason: "Повторное согласование по просьбе участников" }, "request-alice");
  assert.equal(await count("wallet_reservations"), 0);
  await action(admin, "admin.requestStatus", { status: "accepted", reason: "Время подтверждено обоими участниками" }, "request-alice");
  assert.equal(await count("wallet_reservations"), 1);
  assert.equal(await count("request_status_history", "request_id='request-alice' and status='accepted'"), 2);
  checked("reservation release/recreation and repeated request statuses retain every history event");

  actionTime = "2026-12-02T09:00:00.000Z";
  await action(admin, "admin.requestStatus", { status: "pending", reason: "Уточнение условий перед новым резервом" }, "request-alice");
  actionTime = "2026-12-02T10:00:00.000Z";
  await action(admin, "admin.requestStatus", { status: "in_progress", reason: "Участники уже начали согласованное занятие" }, "request-alice");
  const reservationStarted = (await one("select reserved_at from public.wallet_reservations where request_id='request-alice'")).reserved_at;
  assert.equal(new Date(reservationStarted).toISOString(), actionTime);
  actionTime = "2026-12-02T11:00:00.000Z";
  await action(admin, "admin.requestStatus", { status: "accepted", reason: "Корректировка этапа без освобождения минут" }, "request-alice");
  assert.equal(new Date((await one("select reserved_at from public.wallet_reservations where request_id='request-alice'")).reserved_at).toISOString(), "2026-12-02T10:00:00.000Z");
  actionTime = "2026-12-02T12:00:00.000Z";
  await action(admin, "admin.requestStatus", { status: "pending", reason: "Повторное согласование с освобождением минут" }, "request-alice");
  actionTime = "2026-12-02T13:00:00.000Z";
  await action(admin, "admin.requestStatus", { status: "accepted", reason: "Новое согласование и новый резерв минут" }, "request-alice");
  assert.equal(new Date((await one("select reserved_at from public.wallet_reservations where request_id='request-alice'")).reserved_at).toISOString(), actionTime);
  checked("reservation timestamps track the current continuous hold, including direct admin starts and reacceptance");

  await action(bob, "request.status", { status: "in_progress" }, "request-alice");
  await action(bob, "request.status", { status: "awaiting_confirmation" }, "request-alice");
  await action(alice, "request.status", { status: "completed" }, "request-alice");
  assert.equal(await count("wallet_reservations"), 0);
  assert.equal(await count("wallet_transactions", "id='request:request-alice'"), 1);
  assert.equal((await one("select total_minutes,reserved_minutes from public.wallet_balances where email=$1", [alice.email])).total_minutes, 55);
  checked("completed service charges once and releases the detailed reservation");

  await action(alice, "member-review.add", { requestId: "request-alice", rating: 5,
    text: "Занятие прошло отлично, исполнитель всё понятно объяснил." }, "member-review-alice");
  assert.equal(await count("member_reviews"), 1);
  const savedMemberReview = await one("select author_id,target_id,rating from public.member_reviews where id='member-review-alice'");
  assert.equal(savedMemberReview.author_id, alice.id);
  assert.equal(savedMemberReview.target_id, bob.id);
  assert.equal(savedMemberReview.rating, 5);
  assert.equal(Number((await serviceCall('select count(*) as count from reports."Отзывы участников"')).count), 1);
  const memberReviewLog = await one("select actor_id,action from public.operation_log where entity_table='member_reviews' order by id desc limit 1");
  assert.equal(memberReviewLog.actor_id, alice.id);
  assert.equal(memberReviewLog.action, "member-review.add");
  const beforeMemberReplay = await count("operation_log");
  await action(alice, "member-review.add", { requestId: "request-alice", rating: 5,
    text: "Занятие прошло отлично, исполнитель всё понятно объяснил." }, "member-review-alice");
  assert.equal(await count("member_reviews"), 1);
  assert.equal(await count("operation_log"), beforeMemberReplay);
  checked("member reviews persist atomically, have a Russian report and attributed audit, and stay unique on retries");

  await action(bob, "availability.remove", {}, "shared-window");
  assert.equal(await count("availability_windows", "owner_email=$1", [bob.email]), 0);
  assert.equal(await count("availability_calendars", "owner_email=$1", [bob.email]), 1);
  assert.equal(await count("availability_windows", "owner_email=$1", [alice.email]), 1);
  checked("removing the last window keeps its calendar and preserves another owner's matching window ID");

  await action(admin, "support.resolve", { action: "reject", reason: "Условия согласованы, нарушение не подтверждено" }, "case-alice");
  assert.equal(await count("support_messages", "id='case-alice:decision'"), 1);
  assert.equal(await count("admin_actions"), state.ledger.support.audit.length);
  assert.equal((await one("select status from public.complaints where id='case-alice'")).status, "rejected");
  checked("support decisions synchronize the complaint, correspondence and administrator history");

  const profileResult = await serviceCall("select public.skillbarter_update_profile($1::uuid,$2,$3,$4::jsonb) as updated",
    [alice.id, alice.email, "Алиса Обновлённая", JSON.stringify({ city: "Кызылорда", about: "Проверка профиля", skills: ["JavaScript"] })]);
  assert.equal(profileResult.updated, true);
  const profileLog = await one("select * from public.operation_log where entity_table='profiles' and action='profile.update' order by id desc limit 1");
  assert.equal(profileLog.actor_id, alice.id);
  assert.equal(profileLog.after_data.name, "Алиса Обновлённая");
  checked("profile changes record the verified actor and changed profile data");

  const newUserId = "44444444-4444-4444-8444-444444444444";
  await db.query(`insert into auth.users (id,email,encrypted_password,confirmation_token,recovery_token,raw_user_meta_data,raw_app_meta_data)
    values ($1,'new@example.test','password-hash-DO-NOT-LOG','confirmation-DO-NOT-LOG','recovery-DO-NOT-LOG',$2,$3)`,
    [newUserId, JSON.stringify({ name: "Новый участник", privateSecret: "metadata-DO-NOT-LOG" }), JSON.stringify({ role: "user", privateSecret: "app-metadata-DO-NOT-LOG" })]);
  const authRegister = await one("select * from public.operation_log where entity_table='auth.users' and entity_id=$1 order by id desc limit 1", [newUserId]);
  assert.equal(authRegister.action, "auth.register");
  assert.equal(authRegister.actor_id, null, "previous RPC context must not leak into Auth triggers");
  assert.equal(authRegister.after_data.email, "new@example.test");
  assert.ok(!JSON.stringify(authRegister).includes("DO-NOT-LOG"));
  const authAuditBeforeSecretChange = await count("operation_log", "entity_table='auth.users'");
  await db.query("update auth.users set encrypted_password='changed-hash-DO-NOT-LOG',confirmation_token='changed-token-DO-NOT-LOG' where id=$1", [newUserId]);
  assert.equal(await count("operation_log", "entity_table='auth.users'"), authAuditBeforeSecretChange);
  await db.query("update auth.users set last_sign_in_at='2026-12-02T09:00:00Z' where id=$1", [newUserId]);
  const authLogin = await one("select * from public.operation_log where entity_table='auth.users' and entity_id=$1 order by id desc limit 1", [newUserId]);
  assert.equal(authLogin.action, "auth.sign_in");
  assert.equal(authLogin.actor_id, null);
  assert.ok(!JSON.stringify(await rows("select before_data,after_data from public.operation_log")).includes("DO-NOT-LOG"));
  checked("Auth registration/sign-in are monitored without password hashes, tokens, private metadata or leaked actor context");

  await db.exec(await readFile("supabase/tests/monitoring.sql", "utf8"));
  checked("SQL rollback and database privilege regressions pass");
  console.log(`Database integration checks passed: ${checks}. All data was in an isolated in-memory PostgreSQL instance.`);
} finally {
  await db.close();
}
