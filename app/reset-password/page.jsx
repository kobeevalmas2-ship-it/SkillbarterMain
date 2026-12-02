"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/components/AuthContext";
import { useLanguage } from "@/components/LanguageContext";

export default function ResetPasswordPage() {
  const { t } = useLanguage();
  const { user, ready, resetPassword, refresh } = useAuth();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault(); setError("");
    if (password.length < 6) return setError("Пароль должен содержать не менее 6 символов.");
    if (password !== confirmation) return setError("Пароли не совпадают.");
    setBusy(true);
    try { await resetPassword(password); setDone(true); await refresh(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <section className="max-w-6xl mx-auto px-4 py-12 md:py-20"><div className="max-w-md mx-auto bg-card border-2 border-ink p-6 md:p-8 sh">
    <h1 className="font-head font-extrabold text-4xl">{t("Новый пароль")}</h1>
    {done ? <><p role="status" className="mt-5">{t("Пароль изменён. Теперь можно войти с новым паролем.")}</p><Link href="/login" className="btn bg-y inline-block mt-6">{t("Перейти ко входу")}</Link></> : !ready ? <p className="mt-5">{t("Подождите…")}</p> : !user ? <><p className="mt-5">{t("Ссылка недействительна или срок её действия истёк. Запросите новую.")}</p><Link href="/forgot-password" className="btn bg-y inline-block mt-6">{t("Запросить новую ссылку")}</Link></> : <form onSubmit={submit} className="grid gap-4 mt-6">
      <label className="grid gap-1.5 text-sm font-semibold">{t("Новый пароль")}<input className="fld" type="password" autoComplete="new-password" minLength={6} required value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} /></label>
      <label className="grid gap-1.5 text-sm font-semibold">{t("Повторите пароль")}<input className="fld" type="password" autoComplete="new-password" minLength={6} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} disabled={busy} /></label>
      {error && <p role="alert" className="border-2 border-red-700 bg-red-50 text-red-800 p-3 text-sm">{t(error)}</p>}
      <button className="btn bg-y disabled:opacity-50" disabled={busy}>{t(busy ? "Подождите…" : "Сохранить пароль")}</button>
    </form>}
  </div></section>;
}
