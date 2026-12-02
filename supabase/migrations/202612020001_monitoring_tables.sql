begin;

-- Reconcile the reporting tables against one consistent application snapshot.
lock table public.application_state in share row exclusive mode;

create table if not exists public.favorites (
  user_email text not null,
  offer_id text not null,
  first_observed_at timestamptz not null default now(),
  primary key (user_email, offer_id)
);

create table if not exists public.wallet_accounts (
  email text primary key,
  name text not null,
  user_id text,
  created_at timestamptz
);

create table if not exists public.wallet_reservations (
  request_id text primary key,
  customer_email text not null,
  provider_email text not null,
  minutes bigint not null check (minutes > 0),
  status text not null check (status in ('accepted', 'in_progress', 'awaiting_confirmation')),
  reserved_at timestamptz,
  updated_at timestamptz not null
);

create table if not exists public.request_status_history (
  request_id text not null,
  event_index bigint not null check (event_index > 0),
  status text not null check (status in ('pending', 'accepted', 'in_progress', 'awaiting_confirmation', 'completed', 'declined', 'cancelled', 'refunded')),
  previous_status text,
  actor_email text not null,
  reason text,
  created_at timestamptz not null,
  primary key (request_id, event_index)
);

create table if not exists public.request_messages (
  id text primary key,
  request_id text not null,
  author_email text not null,
  author_name text not null,
  text text not null,
  read_by text[] not null,
  created_at timestamptz not null
);

create table if not exists public.notifications (
  id text primary key,
  recipient_email text not null,
  request_id text not null,
  case_id text,
  type text not null check (type in ('request', 'status', 'message', 'support')),
  text text not null,
  metadata jsonb not null check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null,
  read_at timestamptz
);

create table if not exists public.availability_calendars (
  owner_email text primary key,
  time_zone text not null
);

create table if not exists public.availability_windows (
  owner_email text not null,
  id text not null,
  start_at timestamptz not null,
  end_at timestamptz not null check (end_at > start_at),
  primary key (owner_email, id)
);

create table if not exists public.support_messages (
  id text primary key,
  case_id text not null,
  author_email text not null,
  author_name text not null,
  text text not null,
  read_by text[] not null,
  created_at timestamptz not null
);

create table if not exists public.admin_actions (
  id text primary key,
  actor_email text not null,
  action text not null,
  reason text not null,
  request_id text,
  case_id text,
  from_email text,
  to_email text,
  minutes bigint check (minutes >= 0),
  status text,
  details jsonb not null check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null
);

create index if not exists favorites_offer on public.favorites (offer_id);
create index if not exists wallet_accounts_user on public.wallet_accounts (user_id) where user_id is not null;
create index if not exists wallet_reservations_customer on public.wallet_reservations (customer_email, status);
create index if not exists wallet_reservations_provider on public.wallet_reservations (provider_email, status);
create index if not exists request_status_history_actor_created on public.request_status_history (actor_email, created_at desc);
create index if not exists request_messages_request_created on public.request_messages (request_id, created_at);
create index if not exists notifications_recipient_read_created on public.notifications (recipient_email, read_at, created_at desc);
create index if not exists notifications_request on public.notifications (request_id);
create index if not exists availability_windows_owner_start on public.availability_windows (owner_email, start_at);
create index if not exists support_messages_case_created on public.support_messages (case_id, created_at);
create index if not exists admin_actions_actor_created on public.admin_actions (actor_email, created_at desc);
create index if not exists admin_actions_request on public.admin_actions (request_id) where request_id is not null;
create index if not exists admin_actions_case on public.admin_actions (case_id) where case_id is not null;

comment on table public.favorites is
  'Текущее избранное участников: одна строка на участника и услугу. Автоматическая копия application_state для просмотра; меняйте избранное через сайт.';
comment on column public.favorites.first_observed_at is
  'Когда эта связь впервые попала в отчётную таблицу. При первоначальном переносе это время миграции, а не неизвестное время добавления в избранное. После удаления и повторного добавления отсчёт начинается заново.';
comment on table public.wallet_accounts is
  'Счета участников из истории кошелька. Автоматическая копия application_state; строки не зависят от существования профиля в Auth.';
comment on column public.wallet_accounts.user_id is
  'Первоначальный Supabase Auth UID из accountEmails, если связь известна. Сохраняется после удаления профиля.';
