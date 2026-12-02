begin;

-- Personal ratings are separate from reviews of the website itself.
lock table public.application_state in share row exclusive mode;

create table if not exists public.member_reviews (
  id text primary key check (char_length(id) between 1 and 100),
  request_id text not null check (char_length(request_id) between 1 and 100),
  author_id text not null check (char_length(author_id) between 1 and 100),
  target_id text not null check (char_length(target_id) between 1 and 100),
  author_name text not null,
  rating integer not null check (rating between 1 and 5),
  text text not null check (char_length(btrim(text)) between 10 and 1000),
  created_at timestamptz not null,
  unique (request_id, author_id),
  check (author_id <> target_id)
);

comment on table public.member_reviews is
  'Отзывы об участниках после подтверждённого оплаченного обмена. Автоматическая копия application_state.memberReviews; один отзыв автора на заявку. Рейтинг не связан с отзывами о сайте в public.reviews.';
comment on column public.member_reviews.author_id is 'Неизменяемый Auth UID автора. История сохраняется после удаления профиля.';
comment on column public.member_reviews.target_id is 'Неизменяемый Auth UID участника, о котором оставлен отзыв; сервер определяет его из заявки.';
comment on column public.member_reviews.request_id is 'Подтверждённый обмен, который сервер проверил перед публикацией отзыва.';

create index if not exists member_reviews_target_created on public.member_reviews (target_id, created_at desc);
create index if not exists member_reviews_author_created on public.member_reviews (author_id, created_at desc);
alter table public.member_reviews enable row level security;
revoke all on public.member_reviews from public, anon, authenticated, service_role;
grant select on public.member_reviews to service_role;

create or replace function public.skillbarter_refresh_member_reviews(p_state jsonb, p_previous_state jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  entries jsonb := coalesce(nullif(p_state -> 'memberReviews', 'null'::jsonb), '[]'::jsonb);
begin
  if p_previous_state is not null and (p_state -> 'memberReviews') is not distinct from (p_previous_state -> 'memberReviews') then return; end if;
  insert into public.member_reviews (id, request_id, author_id, target_id, author_name, rating, text, created_at)
  select entry.id, entry."requestId", entry."authorId", entry."targetId", entry."authorName", entry.rating, entry.text, entry."createdAt"
  from pg_catalog.jsonb_to_recordset(entries) as entry(id text, "requestId" text, "authorId" text, "targetId" text,
    "authorName" text, rating integer, text text, "createdAt" timestamptz)
  on conflict (id) do update set
    request_id = excluded.request_id, author_id = excluded.author_id, target_id = excluded.target_id,
    author_name = excluded.author_name, rating = excluded.rating, text = excluded.text, created_at = excluded.created_at;
  delete from public.member_reviews as saved where not exists (
    select 1 from pg_catalog.jsonb_array_elements(entries) as entry(value) where entry.value ->> 'id' = saved.id
  );
end;
$$;

revoke all on function public.skillbarter_refresh_member_reviews(jsonb, jsonb) from public, anon, authenticated, service_role;

create or replace function public.skillbarter_sync_member_reviews_from_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    perform public.skillbarter_refresh_member_reviews(new.state, old.state);
  else
    perform public.skillbarter_refresh_member_reviews(new.state, null);
  end if;
  return new;
end;
$$;

revoke all on function public.skillbarter_sync_member_reviews_from_state() from public, anon, authenticated, service_role;
drop trigger if exists skillbarter_member_reviews_from_state on public.application_state;
create trigger skillbarter_member_reviews_from_state after insert or update of state on public.application_state
for each row execute function public.skillbarter_sync_member_reviews_from_state();

-- Backfill before enabling future-operation auditing.
select public.skillbarter_refresh_member_reviews(source.state, null)
from public.application_state as source where source.id = 1;

drop trigger if exists skillbarter_operation_audit on public.member_reviews;
create trigger skillbarter_operation_audit after insert or update or delete on public.member_reviews
for each row execute function public.skillbarter_record_operation('id');

create or replace view reports."Отзывы участников" with (security_invoker = true) as
select id as "ID отзыва", request_id as "ID заявки", author_id as "ID автора", target_id as "ID участника",
  author_name as "Автор", rating as "Оценка", text as "Текст", created_at as "Дата"
from public.member_reviews;
comment on view reports."Отзывы участников" is 'Подтверждённые отзывы об участниках. Русское представление public.member_reviews, только для просмотра.';
revoke all on reports."Отзывы участников" from public, anon, authenticated, service_role;
grant select on reports."Отзывы участников" to service_role;

notify pgrst, 'reload schema';
commit;
