import { ApiError } from "./supabase.mjs";
import { confirmationTokens, PASSWORD_RECOVERY_ERROR } from "../auth-confirmation.mjs";

export { PASSWORD_RECOVERY_ERROR } from "../auth-confirmation.mjs";

function recoveryError(error, sending = false) {
  const code = error?.code;
  if (error?.status === 429 || ["over_email_send_rate_limit", "over_request_rate_limit"].includes(code)) {
    return new ApiError("Слишком много попыток. Подождите и попробуйте снова.", 429);
  }
  if (code === "weak_password") return new ApiError("Пароль не соответствует требованиям безопасности Supabase.");
  if (code === "same_password") return new ApiError("Новый пароль должен отличаться от текущего.");
  if (["reauthentication_needed", "reauthentication_not_valid"].includes(code)) {
    return new ApiError("Для смены пароля запросите новую ссылку восстановления и откройте последнее письмо.", 401);
  }
  if (["session_not_found", "session_expired", "refresh_token_not_found", "refresh_token_already_used", "bad_jwt", "flow_state_expired", "otp_expired"].includes(code)
    || error?.status === 401 || error?.status === 403) {
    return new ApiError(PASSWORD_RECOVERY_ERROR, 401);
  }
  if (!error || error.status >= 500 || error.name === "AuthRetryableFetchError" || error instanceof TypeError) {
    return new ApiError("Сервис временно недоступен. Попробуйте ещё раз.", 503);
  }
  return new ApiError(sending
    ? "Не удалось отправить ссылку для восстановления. Попробуйте ещё раз."
    : "Не удалось изменить пароль. Попробуйте ещё раз.");
}

export async function requestPasswordReset(auth, email, redirectTo) {
  if (typeof email !== "string") throw new ApiError("Введите корректный адрес электронной почты.");
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254) {
    throw new ApiError("Введите корректный адрес электронной почты.");
  }
  let result;
  try { result = await auth.auth.resetPasswordForEmail(normalized, { redirectTo }); }
  catch (error) { throw recoveryError(error, true); }
  // Never disclose whether the supplied address has an account.
  if (result?.error && result.error.code !== "user_not_found") throw recoveryError(result.error, true);
  return { sent: true };
}

export async function resetUserPassword(auth, { actor, expectedActorId, password, session, saveSession = async () => {} }) {
  if (!actor?.id) throw new ApiError(PASSWORD_RECOVERY_ERROR, 401);
  if (expectedActorId !== actor.id) throw new ApiError("Аккаунт изменился. Обновите страницу.", 409);
  if (typeof password !== "string" || password.length < 6 || password.length > 1024) {
    throw new ApiError("Пароль должен содержать от 6 до 1024 символов.");
  }
  let tokens;
  try { tokens = confirmationTokens(session); }
  catch { throw new ApiError(PASSWORD_RECOVERY_ERROR, 401); }

  let established;
  try { established = await auth.auth.setSession(tokens); }
  catch (error) { throw recoveryError(error); }
  if (established?.error) throw recoveryError(established.error);
  if (!established?.data?.session || established.data.user?.id !== actor.id
    || established.data.session.user?.id !== actor.id) throw new ApiError(PASSWORD_RECOVERY_ERROR, 401);

  // setSession may rotate an expired access/refresh pair. Keep that valid pair
  // even when Supabase then rejects a weak, reused or insufficiently fresh password.
  await saveSession(established.data.session);
  let updated;
  try { updated = await auth.auth.updateUser({ password }); }
  catch (error) { throw recoveryError(error); }
  if (updated?.error) throw recoveryError(updated.error);
  if (updated?.data?.user?.id !== actor.id) throw new ApiError(PASSWORD_RECOVERY_ERROR, 401);

  // Password persistence has succeeded. A separate logout failure cannot undo
  // that write, so don't tell the user that the password update failed.
  try { await auth.auth.signOut({ scope: "global" }); } catch { /* Clear local cookies in the route regardless. */ }
  return { updated: true };
}
