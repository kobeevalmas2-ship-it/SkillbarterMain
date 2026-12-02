begin;

-- Install after the reporting projections; synchronize with all app commits.
-- Match Auth's parent -> profile order, avoiding deadlocks with sign-ins.
lock table auth.users in share row exclusive mode;
lock table public.profiles in share row exclusive mode;
lock table public.application_state in share row exclusive mode;

create table if not exists public.operation_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default clock_timestamp(),
  transaction_id bigint not null default txid_current(),
  entity_table text not null,
  entity_id text not null,
  entity_key jsonb not null check (jsonb_typeof(entity_key) = 'object'),
  operation text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  actor_id uuid,
  actor_email text,
  action text not null,
  operation_id text,
  state_revision bigint,
  request_id text,
  offer_id text,
  before_data jsonb,
  after_data jsonb,
  check (before_data is not null or after_data is not null)
);

comment on table public.operation_log is
  'Журнал изменений с момента установки мониторинга: кто, когда и что изменил. Старые операции не восстанавливаются. Только чтение через сервер; записи сохраняются после удаления исходных данных.';
comment on column public.operation_log.actor_id is
  'Проверенный сервером Auth UID. NULL для прямых изменений БД и автоматических событий Auth, где инициатор неизвестен; не связан каскадным удалением с профилем.';
comment on column public.operation_log.action is
  'Команда приложения (favorite.set, request.status и т. п.) либо database.insert/update/delete и событие Auth.';
comment on column public.operation_log.state_revision is
  'Ревизия атомарно сохранённого состояния; NULL для изменений вне RPC состояния.';
comment on column public.operation_log.before_data is
  'Данные строки до изменения. Для Auth только разрешённые поля; пароли, хеши и токены никогда не копируются.';

alter table public.operation_log enable row level security;
revoke all on public.operation_log from public, anon, authenticated, service_role;
grant select on public.operation_log to service_role;
revoke all on sequence public.operation_log_id_seq from public, anon, authenticated, service_role;

create index if not exists operation_log_created on public.operation_log (created_at desc, id desc);
create index if not exists operation_log_entity on public.operation_log (entity_table, entity_id, id desc);
create index if not exists operation_log_actor on public.operation_log (actor_email, created_at desc);
create index if not exists operation_log_request on public.operation_log (request_id, created_at desc) where request_id is not null;
create index if not exists operation_log_revision on public.operation_log (state_revision) where state_revision is not null;

create or replace function public.skillbarter_record_operation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_data jsonb;
  current_data jsonb;
  record_data jsonb;
  record_key jsonb := '{}'::jsonb;
  key_values jsonb := '[]'::jsonb;
  key_column text;
  context jsonb := coalesce(nullif(pg_catalog.current_setting('skillbarter.audit_context', true), ''), '{}')::jsonb;
  action_name text;
  table_name text := tg_table_name;
