import { ApiError, getSupabaseAdmin } from "./supabase.mjs";
import { readActivity } from "../requests.mjs";
import { normalizeEmail } from "../wallet.mjs";

const validId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id);
const date = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const profileColumns = "id,email,name,profile,created_at";

function mappedIds(state, email) {
  return Object.entries(state.accountEmails || {}).filter(([, value]) => normalizeEmail(value) === email).map(([id]) => id);
}

// An address already recorded for a deleted UID must never link to a new
// account that happens to reuse it. Legacy states without a mapping can use
// their current directory until initializeState saves the immutable mapping.
export function profileIdForEmail(state, participants, value) {
  const email = normalizeEmail(value);
  if (!email) return null;
  const ids = mappedIds(state, email);
  if (ids.length) return ids.length === 1 && participants.some((person) => person.id === ids[0]) ? ids[0] : null;
  const matches = participants.filter((person) => normalizeEmail(person.email) === email);
  return matches.length === 1 && validId(matches[0].id) ? matches[0].id : null;
}

export function memberIdentityId(state, value) {
  const ids = mappedIds(state, normalizeEmail(value));
  return ids.length === 1 ? ids[0] : null;
}

export function memberReviewsFor(state) {
  const rows = state.memberReviews ?? [];
  if (!Array.isArray(rows) || rows.some((row) => !row || !validId(row.id) || !validId(row.requestId)
    || !validId(row.authorId) || !validId(row.targetId) || row.authorId === row.targetId
    || typeof row.authorName !== "string" || !row.authorName.trim()
    || !Number.isInteger(row.rating) || row.rating < 1 || row.rating > 5
    || typeof row.text !== "string" || row.text.trim().length < 10 || row.text.length > 1000 || !date(row.createdAt))
    || new Set(rows.map((row) => row.id)).size !== rows.length
    || new Set(rows.map((row) => `${row.authorId}:${row.requestId}`)).size !== rows.length) {
    throw new ApiError("Не удалось прочитать отзывы участников. Данные не изменены.", 503);
  }
  return rows;
}

function completedPayment(state, request) {
  const payment = state.ledger.transactions.find((transaction) => transaction.id === `request:${request.id}`
    && transaction.type === "service" && transaction.from === request.customer.email
    && transaction.to === request.provider.email && transaction.minutes === request.minutes && transaction.offerId === request.offerId);
  return payment && request.history.some((event) => event.status === "completed") ? payment : null;
}

function completedAt(request) {
  return request.history.find((event) => event.status === "completed")?.createdAt || request.updatedAt;
}

function refundedMinutes(state, payment) {
  return state.ledger.transactions.filter((transaction) => transaction.type === "refund" && transaction.reverses === payment.id
    && transaction.from === payment.to && transaction.to === payment.from)
    .reduce((sum, transaction) => sum + transaction.minutes, 0);
}

function verifiedMemberReviews(state) {
  const requests = new Map(readActivity(state.ledger).requests.map((request) => [request.id, request]));
  return memberReviewsFor(state).filter((review) => {
    const request = requests.get(review.requestId);
    if (!request || !completedPayment(state, request)) return false;
    const customerId = memberIdentityId(state, request.customer.email);
    const providerId = memberIdentityId(state, request.provider.email);
    return (review.authorId === customerId && review.targetId === providerId)
      || (review.authorId === providerId && review.targetId === customerId);
  });
}

export function memberRatingFor(state, targetId) {
  const reviews = verifiedMemberReviews(state).filter((review) => review.targetId === targetId);
  return { rating: reviews.length ? Math.round(reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length * 10) / 10 : null,
    reviewCount: reviews.length };
}