comment on column public.wallet_accounts.created_at is
  'Исходное время создания счёта, если сохранено; иначе время его стартового бонуса welcome:<email>. NULL означает, что достоверного времени в источнике нет.';
comment on table public.wallet_reservations is
  'Текущий резерв минут по заявкам accepted, in_progress и awaiting_confirmation. Автоматическая копия application_state; после оплаты или отмены резерв исчезает, история статусов остаётся отдельно.';
comment on column public.wallet_reservations.reserved_at is
  'Начало текущего непрерывного резерва: первое событие accepted, in_progress или awaiting_confirmation после последнего нерезервирующего статуса. NULL, если достоверного события нет.';
comment on table public.request_status_history is
  'Полная сохранённая последовательность статусов заявок, включая автора и причину. Автоматическая копия request.history; повторные переходы различаются порядковым номером.';
comment on column public.request_status_history.event_index is 'Номер события в исходном массиве history, начиная с 1.';
comment on column public.request_status_history.previous_status is 'Предыдущий статус в сохранённой истории; NULL для первого события.';
comment on table public.request_messages is
  'Переписка по заявкам и участники, прочитавшие сообщение. Автоматическая копия application_state; отправляйте сообщения через сайт.';
comment on column public.request_messages.read_by is 'Адреса участников, прочитавших сообщение. Время прочтения в исходных данных не хранится.';
comment on table public.notifications is
  'Уведомления участникам о заявках, статусах, сообщениях и поддержке. Автоматическая копия application_state.';
comment on column public.notifications.metadata is 'Исходные значения values для подстановки в текст уведомления.';
comment on column public.notifications.read_at is 'Исходное время прочтения уведомления; NULL означает, что уведомление не прочитано.';
comment on table public.availability_calendars is
  'Календари участников и их часовые пояса, включая календари без свободных окон. Автоматическая копия application_state.';
comment on table public.availability_windows is
  'Текущие окна свободного времени. Автоматическая копия application_state; удалённые или очищенные приложением окна не входят в текущий список.';
comment on column public.availability_windows.id is 'Идентификатор окна, уникальный в пределах календаря владельца.';
comment on table public.support_messages is
  'Переписка по обращениям поддержки, включая решения администратора. Автоматическая копия application_state.';
comment on column public.support_messages.read_by is 'Адреса участников, прочитавших сообщение. Время прочтения в исходных данных не хранится.';
comment on table public.admin_actions is
  'Сохранённый журнал действий администратора: решения по жалобам, возвраты, переводы и изменения статусов. Автоматическая копия ledger.support.audit.';
comment on column public.admin_actions.details is 'Дополнительные исходные поля действия администратора, включая связанные идентификаторы и параметры.';

alter table public.favorites enable row level security;
alter table public.wallet_accounts enable row level security;
alter table public.wallet_reservations enable row level security;
alter table public.request_status_history enable row level security;
alter table public.request_messages enable row level security;
alter table public.notifications enable row level security;
alter table public.availability_calendars enable row level security;
alter table public.availability_windows enable row level security;
alter table public.support_messages enable row level security;
alter table public.admin_actions enable row level security;

-- Private reporting data is never exposed directly to browser roles.
revoke all on public.favorites, public.wallet_accounts, public.wallet_reservations,
  public.request_status_history, public.request_messages, public.notifications,
  public.availability_calendars, public.availability_windows, public.support_messages,
  public.admin_actions from public, anon, authenticated, service_role;
grant select on public.favorites, public.wallet_accounts, public.wallet_reservations,
  public.request_status_history, public.request_messages, public.notifications,
  public.availability_calendars, public.availability_windows, public.support_messages,
  public.admin_actions to service_role;

