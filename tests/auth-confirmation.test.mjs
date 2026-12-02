import test from "node:test";
import assert from "node:assert/strict";
import { confirmationTokens, EMAIL_CONFIRMATION_ERROR, parseEmailCallback, parseEmailConfirmationHash } from "../lib/auth-confirmation.mjs";
import { safeAuthNext } from "../lib/auth-navigation.mjs";

const tokens = { access_token: "signed.access.token", refresh_token: "refresh-token" };
const fragment = (type = "signup") => `#${new URLSearchParams({ ...tokens, type, token_type: "bearer", expires_in: "3600" })}`;

test("signup and email fragments yield only the server session token pair", () => {
  for (const type of ["signup", "email"]) assert.deepEqual(parseEmailConfirmationHash(fragment(type)), tokens);
  assert.deepEqual(confirmationTokens({ ...tokens, next: "https://attacker.example", role: "admin" }), tokens);
});

test("confirmation refuses missing, malformed, oversized and duplicated token values", () => {
  for (const values of [null, undefined, [], {}, { access_token: tokens.access_token }, { ...tokens, access_token: "" },
    { ...tokens, refresh_token: " " }, { ...tokens, access_token: "token\nvalue" },
    { ...tokens, refresh_token: "x".repeat(16385) }, { ...tokens, access_token: 42 }]) {
    assert.throws(() => confirmationTokens(values), { message: EMAIL_CONFIRMATION_ERROR });
  }
  for (const hash of [undefined, "", "#", fragment().slice(1), `${fragment()}&access_token=second`, `${fragment()}&type=email`, `#${"x".repeat(34001)}`]) {
    assert.throws(() => parseEmailConfirmationHash(hash), { message: EMAIL_CONFIRMATION_ERROR });
  }
});

test("expired links and recovery or unrelated auth flows never become signup sessions", () => {
  for (const type of ["recovery", "invite", "magiclink", "email_change", "", "SIGNUP"]) {
    assert.throws(() => parseEmailConfirmationHash(fragment(type)), { message: EMAIL_CONFIRMATION_ERROR });
  }
  for (const suffix of ["&error=access_denied", "&error_code=otp_expired", "&error_description=secret-provider-detail", "&token_type=other"]) {
    assert.throws(() => parseEmailConfirmationHash(`${fragment()}${suffix}`), { message: EMAIL_CONFIRMATION_ERROR });
  }
});

test("parser errors never expose a token or provider error description", () => {
  try {
    parseEmailConfirmationHash(`${fragment()}&error_description=sensitive-detail`);
    assert.fail("an invalid fragment must throw");
  } catch (error) {
    assert.equal(error.message, EMAIL_CONFIRMATION_ERROR);
    assert.doesNotMatch(error.message, /signed\.access\.token|refresh-token|sensitive-detail/);
  }
});

test("recovery email callbacks keep the reset form destination with or without redirect query", () => {
  for (const search of ["", "?type=recovery", "?type=recovery&next=https%3A%2F%2Fattacker.example", "?next=%2Fwallet"]) {
    const callback = parseEmailCallback(fragment("recovery"), search);
    assert.deepEqual(callback, { tokens, recovery: true, destination: "/reset-password" });
    assert.equal(safeAuthNext(callback.destination), "/reset-password");
  }
});

test("signup callbacks remain signup and preserve only safe destinations", () => {
  assert.deepEqual(parseEmailCallback(fragment("signup"), "?next=%2Fservices%3Fcreate%3D1"), {
    tokens, recovery: false, destination: "/services?create=1",
  });
  assert.equal(parseEmailCallback(fragment("email")).destination, "/day");
  assert.equal(parseEmailCallback(fragment("signup"), "?next=%2F%2Fattacker.example").destination, "/");
  for (const type of ["signup", "email"]) {
    assert.throws(() => parseEmailCallback(fragment(type), "?type=recovery"), { message: EMAIL_CONFIRMATION_ERROR });
  }
});

test("malformed and expired recovery callbacks cannot create a session", () => {
  for (const hash of ["", "#error=access_denied&error_code=otp_expired&type=recovery", `${fragment("recovery")}&access_token=second`,
    `${fragment("recovery")}&type=signup`, `${fragment("recovery")}&error_description=sensitive-detail`, fragment("invite")]) {
    assert.throws(() => parseEmailCallback(hash, "?type=recovery"), { message: EMAIL_CONFIRMATION_ERROR });
  }
  for (const search of ["?type=recovery&type=recovery", "?type=signup", "?type=recovery&error=expired", "?type=recovery&error_code=otp_expired"]) {
    assert.throws(() => parseEmailCallback(fragment("recovery"), search), { message: EMAIL_CONFIRMATION_ERROR });
  }
});