export function addMemberReview(state, actor, values, id, now = new Date().toISOString(), participants = []) {
  if (!actor?.id || !actor?.email || typeof actor.name !== "string" || !actor.name.trim()) throw new ApiError("Войдите, чтобы оставить отзыв.", 401);
  if (!validId(id) || !validId(values?.requestId)) throw new ApiError("Не удалось определить заявку для отзыва.");
  if (!date(now)) throw new ApiError("Проверьте дату отзыва.");
  const text = typeof values.text === "string" ? values.text.trim() : "";
  if (!Number.isInteger(values.rating) || values.rating < 1 || values.rating > 5 || text.length < 10 || text.length > 1000) {
    throw new ApiError("Укажите оценку от 1 до 5 и отзыв от 10 до 1000 символов.");
  }
  const directory = participants.length ? participants : [actor];
  const email = normalizeEmail(actor.email);
  if (profileIdForEmail(state, directory, email) !== actor.id) throw new ApiError("Аккаунт изменился. Обновите страницу.", 409);
  const reviews = memberReviewsFor(state);
  const existing = reviews.find((review) => review.id === id);
  if (existing) {
    if (existing.authorId === actor.id && existing.requestId === values.requestId
      && existing.rating === values.rating && existing.text === text) return state;
    throw new ApiError("Этот номер отзыва уже использован.", 409);
  }
  const request = readActivity(state.ledger).requests.find((item) => item.id === values.requestId);
  if (!request || ![request.customer.email, request.provider.email].includes(email)) {
    throw new ApiError("Отзыв доступен только участникам этого обмена.", 403);
  }
  if (!["completed", "refunded"].includes(request.status) || !completedPayment(state, request)) {
    throw new ApiError("Отзыв можно оставить только после завершённого обмена.");
  }
  const targetEmail = request.customer.email === email ? request.provider.email : request.customer.email;
  const targetId = participants.length ? profileIdForEmail(state, participants, targetEmail) : memberIdentityId(state, targetEmail);
  if (!targetId || targetId === actor.id) throw new ApiError("Профиль участника больше недоступен.", 404);
  if (reviews.some((review) => review.authorId === actor.id && review.requestId === request.id)) {
    throw new ApiError("Вы уже оставили отзыв об этом обмене.", 409);
  }
  return { ...state, memberReviews: [{ id, requestId: request.id, authorId: actor.id, targetId,
    authorName: actor.name, rating: values.rating, text, createdAt: now }, ...reviews] };
}

function avatar(value) {
  if (typeof value !== "string" || value.length > 1500000) return "";
  return /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/=\r\n]+$/i.test(value) ? value : "";
}

function personCard(person) {
  return person ? { id: person.id, name: person.name, avatar: avatar(person.profile?.avatar) }
    : { id: null, name: "Удалённый участник", avatar: "" };
}

function publicOffer(offer, owner) {
  return { id: offer.id, ownerId: owner.id, n: owner.name, i: owner.name.slice(0, 2).toUpperCase(),
    t: offer.t, d: offer.d, cat: offer.cat, f: offer.f, l: offer.l, city: offer.city, lg: offer.lg,
    m1: offer.m1, m2: offer.m2, min: offer.min, v: offer.v, createdAt: offer.createdAt, updatedAt: offer.updatedAt };
}