begin
  if tg_op <> 'INSERT' then previous_data := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then current_data := to_jsonb(new); end if;

  if tg_table_schema = 'auth' then
    -- Never copy auth.users wholesale: it contains passwords and tokens.
    table_name := 'auth.users';
    if previous_data is not null then
      previous_data := jsonb_strip_nulls(jsonb_build_object(
        'id', previous_data -> 'id', 'email', previous_data -> 'email',
        'email_confirmed_at', previous_data -> 'email_confirmed_at',
        'last_sign_in_at', previous_data -> 'last_sign_in_at',
        'deleted_at', previous_data -> 'deleted_at',
        'role', previous_data #> '{raw_app_meta_data,role}'));
    end if;
    if current_data is not null then
      current_data := jsonb_strip_nulls(jsonb_build_object(
        'id', current_data -> 'id', 'email', current_data -> 'email',
        'email_confirmed_at', current_data -> 'email_confirmed_at',
        'last_sign_in_at', current_data -> 'last_sign_in_at',
        'deleted_at', current_data -> 'deleted_at',
        'role', current_data #> '{raw_app_meta_data,role}'));
    end if;
    action_name := case
      when tg_op = 'INSERT' then 'auth.register'
      when tg_op = 'DELETE' then 'auth.delete'
      when (current_data -> 'email_confirmed_at') is distinct from (previous_data -> 'email_confirmed_at') then 'auth.email_confirmation'
      when (current_data -> 'last_sign_in_at') is distinct from (previous_data -> 'last_sign_in_at') then 'auth.sign_in'
      else 'auth.account_update' end;
  end if;

  -- Projection upserts touch unchanged rows too; log only meaningful changes.
  if previous_data is not distinct from current_data then return null; end if;
  record_data := coalesce(current_data, previous_data);
  foreach key_column in array tg_argv loop
    record_key := record_key || jsonb_build_object(key_column, record_data -> key_column);
    key_values := key_values || jsonb_build_array(record_data -> key_column);
  end loop;

  insert into public.operation_log
    (entity_table, entity_id, entity_key, operation, actor_id, actor_email, action,
      operation_id, state_revision, request_id, offer_id, before_data, after_data)
  values
    (table_name, case when tg_nargs = 1 then record_data ->> tg_argv[0] else key_values::text end,
      record_key, tg_op, (context ->> 'actor_id')::uuid, context ->> 'actor_email',
      coalesce(action_name, context ->> 'action', 'database.' || lower(tg_op)),
      context ->> 'operation_id', (context ->> 'state_revision')::bigint,
      case when table_name = 'service_requests' then record_data ->> 'id' else record_data ->> 'request_id' end,
      case when table_name = 'service_offers' then record_data ->> 'id' else record_data ->> 'offer_id' end,
      previous_data, current_data);
  return null;
end;
$$;

revoke all on function public.skillbarter_record_operation() from public, anon, authenticated, service_role;

-- Composite keys preserve each user's favorites, windows and history entries.
do $$
declare
  entry record;
begin
  for entry in select * from (values
    ('profiles', '''id'''), ('reviews', '''id'''),
    ('wallet_transactions', '''id'''), ('wallet_balances', '''email'''),
    ('service_requests', '''id'''), ('complaints', '''id'''), ('service_offers', '''id'''),
    ('favorites', '''user_email'', ''offer_id'''), ('wallet_accounts', '''email'''),
    ('wallet_reservations', '''request_id'''), ('request_status_history', '''request_id'', ''event_index'''),
    ('request_messages', '''id'''), ('notifications', '''id'''),
    ('availability_calendars', '''owner_email'''), ('availability_windows', '''owner_email'', ''id'''),
    ('support_messages', '''id'''), ('admin_actions', '''id''')
  ) as tables(table_name, key_arguments)
  loop
    execute format('drop trigger if exists skillbarter_operation_audit on public.%I', entry.table_name);
    execute format('create trigger skillbarter_operation_audit after insert or update or delete on public.%I for each row execute function public.skillbarter_record_operation(%s)', entry.table_name, entry.key_arguments);
  end loop;
end;
$$;

drop trigger if exists skillbarter_operation_audit on auth.users;
create trigger skillbarter_operation_audit after insert or update or delete on auth.users
for each row execute function public.skillbarter_record_operation('id');

-- Keep the original RPC for older deployments. It still produces row audits,
-- with an unknown actor. Only the service role may submit verified context.
create or replace function public.skillbarter_commit_monitored_state(
  p_revision bigint, p_state jsonb, p_actor_id uuid, p_actor_email text,
  p_action text, p_operation_id text default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous_context text := pg_catalog.current_setting('skillbarter.audit_context', true);
  committed boolean;
begin
  if p_action is null or char_length(p_action) not between 1 and 100
    or (p_operation_id is not null and char_length(p_operation_id) > 200) then
    raise exception 'Invalid audit context';
  end if;
  if (p_actor_id is null) <> (p_actor_email is null) then
    raise exception 'Invalid audit actor';
  end if;
  if p_actor_id is not null and not exists (
    select 1 from public.profiles where id = p_actor_id and email = p_actor_email
  ) then raise exception 'Audit actor does not match profile'; end if;
  perform pg_catalog.set_config('skillbarter.audit_context', jsonb_build_object(
    'actor_id', p_actor_id, 'actor_email', p_actor_email, 'action', p_action,
    'operation_id', p_operation_id, 'state_revision', p_revision + 1)::text, true);
  committed := public.skillbarter_commit_state(p_revision, p_state);
  perform pg_catalog.set_config('skillbarter.audit_context', coalesce(previous_context, ''), true);
  return committed;
end;
$$;

revoke all on function public.skillbarter_commit_monitored_state(bigint, jsonb, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.skillbarter_commit_monitored_state(bigint, jsonb, uuid, text, text, text) to service_role;

create or replace function public.skillbarter_update_profile(
  p_actor_id uuid, p_actor_email text, p_name text, p_profile jsonb
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous_context text := pg_catalog.current_setting('skillbarter.audit_context', true);
  changed_rows integer;
begin
  if p_actor_id is null or p_actor_email is null or jsonb_typeof(p_profile) is distinct from 'object' then
    raise exception 'Invalid profile update';
  end if;
  perform pg_catalog.set_config('skillbarter.audit_context', jsonb_build_object(
    'actor_id', p_actor_id, 'actor_email', p_actor_email, 'action', 'profile.update')::text, true);
  update public.profiles set name = p_name, profile = p_profile, updated_at = now()
  where id = p_actor_id and email = p_actor_email
    and (name is distinct from p_name or profile is distinct from p_profile);
  get diagnostics changed_rows = row_count;
  perform pg_catalog.set_config('skillbarter.audit_context', coalesce(previous_context, ''), true);
  return changed_rows = 1 or exists (select 1 from public.profiles where id = p_actor_id and email = p_actor_email);
end;
$$;

revoke all on function public.skillbarter_update_profile(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.skillbarter_update_profile(uuid, text, text, jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
