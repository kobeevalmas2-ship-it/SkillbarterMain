"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/components/AuthContext";
import { useLanguage } from "@/components/LanguageContext";

export default function ForgotPasswordPage() {
  const { t } = useLanguage();
  const { requestPasswordReset, configured, ready, error: authError } = useAuth();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try { await requestPasswordReset(email); setSent(true); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <section className="max-w-6xl mx-auto px-4 py-12 md:py-20"><div className="max-w-md mx-auto bg-card border-2 border-ink p-6 md:p-8 sh">
    <Link href="/login" className="lbl text-ink/60 hover:text-ink">{t("← Ко входу")}</Link>
    <h1 className="font-head font-extrabold text-4xl mt-5">{t("Восстановление пароля")}</h1>
    <p className="mt-2 text-ink/65">{t("Укажите почту аккаунта — пришлём ссылку для смены пароля.")}</p>
    {sent ? <p role="status" className="border-2 border-green-700 bg-green-50 text-green-900 p-3 mt-6">{t("Если аккаунт с таким адресом существует, на него отправлено письмо со ссылкой для смены пароля.")}</p> : <form onSubmit={submit} className="grid gap-4 mt-7">
      <label className="grid gap-1.5 text-sm font-semibold">{t("Электронная почта")}<input className="fld" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} /></label>
      {(error || authError) && <p role="alert" className="border-2 border-red-700 bg-red-50 text-red-800 p-3 text-sm">{t(error || authError)}</p>}
      <button className="btn bg-y disabled:opacity-50" disabled={busy || !ready || !configured}>{t(busy ? "Подождите…" : "Отправить ссылку")}</button>
    </form>}
  </div></section>;
}