export function buildPublicProfile(state, profile, directory, viewer = null) {
  if (!profile?.id) throw new ApiError("Участник не найден.", 404);
  const people = new Map(directory.map((person) => [person.id, person]));
  people.set(profile.id, profile);
  const participants = [...people.values()];
  const currentIdentity = profileIdForEmail(state, participants, profile.email);
  const email = state.accountEmails?.[profile.id] || (currentIdentity === profile.id ? normalizeEmail(profile.email) : null);
  const activity = readActivity(state.ledger);
  const requests = email ? activity.requests.filter((request) => [request.customer.email, request.provider.email].includes(email)) : [];
  const completed = requests.map((request) => ({ request, payment: completedPayment(state, request) })).filter((entry) => entry.payment);
  const isOwn = viewer?.id === profile.id;
  const viewerEmail = viewer ? state.accountEmails?.[viewer.id] ||
    (profileIdForEmail(state, participants, viewer.email) === viewer.id ? normalizeEmail(viewer.email) : null) : null;
  const allReviews = memberReviewsFor(state);
  const reviews = verifiedMemberReviews(state).filter((review) => review.targetId === profile.id)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map((review) => ({
    id: review.id, rating: review.rating, text: review.text, date: review.createdAt,
    author: personCard(people.get(review.authorId)),
    requestTitle: activity.requests.find((request) => request.id === review.requestId)?.title || "Обмен навыками",
  }));
  const interactions = completed.sort((a, b) => Date.parse(completedAt(b.request)) - Date.parse(completedAt(a.request))).map(({ request, payment }) => {
    const direction = request.provider.email === email ? "provided" : "received";
    const partnerEmail = direction === "provided" ? request.customer.email : request.provider.email;
    const partnerId = profileIdForEmail(state, participants, partnerEmail);
    const returnedMinutes = refundedMinutes(state, payment);
    return { partner: personCard(people.get(partnerId)), direction, title: request.title, category: request.category,
      minutes: request.minutes, completedAt: completedAt(request), refundedMinutes: returnedMinutes,
      status: returnedMinutes >= payment.minutes ? "refunded" : "completed" };
  });
  const successful = interactions.filter((interaction) => interaction.status === "completed");
  const shared = viewerEmail ? requests.filter((request) => [request.customer.email, request.provider.email].includes(viewerEmail)) : [];
  const profileFields = profile.profile || {};
  return {
    profile: { id: profile.id, name: profile.name, avatar: avatar(profileFields.avatar), city: profileFields.city || "",
      about: profileFields.about || "", skills: Array.isArray(profileFields.skills) ? profileFields.skills.filter((skill) => typeof skill === "string") : [],
      joinedAt: profile.created_at || null },
    stats: { ...memberRatingFor(state, profile.id), completedExchanges: successful.length,
      partnersCount: new Set(completed.map(({ request }) => request.customer.email === email ? request.provider.email : request.customer.email)).size,
      providedCount: successful.filter((interaction) => interaction.direction === "provided").length,
      receivedCount: successful.filter((interaction) => interaction.direction === "received").length,
      refundedExchanges: interactions.filter((interaction) => interaction.refundedMinutes > 0).length },
    offers: email ? state.catalog.offers.filter((offer) => offer.email === email).map((offer) => publicOffer(offer, profile)) : [],
    reviews, interactions,
    viewer: { isOwn, eligibleReviews: !isOwn && viewer?.id ? shared.filter((request) => ["completed", "refunded"].includes(request.status)
      && completedPayment(state, request) && !allReviews.some((review) => review.requestId === request.id && review.authorId === viewer.id))
      .map((request) => ({ requestId: request.id, title: request.title, completedAt: completedAt(request) })) : [],
      sharedRequests: shared.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .map((request) => ({ id: request.id, title: request.title, status: request.status })) },
  };
}

async function loadDirectory(client, ids, legacyEmails) {
  const people = [];
  const unique = [...new Set(ids.filter(Boolean))];
  for (let index = 0; index < unique.length; index += 100) {
    const { data, error } = await client.from("profiles").select(profileColumns).in("id", unique.slice(index, index + 100));
    if (error || !data) throw new ApiError("Не удалось загрузить участников. Попробуйте ещё раз.", 503);
    people.push(...data);
  }
  const emails = [...new Set(legacyEmails)];
  for (let index = 0; index < emails.length; index += 100) {
    const { data, error } = await client.from("profiles").select(profileColumns).in("email", emails.slice(index, index + 100));
    if (error || !data) throw new ApiError("Не удалось загрузить участников. Попробуйте ещё раз.", 503);
    people.push(...data);
  }
  return people;
}

export async function readPublicProfile(id, viewer = null, client = getSupabaseAdmin()) {
  const targetId = id === "me" ? viewer?.id : id;
  if (!targetId) throw new ApiError("Войдите, чтобы открыть свой профиль.", 401);
  if (!validId(targetId)) throw new ApiError("Участник не найден.", 404);
  const [target, snapshot] = await Promise.all([
    client.from("profiles").select(profileColumns).eq("id", targetId).maybeSingle(),
    client.from("application_state").select("state").eq("id", 1).single(),
  ]);
  if (target.error?.code === "22P02" || !target.error && !target.data) throw new ApiError("Участник не найден.", 404);
  if (target.error || snapshot.error || !snapshot.data?.state?.ledger || !snapshot.data.state.catalog) {
    throw new ApiError("Не удалось загрузить профиль. Попробуйте ещё раз.", 503);
  }
  const state = snapshot.data.state;
  const email = state.accountEmails?.[targetId] || target.data.email;
  const requests = readActivity(state.ledger).requests.filter((request) => [request.customer.email, request.provider.email].includes(email));
  const ids = [targetId, viewer?.id, ...memberReviewsFor(state).filter((review) => review.targetId === targetId).map((review) => review.authorId),
    ...requests.flatMap((request) => [memberIdentityId(state, request.customer.email), memberIdentityId(state, request.provider.email)])];
  const legacyEmails = requests.flatMap((request) => [request.customer.email, request.provider.email])
    .filter((value) => mappedIds(state, normalizeEmail(value)).length === 0);
  const directory = await loadDirectory(client, ids, legacyEmails);
  return buildPublicProfile(state, target.data, directory, viewer);
}