create or replace function public.skillbarter_refresh_monitoring_tables(p_state jsonb, p_previous_state jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  favorites_changed boolean := p_previous_state is null or
    (p_state #> '{catalog,favorites}') is distinct from (p_previous_state #> '{catalog,favorites}');
  accounts_changed boolean := p_previous_state is null or
    (p_state #> '{ledger,accounts}') is distinct from (p_previous_state #> '{ledger,accounts}') or
    (p_state -> 'accountEmails') is distinct from (p_previous_state -> 'accountEmails') or
    (p_state #> '{ledger,transactions}') is distinct from (p_previous_state #> '{ledger,transactions}');
  requests_changed boolean := p_previous_state is null or
    (p_state #> '{ledger,activity,requests}') is distinct from (p_previous_state #> '{ledger,activity,requests}');
  messages_changed boolean := p_previous_state is null or
    (p_state #> '{ledger,activity,messages}') is distinct from (p_previous_state #> '{ledger,activity,messages}');
  notifications_changed boolean := p_previous_state is null or
    (p_state #> '{ledger,activity,notifications}') is distinct from (p_previous_state #> '{ledger,activity,notifications}');
  availability_changed boolean := p_previous_state is null or
    (p_state #> '{ledger,availability,calendars}') is distinct from (p_previous_state #> '{ledger,availability,calendars}');
  support_messages_changed boolean := p_previous_state is null or
    (p_state #> '{ledger,support,messages}') is distinct from (p_previous_state #> '{ledger,support,messages}');
  admin_actions_changed boolean := p_previous_state is null or
    (p_state #> '{ledger,support,audit}') is distinct from (p_previous_state #> '{ledger,support,audit}');
begin
  if favorites_changed then
    insert into public.favorites (user_email, offer_id)
    select distinct favorite.key, offer.value
    from pg_catalog.jsonb_each(coalesce(p_state #> '{catalog,favorites}', '{}'::jsonb)) as favorite(key, value)
    cross join lateral pg_catalog.jsonb_array_elements_text(favorite.value) as offer(value)
    where true
    on conflict (user_email, offer_id) do nothing;

    delete from public.favorites as saved where not exists (
      select 1
      from pg_catalog.jsonb_each(coalesce(p_state #> '{catalog,favorites}', '{}'::jsonb)) as favorite(key, value)
      cross join lateral pg_catalog.jsonb_array_elements_text(favorite.value) as offer(value)
      where favorite.key = saved.user_email and offer.value = saved.offer_id
    );
  end if;

  if accounts_changed then
    insert into public.wallet_accounts (email, name, user_id, created_at)
    select account.email, account.name, identity.user_id, coalesce(account."createdAt", bonus.created_at)
    from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,accounts}', '[]'::jsonb))
      as account(email text, name text, "createdAt" timestamptz)
    left join lateral (
      select entry.key as user_id
      from pg_catalog.jsonb_each_text(coalesce(p_state -> 'accountEmails', '{}'::jsonb)) as entry(key, value)
      where entry.value = account.email
      order by entry.key limit 1
    ) as identity on true
    left join lateral (
      select min(tx."createdAt") as created_at
      from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,transactions}', '[]'::jsonb))
        as tx(id text, type text, "to" text, "createdAt" timestamptz)
      where tx.id = 'welcome:' || account.email and tx.type = 'bonus' and tx."to" = account.email
    ) as bonus on true
    on conflict (email) do update set
      name = excluded.name, user_id = excluded.user_id, created_at = excluded.created_at;

    delete from public.wallet_accounts as saved where not exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(p_state #> '{ledger,accounts}', '[]'::jsonb)) as entry(value)
      where entry.value ->> 'email' = saved.email
    );
  end if;

  if requests_changed then
    insert into public.wallet_reservations
      (request_id, customer_email, provider_email, minutes, status, reserved_at, updated_at)
    select request.id, request.customer ->> 'email', request.provider ->> 'email', request.minutes, request.status,
      (select (event.value ->> 'createdAt')::timestamptz
       from pg_catalog.jsonb_array_elements(coalesce(request.history, '[]'::jsonb)) with ordinality as event(value, event_index)
       where event.value ->> 'status' in ('accepted', 'in_progress', 'awaiting_confirmation')
         and event.event_index > coalesce((
           select max(prior.event_index)
           from pg_catalog.jsonb_array_elements(coalesce(request.history, '[]'::jsonb)) with ordinality as prior(value, event_index)
           where prior.value ->> 'status' not in ('accepted', 'in_progress', 'awaiting_confirmation')
         ), 0)
       order by event.event_index limit 1), request."updatedAt"
    from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,activity,requests}', '[]'::jsonb))
      as request(id text, customer jsonb, provider jsonb, minutes bigint, status text, history jsonb, "updatedAt" timestamptz)
    where request.status in ('accepted', 'in_progress', 'awaiting_confirmation')
    on conflict (request_id) do update set
      customer_email = excluded.customer_email, provider_email = excluded.provider_email,
      minutes = excluded.minutes, status = excluded.status, reserved_at = excluded.reserved_at,
      updated_at = excluded.updated_at;

    delete from public.wallet_reservations as saved where not exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(p_state #> '{ledger,activity,requests}', '[]'::jsonb)) as entry(value)
      where entry.value ->> 'id' = saved.request_id
        and entry.value ->> 'status' in ('accepted', 'in_progress', 'awaiting_confirmation')
    );

    insert into public.request_status_history
      (request_id, event_index, status, previous_status, actor_email, reason, created_at)
    select request.id, event.event_index, event.value ->> 'status',
      lag(event.value ->> 'status') over (partition by request.id order by event.event_index),
      event.value ->> 'by', event.value ->> 'reason', (event.value ->> 'createdAt')::timestamptz
    from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,activity,requests}', '[]'::jsonb)) as request(id text, history jsonb)
    cross join lateral pg_catalog.jsonb_array_elements(coalesce(request.history, '[]'::jsonb)) with ordinality as event(value, event_index)
    where true
    on conflict (request_id, event_index) do update set
      status = excluded.status, previous_status = excluded.previous_status, actor_email = excluded.actor_email,
      reason = excluded.reason, created_at = excluded.created_at;

    delete from public.request_status_history as saved where not exists (
      select 1
      from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,activity,requests}', '[]'::jsonb)) as request(id text, history jsonb)
      cross join lateral pg_catalog.jsonb_array_elements(coalesce(request.history, '[]'::jsonb)) with ordinality as event(value, event_index)
      where request.id = saved.request_id and event.event_index = saved.event_index
    );
  end if;

  if messages_changed then
    insert into public.request_messages (id, request_id, author_email, author_name, text, read_by, created_at)
    select entry.id, entry."requestId", entry."authorEmail", entry."authorName", entry.text,
      array(select pg_catalog.jsonb_array_elements_text(coalesce(entry."readBy", '[]'::jsonb))), entry."createdAt"
    from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,activity,messages}', '[]'::jsonb))
      as entry(id text, "requestId" text, "authorEmail" text, "authorName" text, text text, "readBy" jsonb, "createdAt" timestamptz)
    on conflict (id) do update set
      request_id = excluded.request_id, author_email = excluded.author_email,
      author_name = excluded.author_name, text = excluded.text, read_by = excluded.read_by, created_at = excluded.created_at;

    delete from public.request_messages as saved where not exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(p_state #> '{ledger,activity,messages}', '[]'::jsonb)) as entry(value)
      where entry.value ->> 'id' = saved.id
    );
  end if;

  if notifications_changed then
    insert into public.notifications (id, recipient_email, request_id, case_id, type, text, metadata, created_at, read_at)
    select entry.id, entry.recipient, entry."requestId", entry."caseId", entry.type, entry.text,
      coalesce(entry."values", '{}'::jsonb), entry."createdAt", entry."readAt"
    from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,activity,notifications}', '[]'::jsonb))
      as entry(id text, recipient text, "requestId" text, "caseId" text, type text, text text, "values" jsonb,
        "createdAt" timestamptz, "readAt" timestamptz)
    on conflict (id) do update set
      recipient_email = excluded.recipient_email, request_id = excluded.request_id, case_id = excluded.case_id,
      type = excluded.type, text = excluded.text, metadata = excluded.metadata,
      created_at = excluded.created_at, read_at = excluded.read_at;

    delete from public.notifications as saved where not exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(p_state #> '{ledger,activity,notifications}', '[]'::jsonb)) as entry(value)
      where entry.value ->> 'id' = saved.id
    );
  end if;

  if availability_changed then
    insert into public.availability_calendars (owner_email, time_zone)
    select calendar.email, calendar."timeZone"
    from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,availability,calendars}', '[]'::jsonb))
      as calendar(email text, "timeZone" text)
    on conflict (owner_email) do update set time_zone = excluded.time_zone;

    delete from public.availability_calendars as saved where not exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(p_state #> '{ledger,availability,calendars}', '[]'::jsonb)) as calendar(value)
      where calendar.value ->> 'email' = saved.owner_email
    );

    insert into public.availability_windows (owner_email, id, start_at, end_at)
    select calendar.email, slot.id, slot."startAt", slot."endAt"
    from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,availability,calendars}', '[]'::jsonb)) as calendar(email text, windows jsonb)
    cross join lateral pg_catalog.jsonb_to_recordset(coalesce(calendar.windows, '[]'::jsonb))
      as slot(id text, "startAt" timestamptz, "endAt" timestamptz)
    where true
    on conflict (owner_email, id) do update set start_at = excluded.start_at, end_at = excluded.end_at;

    delete from public.availability_windows as saved where not exists (
      select 1
      from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,availability,calendars}', '[]'::jsonb)) as calendar(email text, windows jsonb)
      cross join lateral pg_catalog.jsonb_array_elements(coalesce(calendar.windows, '[]'::jsonb)) as slot(value)
      where calendar.email = saved.owner_email and slot.value ->> 'id' = saved.id
    );
  end if;

  if support_messages_changed then
    insert into public.support_messages (id, case_id, author_email, author_name, text, read_by, created_at)
    select entry.id, entry."caseId", entry."authorEmail", entry."authorName", entry.text,
      array(select pg_catalog.jsonb_array_elements_text(coalesce(entry."readBy", '[]'::jsonb))), entry."createdAt"
    from pg_catalog.jsonb_to_recordset(coalesce(p_state #> '{ledger,support,messages}', '[]'::jsonb))
      as entry(id text, "caseId" text, "authorEmail" text, "authorName" text, text text, "readBy" jsonb, "createdAt" timestamptz)
    on conflict (id) do update set
      case_id = excluded.case_id, author_email = excluded.author_email,
      author_name = excluded.author_name, text = excluded.text, read_by = excluded.read_by, created_at = excluded.created_at;

    delete from public.support_messages as saved where not exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(p_state #> '{ledger,support,messages}', '[]'::jsonb)) as entry(value)
      where entry.value ->> 'id' = saved.id
    );
  end if;

  if admin_actions_changed then
    insert into public.admin_actions
      (id, actor_email, action, reason, request_id, case_id, from_email, to_email, minutes, status, details, created_at)
    select entry.value ->> 'id', entry.value ->> 'actorEmail', entry.value ->> 'action', entry.value ->> 'reason',
      entry.value ->> 'requestId', entry.value ->> 'caseId', entry.value ->> 'from', entry.value ->> 'to',
      (entry.value ->> 'minutes')::bigint, entry.value ->> 'status',
      entry.value - array['id', 'actorEmail', 'action', 'reason', 'createdAt']::text[],
      (entry.value ->> 'createdAt')::timestamptz
    from pg_catalog.jsonb_array_elements(coalesce(p_state #> '{ledger,support,audit}', '[]'::jsonb)) as entry(value)
    on conflict (id) do update set
      actor_email = excluded.actor_email, action = excluded.action, reason = excluded.reason,
      request_id = excluded.request_id, case_id = excluded.case_id, from_email = excluded.from_email,
      to_email = excluded.to_email, minutes = excluded.minutes, status = excluded.status,
      details = excluded.details, created_at = excluded.created_at;

    delete from public.admin_actions as saved where not exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(p_state #> '{ledger,support,audit}', '[]'::jsonb)) as entry(value)
      where entry.value ->> 'id' = saved.id
    );
  end if;
end;
$$;

revoke all on function public.skillbarter_refresh_monitoring_tables(jsonb, jsonb)
  from public, anon, authenticated, service_role;

create or replace function public.skillbarter_sync_monitoring_tables_from_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    perform public.skillbarter_refresh_monitoring_tables(new.state, old.state);
  else
    perform public.skillbarter_refresh_monitoring_tables(new.state, null);
  end if;
  return new;
end;
$$;

revoke all on function public.skillbarter_sync_monitoring_tables_from_state()
  from public, anon, authenticated, service_role;

drop trigger if exists skillbarter_monitoring_tables_from_state on public.application_state;
create trigger skillbarter_monitoring_tables_from_state
after insert or update of state on public.application_state
for each row execute function public.skillbarter_sync_monitoring_tables_from_state();

-- Backfill current data without fabricating historical timestamps.
select public.skillbarter_refresh_monitoring_tables(source.state, null)
from public.application_state as source where source.id = 1;

notify pgrst, 'reload schema';
commit;
