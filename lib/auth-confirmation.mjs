import { safeAuthNext } from "./auth-navigation.mjs";

export const EMAIL_CONFIRMATION_ERROR = "Ссылка подтверждения недействительна или устарела. Откройте последнее письмо или войдите, если адрес уже подтверждён.";
export const PASSWORD_RECOVERY_ERROR = "Ссылка для восстановления недействительна или устарела. Запросите новую ссылку.";

const validToken = (value) => typeof value === "string" && value.length > 0 && value.length <= 16384 && !/[\s\u0000-\u001f\u007f]/.test(value);

// Token pairs are accepted only in the POST body, never in a redirect query.
export function confirmationTokens(values) {
  if (!values || typeof values !== "object" || Array.isArray(values) ||
      !validToken(values.access_token) || !validToken(values.refresh_token)) {
    throw new Error(EMAIL_CONFIRMATION_ERROR);
  }
  return { access_token: values.access_token, refresh_token: values.refresh_token };
}

export function parseEmailConfirmationHash(hash, { allowRecovery = false } = {}) {
  if (typeof hash !== "string" || !hash.startsWith("#") || hash.length > 34000) throw new Error(EMAIL_CONFIRMATION_ERROR);
  const params = new URLSearchParams(hash.slice(1));
  if (params.has("error") || params.has("error_code") || params.has("error_description") ||
      !["signup", "email", ...(allowRecovery ? ["recovery"] : [])].includes(params.get("type")) ||
      (params.has("token_type") && params.get("token_type") !== "bearer") ||
      ["access_token", "refresh_token", "type", "token_type"].some((name) => params.getAll(name).length > 1)) {
    throw new Error(EMAIL_CONFIRMATION_ERROR);
  }
  return confirmationTokens({ access_token: params.get("access_token"), refresh_token: params.get("refresh_token") });
}

// The actual provider flow is carried in the fragment. A recovery redirect
// query may also be present, but cannot turn a signup link into recovery.
export function parseEmailCallback(hash, search = "") {
  if (typeof search !== "string" || search.length > 34000) throw new Error(EMAIL_CONFIRMATION_ERROR);
  const query = new URLSearchParams(search);
  const fragmentType = typeof hash === "string" ? new URLSearchParams(hash.slice(1)).get("type") : null;
  const queryType = query.get("type");
  if (query.getAll("type").length > 1 || query.has("error") || query.has("error_code") || query.has("error_description") ||
      (queryType !== null && queryType !== "recovery") || (queryType === "recovery" && fragmentType !== "recovery")) {
    throw new Error(EMAIL_CONFIRMATION_ERROR);
  }
  const recovery = fragmentType === "recovery";
  const tokens = parseEmailConfirmationHash(hash, { allowRecovery: recovery });
  return { tokens, recovery, destination: recovery ? "/reset-password" : safeAuthNext(query.get("next") || "/day") };
}
