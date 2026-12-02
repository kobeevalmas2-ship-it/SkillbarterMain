"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "./AuthContext";
import { useLanguage } from "./LanguageContext";
import { useWallet } from "./WalletContext";
import LoadingState from "./LoadingState";
import Art from "./Art";
import { apiRequest } from "@/lib/api.mjs";
import { REQUEST_STATUS_LABELS } from "@/lib/requests.mjs";

function Avatar({ person, large = false }) {
  return <span className={`grid place-items-center overflow-hidden shrink-0 rounded-full border-2 border-ink bg-pu text-k font-head font-extrabold ${large ? "h-32 w-32 sm:h-40 sm:w-40 text-4xl" : "h-11 w-11 text-sm"}`}>
    {person.avatar ? <img src={person.avatar} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" /> : (person.name || "?").trim().slice(0, 2).toLocaleUpperCase()}
  </span>;
}

function MemberName({ person, children, className = "" }) {
  const { t } = useLanguage();
  return person.id ? <Link href={`/profile/${encodeURIComponent(person.id)}`} className={`underline-offset-4 hover:underline ${className}`} aria-label={t("Открыть профиль: {name}", { name: person.name })}>{children || person.name}</Link>
    : <span className={className}>{children || person.name || t("Удалённый участник")}</span>;
}

function formattedDate(value, locale, options = { dateStyle: "medium" }) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(locale, options).format(date) : "—";
}

