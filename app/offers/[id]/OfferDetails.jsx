"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthContext";
import { useOffers } from "@/components/OffersContext";
import Art from "@/components/Art";
import FavoriteButton from "@/components/FavoriteButton";
import RequestComposer from "@/components/RequestComposer";
import LoadingState from "@/components/LoadingState";
import { useLanguage } from "@/components/LanguageContext";
import { catalogReturnHref } from "@/lib/search-filters.mjs";
import MemberLink from "@/components/MemberLink";

export default function OfferDetails({ id }) {
  const { t, locale } = useLanguage();
  const { user, ready: authReady } = useAuth();
  const { all, ready, error, refresh, openModal } = useOffers();
  const searchParams = useSearchParams();
  const returnTo = catalogReturnHref(searchParams.get("returnTo"));
  const offer = all.find((item) => item.id === id);
  if (!ready || !authReady) return <div className="max-w-6xl mx-auto px-4 py-14"><LoadingState variant="detail" label="Загружаем услугу…" /></div>;
  if (error) return <div className="max-w-6xl mx-auto px-4 py-14"><p role="alert">{t(error)}</p><button onClick={refresh} className="btn bg-y mt-4">{t("Повторить загрузку")}</button></div>;
  if (!offer) return <section className="max-w-3xl mx-auto px-4 py-20">
    <h1 className="font-head font-extrabold text-4xl">{t("Услуга не найдена")}</h1>
    <p className="mt-4 text-ink/65">{t("Проверьте ссылку или выберите другую услугу в каталоге.")}</p>
    <Link href={returnTo || "/find"} className="btn bg-y inline-block mt-6">{t("Перейти в каталог ↗")}</Link>
  </section>;
  const own = Boolean(user && ((offer.ownerId && user.id === offer.ownerId) || (offer.email && user.email === offer.email)));
  const rating = Number.isFinite(offer.ownerRating) && offer.ownerReviewCount > 0
    ? new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(offer.ownerRating) : null;

  return <div className="max-w-6xl mx-auto px-4 py-8 md:py-12">
    <Link href={returnTo || (own ? "/services" : "/find")} className="text-sm font-semibold underline underline-offset-4">← {t(returnTo ? "Вернуться к результатам" : own ? "Мои услуги" : "Все услуги")}</Link>
    <div className="flex flex-wrap items-start justify-between gap-5 mt-7">
      <div className="min-w-0 flex-1 basis-64">
        <span className="lbl bg-y text-k border-2 border-ink px-2 py-1 inline-block">{t(offer.cat)}</span>
        <h1 className="font-head font-extrabold text-4xl md:text-6xl tracking-tight mt-4 break-words">{offer.t}</h1>
      </div>
      <FavoriteButton offer={offer} />
    </div>
    <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] gap-7 lg:gap-9 mt-8 items-start">
      <div className="min-w-0 grid gap-7">
        <section className="bg-card border-2 border-ink sh overflow-hidden">
          <Art cat={offer.cat} className="h-48 sm:h-64" />
          <div className="p-5 sm:p-7">
            <h2 className="font-head font-extrabold text-3xl">{t("Об услуге")}</h2>
            <p className="mt-4 whitespace-pre-wrap break-words leading-relaxed text-ink/75">{offer.d}</p>
            <dl className="grid sm:grid-cols-2 gap-5 mt-7 border-t-2 border-ink pt-6">
              {[["Формат", t(offer.f)], ["Длительность", `${offer.min} ${t("мин")}`], ["Уровень подготовки", t(offer.l)], ["Язык общения", t(offer.lg)], ["Место встречи", offer.f === "Онлайн" ? t("Онлайн, по договорённости") : offer.city], ["Стоимость", t("1 минута за 1 минуту помощи")]].map(([label, value]) =>
                <div key={label}><dt className="lbl text-ink/60">{t(label)}</dt><dd className="font-semibold mt-2 break-words">{value}</dd></div>)}
            </dl>
          </div>
        </section>
        <section className="bg-lb text-k border-2 border-ink p-5 sm:p-7">
          <span className="lbl">{t("Кто поможет")}</span>
          <div className="flex gap-4 items-center mt-4"><span className="shrink-0 w-14 h-14 bg-pu border-2 border-ink grid place-items-center font-head font-extrabold text-xl">{offer.i}</span>
            <div className="min-w-0"><h2 className="font-head font-extrabold text-2xl break-words"><MemberLink id={offer.ownerId}>{offer.n}</MemberLink></h2><p className="text-sm mt-1 break-all">{offer.email}</p><p className="text-sm mt-2" aria-label={rating ? t("Оценка: {rating} из 5", { rating }) : undefined}>★ {rating || t("Новый")}{rating && <span className="ml-2 text-ink/65">{t("Всего отзывов:")} {offer.ownerReviewCount}</span>}</p></div>
          </div>
          <p className="text-sm mt-4">{offer.f === "Онлайн" ? t("Помощь онлайн — можно присоединиться из любого города.") : t("Очная встреча: {city}.", { city: offer.city })}</p>
        </section>
        <section className="border-2 border-ink bg-card p-5 sm:p-7">
          <h2 className="font-head font-extrabold text-2xl">{t("Как договориться о занятии")}</h2>
          <ol className="list-decimal pl-5 mt-4 space-y-3 text-sm text-ink/75">
            <li>{t("Выберите длительность и желаемое время, затем отправьте заявку автору.")}</li>
            <li>{t("Обсудите детали в чате заявки и дождитесь подтверждения автора.")}</li>
            <li>{t("После занятия подтвердите его выполнение. Минуты перейдут автору, а запись появится в кошельке.")}</li>
          </ol>
        </section>
      </div>
      <aside className="min-w-0 lg:sticky lg:top-32">
        {own ? <section className="bg-y text-k border-2 border-ink p-6 sh">
          <span className="lbl">{t("Ваше предложение")}</span><h2 className="font-head font-extrabold text-3xl mt-3">{t("Это ваша услуга")}</h2>
          <p className="text-sm mt-4">{t("Вы можете изменить описание, формат, город и длительность. Обновления появятся в каталоге и в избранном участников.")}</p>
          <button type="button" onClick={() => openModal(offer)} className="btn bg-b !text-white w-full mt-6">{t("Редактировать услугу")}</button>
          <Link href="/availability" className="btn bg-card !text-ink block text-center mt-3">{t("Настроить свободное время")}</Link>
          <Link href="/services" className="block mt-5 text-sm underline underline-offset-4">{t("Все мои услуги ↗")}</Link>
        </section> : <RequestComposer key={`${offer.id}:${offer.updatedAt || ""}:${user?.email || "guest"}`} offer={offer} returnTo={returnTo} />}
      </aside>
    </div>
  </div>;
}