export default function MemberProfile({ id }) {
  const { user, ready: authReady } = useAuth();
  const { t, locale } = useLanguage();
  const { mutate } = useWallet();
  const identity = `${id}:${user?.id || "guest"}`;
  const sequence = useRef(0);
  const [snapshot, setSnapshot] = useState({ identity: null, data: null, error: "", loading: true });
  const [tab, setTab] = useState("services");
  const [showReview, setShowReview] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const dialog = useRef(null);
  const pendingReview = useRef(false);
  const reviewOperation = useRef(null);
  const panel = useRef(null);
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;

  const load = useCallback(async () => {
    if (!authReady || (id === "me" && !user)) return;
    const current = ++sequence.current;
    setSnapshot((previous) => ({ identity, data: previous.identity === identity ? previous.data : null, error: "", loading: true }));
    try {
      const data = await apiRequest(`/api/profiles/${encodeURIComponent(id)}`);
      if (sequence.current === current && currentIdentity.current === identity) setSnapshot({ identity, data, error: "", loading: false });
    } catch (error) {
      if (sequence.current === current && currentIdentity.current === identity) setSnapshot({ identity, data: null, error: error.message, loading: false });
    }
  }, [authReady, id, identity, user?.id]);

  useEffect(() => {
    load();
    const onFocus = () => { if (!pendingReview.current && !dialog.current?.open) load(); };
    window.addEventListener("focus", onFocus);
    return () => { sequence.current += 1; window.removeEventListener("focus", onFocus); };
  }, [load]);

  useEffect(() => {
    setTab("services"); setShowReview(false); setRequestId(""); setRating(0); setText("");
    setReviewError(""); setAnnouncement(""); reviewOperation.current = null;
  }, [identity]);

  useEffect(() => {
    if (showReview && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!showReview && dialog.current?.open) dialog.current.close();
  }, [showReview]);

  const data = snapshot.identity === identity ? snapshot.data : null;
  const eligible = data?.viewer?.eligibleReviews || [];

  function openReview() {
    setRequestId(eligible[0]?.requestId || ""); setRating(0); setText(""); setReviewError("");
    reviewOperation.current = null; setShowReview(true);
  }

  async function submitReview(event) {
    event.preventDefault();
    if (pendingReview.current) return;
    const trimmed = text.trim();
    if (!eligible.some((item) => item.requestId === requestId)) return setReviewError("Выберите завершённый обмен.");
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return setReviewError("Выберите оценку от 1 до 5.");
    if (trimmed.length < 10 || trimmed.length > 1000) return setReviewError("Напишите отзыв от 10 до 1000 символов.");
    const submissionIdentity = identity;
    const values = { requestId, rating, text: trimmed };
    const fingerprint = JSON.stringify(values);
    if (reviewOperation.current?.fingerprint !== fingerprint) reviewOperation.current = { fingerprint, id: crypto.randomUUID() };
    pendingReview.current = true; setReviewBusy(true); setReviewError("");
    try {
      await mutate("member-review.add", values, reviewOperation.current.id);
      if (currentIdentity.current !== submissionIdentity) return;
      setShowReview(false); setAnnouncement("Отзыв опубликован."); reviewOperation.current = null;
      await load();
    } catch (error) {
      if (currentIdentity.current === submissionIdentity) setReviewError(error.message);
    } finally { pendingReview.current = false; setReviewBusy(false); }
  }

  if (!authReady) return <section className="max-w-6xl mx-auto px-4 py-12"><LoadingState label="Загрузка профиля…" /></section>;
  if (id === "me" && !user) return <section className="max-w-2xl mx-auto px-4 py-14"><div className="border-2 border-ink bg-card p-7 sm:p-10 sh">
    <span className="lbl text-acc">{t("Ваш аккаунт")}</span><h1 className="font-head font-extrabold text-4xl mt-4">{t("Войдите, чтобы открыть профиль")}</h1>
    <p className="text-ink/65 mt-4">{t("Ваши навыки, отзывы и история обменов будут собраны на одной странице.")}</p>
    <Link href="/login?next=%2Fprofile" className="btn bg-y inline-block mt-7">{t("Войти в аккаунт ↗")}</Link>
  </div></section>;
  if (snapshot.identity !== identity || (!data && snapshot.loading)) return <section className="max-w-6xl mx-auto px-4 py-12"><LoadingState label="Загрузка профиля…" /></section>;
  if (snapshot.error || !data) return <section className="max-w-3xl mx-auto px-4 py-14"><div className="border-2 border-ink bg-card p-7 sh">
    <h1 className="font-head font-extrabold text-3xl">{t("Не удалось открыть профиль")}</h1><p role="alert" className="mt-4">{t(snapshot.error || "Профиль не найден.")}</p>
    <button type="button" onClick={load} className="btn bg-y mt-6">{t("Повторить загрузку")}</button><Link href="/find" className="inline-block ml-5 underline underline-offset-4">{t("Найти помощь ↗")}</Link>
  </div></section>;

  const { profile, stats } = data;
  const offers = data.offers || [], reviews = data.reviews || [], interactions = data.interactions || [];
  const shared = data.viewer?.sharedRequests || [];
  const own = data.viewer?.isOwn;
  const numericRating = typeof stats.rating === "number" && Number.isFinite(stats.rating) ? stats.rating : null;
  const ratingText = numericRating === null ? "—" : new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(numericRating);
  const tabs = [["services", "Услуги", offers.length], ["reviews", "Отзывы", stats.reviewCount || 0], ["history", "История обменов", interactions.length]];

  return <section className="max-w-6xl mx-auto px-4 py-8 md:py-12">
    <div className="flex items-center justify-between gap-4 mb-5"><Link href="/find" className="text-sm font-semibold underline underline-offset-4">{t("← К участникам и услугам")}</Link><span className="lbl text-ink/55">{t(own ? "Мой профиль" : "Профиль участника")}</span></div>
    <header className="relative border-2 border-ink bg-card sh">
      <div aria-hidden="true" className="h-24 sm:h-32 border-b-2 border-ink bg-pu relative overflow-hidden"><div className="absolute -top-14 right-4 h-48 w-48 rounded-full border-2 border-k bg-y" /><div className="absolute -bottom-20 right-44 h-40 w-40 rounded-full border-2 border-k bg-lb" /><div className="absolute top-5 left-7 font-mono text-sm font-bold text-k tracking-[.2em]">SKILLBARTER / {t("СООБЩЕСТВО")}</div></div>
      <div className="px-5 sm:px-9 pb-7 sm:pb-9">
        <div className="flex flex-col sm:flex-row gap-5 sm:gap-7 items-start -mt-16 sm:-mt-20 relative">
          <div className="rounded-full bg-card p-1.5"><Avatar person={profile} large /></div>
          <div className="min-w-0 flex-1 sm:pt-24">
            <div className="flex flex-wrap gap-3 justify-between items-start"><div className="min-w-0"><h1 className="font-head font-extrabold text-3xl sm:text-4xl break-words">{profile.name}</h1><p className="text-sm text-ink/60 mt-2 flex flex-wrap gap-x-4 gap-y-1">{profile.city && <span className="break-words">⌖ {profile.city}</span>}{profile.joinedAt && <span>{t("В сообществе с {date}", { date: formattedDate(profile.joinedAt, locale, { month: "long", year: "numeric" }) })}</span>}</p></div>
              {own ? <Link href="/profile/edit" className="btn bg-y shrink-0">{t("Редактировать профиль")}</Link> : <span className="inline-flex items-center gap-2 border-2 border-ink bg-lb text-k px-3 py-2 text-sm font-bold"><span aria-hidden="true">↔</span>{t("Участник SkillBarter")}</span>}
            </div>
            <p className="mt-5 text-sm sm:text-base leading-relaxed whitespace-pre-wrap break-words max-w-3xl">{profile.about || t("Участник ещё не добавил описание.")}</p>
            {profile.skills?.length > 0 && <ul className="flex flex-wrap gap-2 mt-4" aria-label={t("Навыки")}>{profile.skills.map((skill, index) => <li key={`${skill}:${index}`} className="border border-ink rounded-full px-3 py-1 text-xs font-semibold break-words max-w-full">{skill}</li>)}</ul>}
          </div>
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-4 border-y-2 border-ink mt-7 divide-x-0 sm:divide-x-2 divide-ink">
          {[[`${numericRating === null ? "" : "★ "}${ratingText}`, "Рейтинг"], [stats.completedExchanges || 0, "Завершённых обменов"], [stats.partnersCount || 0, "Партнёров по обмену"], [stats.reviewCount || 0, "Отзывов об участнике"]].map(([value, label]) => <div key={label} className="p-4 sm:px-6"><dd className="font-head font-extrabold text-3xl">{value}</dd><dt className="text-xs text-ink/65 mt-1">{t(label)}</dt></div>)}
        </dl>
        <div className="flex flex-wrap items-center gap-3 mt-6">
          {own ? <><Link href="/services?create=1" className="btn bg-y">{t("Добавить услугу")}</Link><Link href="/requests" className="border-2 border-ink px-4 py-2.5 text-sm font-bold">{t("Мои заявки")}</Link></> : <>
            {offers.length > 0 && <button type="button" onClick={() => { setTab("services"); panel.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className="btn bg-y">{t("Выбрать услугу")}</button>}
            {shared.length > 0 && <Link href={`/requests/${encodeURIComponent(shared[0].id)}`} className="border-2 border-ink px-4 py-2.5 text-sm font-bold">{t("Открыть заявку и чат")}</Link>}
            {eligible.length > 0 && <button type="button" onClick={openReview} className="border-2 border-ink px-4 py-2.5 text-sm font-bold">{t("Оставить отзыв")}</button>}
            {!user && <Link href={`/login?next=${encodeURIComponent(`/profile/${profile.id}`)}`} className="text-sm font-semibold underline underline-offset-4">{t("Войти, чтобы взаимодействовать")}</Link>}
          </>}
        </div>
      </div>
    </header>

    <aside className="grid md:grid-cols-[1fr_auto] gap-4 border-2 border-ink bg-lb text-k p-5 mt-7" aria-label={t("Опыт участника")}>
      <div><h2 className="font-head font-bold text-lg">{t("Репутация из реальных обменов")}</h2><p className="text-sm mt-1 leading-relaxed">{t("Оценки могут оставлять только участники завершённых обменов. Они помогают познакомиться с опытом человека.")}</p>{numericRating === null && <p className="text-sm mt-2 font-semibold">{t("Оценок пока нет — это ещё не говорит о надёжности участника.")}</p>}</div>
      <div className="flex flex-wrap md:flex-col gap-x-6 gap-y-2 text-sm"><p>{t("Помог другим: {count}", { count: stats.providedCount || 0 })}</p><p>{t("Получил помощь: {count}", { count: stats.receivedCount || 0 })}</p>{stats.refundedExchanges > 0 && <p>{t("Обменов с возвратом: {count}", { count: stats.refundedExchanges })}</p>}</div>
    </aside>
    {announcement && <p role="status" className="border-2 border-green-700 bg-green-50 text-green-900 p-3 mt-5">{t(announcement)}</p>}

    <div className="mt-9 scroll-mt-6" ref={panel}>
      <div role="tablist" aria-label={t("Разделы профиля")} className="flex border-b-2 border-ink gap-2 sm:gap-5 overflow-x-auto">
        {tabs.map(([value, label, count], index) => <button key={value} type="button" id={`member-tab-${value}`} role="tab" aria-selected={tab === value} aria-controls={`member-panel-${value}`} tabIndex={tab === value ? 0 : -1}
          onClick={() => setTab(value)} onKeyDown={(event) => { if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return; event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length; setTab(tabs[next][0]); document.getElementById(`member-tab-${tabs[next][0]}`)?.focus(); }}
          className={`px-3 sm:px-5 py-4 whitespace-nowrap text-sm font-bold border-2 border-b-0 border-ink ${tab === value ? "bg-y text-k" : "border-transparent"}`}>
          {t(label)} <span className="inline-block ml-2 rounded-full border border-current px-2 text-xs">{count}</span>
        </button>)}
      </div>

      <div id={`member-panel-${tab}`} role="tabpanel" aria-labelledby={`member-tab-${tab}`} tabIndex={0} className="pt-6 focus:outline-none">
        {tab === "services" && (offers.length ? <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">{offers.map((offer) => <Link key={offer.id} href={`/offers/${encodeURIComponent(offer.id)}`} className="border-2 border-ink bg-card shs flex flex-col overflow-hidden group" aria-label={t("Подробнее: {title}", { title: offer.t })}>
          <div className="border-b-2 border-ink"><Art cat={offer.cat} /></div><div className="p-5 flex flex-col flex-1"><span className="lbl text-acc">{t(offer.cat)}</span><h2 className="font-head font-extrabold text-2xl break-words mt-3 group-hover:underline underline-offset-4">{offer.t}</h2><p className="text-sm text-ink/65 mt-3 line-clamp-3 break-words">{offer.d}</p><div className="flex flex-wrap gap-2 mt-4 text-xs font-semibold"><span className="border border-ink px-2 py-1 bg-lb text-k">{t(offer.f)}</span><span className="border border-ink px-2 py-1">{t(offer.l)}</span></div><div className="flex justify-between items-center gap-3 mt-auto pt-5"><span className="font-bold">{offer.m1 === offer.m2 ? offer.m1 : `${offer.m1}–${offer.m2}`} {t("мин")}</span><span className="text-sm font-bold">{t("Открыть услугу ↗")}</span></div></div>
        </Link>)}</div> : <div className="border-2 border-dashed border-ink bg-card p-9 sm:p-12 text-center"><span aria-hidden="true" className="text-4xl">✦</span><h2 className="font-head font-bold text-2xl mt-4">{t("Услуг пока нет")}</h2><p className="text-ink/65 mt-3">{t(own ? "Добавьте первую услугу — другие участники смогут обратиться к вам за помощью." : "Участник ещё не опубликовал свои услуги.")}</p>{own && <Link href="/services?create=1" className="btn bg-y inline-block mt-6">{t("Добавить услугу")}</Link>}</div>)}

        {tab === "reviews" && <>
          <div className="flex flex-wrap justify-between items-center gap-4 mb-5"><p className="text-sm text-ink/65 max-w-2xl">{t("Отзывы привязаны к завершённым обменам. Один участник может оставить один отзыв на обмен.")}</p>{eligible.length > 0 && <button type="button" onClick={openReview} className="btn bg-y">{t("Оставить отзыв")}</button>}</div>
          {reviews.length ? <div className="grid md:grid-cols-2 gap-5">{reviews.map((review) => <article key={review.id} className="border-2 border-ink bg-card p-5 sm:p-6"><div className="flex items-start justify-between gap-4"><div className="flex items-center gap-3 min-w-0"><Avatar person={review.author} /><div className="min-w-0"><MemberName person={review.author} className="font-bold break-words" /><time dateTime={review.date} className="block text-xs text-ink/60 mt-1">{formattedDate(review.date, locale)}</time></div></div><span className="font-bold shrink-0" aria-label={t("Оценка: {rating} из 5", { rating: review.rating })}>★ {review.rating}/5</span></div><p className="text-sm leading-relaxed whitespace-pre-wrap break-words mt-5">{review.text}</p><div className="mt-5 pt-4 border-t border-ink/25 text-xs"><p className="font-semibold">✓ {t("Подтверждённый обмен")}</p><p className="text-ink/65 mt-1 break-words">{review.requestTitle}</p></div></article>)}</div> : <div className="border-2 border-dashed border-ink bg-card p-10 text-center"><span className="text-4xl" aria-hidden="true">☆</span><h2 className="font-head font-bold text-2xl mt-4">{t("Отзывов пока нет")}</h2><p className="text-ink/65 mt-3">{t("Первые оценки появятся после завершённых обменов с другими участниками.")}</p></div>}
        </>}

        {tab === "history" && <>
          <p className="text-sm text-ink/65 mb-5">{t("Здесь видно, с кем и по какой услуге прошёл обмен. Личная переписка и незавершённые заявки остаются приватными.")}</p>
          {interactions.length ? <ol className="space-y-4">{interactions.map((interaction, index) => <li key={`${interaction.completedAt}:${interaction.partner.id || "archived"}:${index}`} className="border-2 border-ink bg-card p-5 sm:p-6"><div className="flex flex-col sm:flex-row gap-4 sm:items-start sm:justify-between"><div className="flex gap-4 min-w-0"><Avatar person={interaction.partner} /><div className="min-w-0"><p className="text-sm text-ink/65">{t(interaction.direction === "provided" ? "Помог участнику" : "Получил помощь от")}</p><MemberName person={interaction.partner} className="font-bold break-words" /><h2 className="font-head font-bold text-lg mt-3 break-words">{interaction.title}</h2><p className="text-sm text-ink/65 mt-2">{t(interaction.category)} · {interaction.minutes} {t("мин")}</p>{interaction.refundedMinutes > 0 && <p className="text-sm font-semibold mt-2">{t("Возвращено: {minutes} мин", { minutes: interaction.refundedMinutes })}</p>}</div></div><div className="sm:text-right shrink-0"><span className={`inline-block border-2 border-ink px-2 py-1 text-xs font-bold text-k ${interaction.status === "refunded" ? "bg-co" : "bg-lb"}`}>{t(interaction.status === "refunded" ? "Был возврат" : "Обмен завершён")}</span><time dateTime={interaction.completedAt} className="block text-xs text-ink/60 mt-2">{formattedDate(interaction.completedAt, locale)}</time></div></div></li>)}</ol> : <div className="border-2 border-dashed border-ink bg-card p-10 text-center"><span aria-hidden="true" className="text-4xl">↔</span><h2 className="font-head font-bold text-2xl mt-4">{t("История обменов пока пуста")}</h2><p className="text-ink/65 mt-3">{t("Завершённые занятия появятся здесь после подтверждения участниками.")}</p></div>}
          {shared.length > 0 && <aside className="border-2 border-ink bg-bg p-5 mt-6"><h2 className="font-head font-bold text-lg">{t(own ? "Ваши заявки и переписка" : "Ваши общие заявки")}</h2><ul className="mt-4 space-y-3">{shared.map((request) => <li key={request.id}><Link href={`/requests/${encodeURIComponent(request.id)}`} className="flex flex-wrap gap-2 justify-between items-center underline underline-offset-4 text-sm"><span className="font-semibold break-words">{request.title}</span><span>{t(REQUEST_STATUS_LABELS[request.status] || request.status)} ↗</span></Link></li>)}</ul></aside>}
        </>}
      </div>
    </div>

    <dialog ref={dialog} aria-labelledby="member-review-title" onClose={() => setShowReview(false)} onCancel={(event) => { if (reviewBusy) event.preventDefault(); }} onClick={(event) => { if (event.target === event.currentTarget && !reviewBusy) setShowReview(false); }} className="w-[calc(100%_-_2rem)] max-w-lg max-h-[90vh] overflow-y-auto border-2 border-ink bg-card text-ink p-0 backdrop:bg-black/50">
      <form onSubmit={submitReview} className="p-6 sm:p-8" aria-busy={reviewBusy}><div className="flex justify-between gap-4 items-start"><div><span className="lbl text-acc">{t("Подтверждённый обмен")}</span><h2 id="member-review-title" className="font-head font-extrabold text-3xl mt-2">{t("Отзыв об участнике")}</h2></div><button type="button" onClick={() => setShowReview(false)} disabled={reviewBusy} aria-label={t("Закрыть")} className="font-bold text-2xl px-2 disabled:opacity-50">×</button></div>
        <p className="text-sm text-ink/65 mt-4">{t("Расскажите, как прошёл обмен. Ваш отзыв поможет другим участникам.")}</p>
        <fieldset disabled={reviewBusy} className="grid gap-5 mt-6"><label className="grid gap-2 text-sm font-semibold">{t("Завершённый обмен")}<select className="fld" value={requestId} onChange={(event) => { setRequestId(event.target.value); setReviewError(""); }} required>{eligible.map((item) => <option key={item.requestId} value={item.requestId}>{item.title} · {formattedDate(item.completedAt, locale)}</option>)}</select></label>
          <fieldset><legend className="text-sm font-semibold">{t("Оценка участника")}</legend><div className="flex gap-2 mt-2">{[1, 2, 3, 4, 5].map((value) => <label key={value} className={`grid place-items-center border-2 border-ink w-12 h-12 cursor-pointer font-bold focus-within:outline focus-within:outline-2 focus-within:outline-acc ${rating === value ? "bg-y text-k" : "bg-card"}`}><input type="radio" name="member-rating" className="sr-only" value={value} checked={rating === value} onChange={() => { setRating(value); setReviewError(""); }} required aria-label={t("Оценка: {rating} из 5", { rating: value })} /><span aria-hidden="true">{value} ★</span></label>)}</div></fieldset>
          <label className="grid gap-2 text-sm font-semibold">{t("Ваш отзыв")}<textarea className="fld min-h-32 resize-y" value={text} onChange={(event) => { setText(event.target.value); setReviewError(""); }} minLength={10} maxLength={1000} required aria-describedby="member-review-limit" /><span id="member-review-limit" className="text-xs font-normal text-ink/60">{t("{count} / {max} символов", { count: text.length, max: 1000 })}</span></label>
          {reviewError && <p role="alert" className="border-2 border-ink bg-co text-k p-3 text-sm">{t(reviewError)}</p>}
          <button type="submit" disabled={reviewBusy || !eligible.length} className="btn bg-y disabled:opacity-50">{t(reviewBusy ? "Подождите…" : "Опубликовать отзыв")}</button>
        </fieldset>
      </form>
    </dialog>
  </section>;
}
