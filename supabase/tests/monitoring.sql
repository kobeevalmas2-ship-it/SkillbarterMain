-- Run after all migrations. All test changes roll back; no account is created.
-- scripts/test-database.mjs runs this against isolated PostgreSQL after seeding
-- representative state using the application's real domain functions.
begin;

do $$
declare
  entry record;
begin
  if pg_catalog.has_schema_privilege('anon', 'reports', 'USAGE')
    or pg_catalog.has_schema_privilege('authenticated', 'reports', 'USAGE')
    or pg_catalog.has_schema_privilege('service_role', 'reports', 'CREATE') then
    raise exception 'Unexpected access to Russian reports schema';
  end if;
  for entry in
    select c.oid, c.relname, c.reloptions
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'reports' and c.relkind = 'v'
  loop
    if not coalesce('security_invoker=true' = any(entry.reloptions), false) then
      raise exception 'Russian view % does not enforce invoker permissions', entry.relname;
    end if;
    if pg_catalog.has_table_privilege('anon', entry.oid, 'SELECT')
      or pg_catalog.has_table_privilege('authenticated', entry.oid, 'SELECT')
      or not pg_catalog.has_table_privilege('service_role', entry.oid, 'SELECT')
      or pg_catalog.has_table_privilege('service_role', entry.oid, 'INSERT')
      or pg_catalog.has_table_privilege('service_role', entry.oid, 'UPDATE')
      or pg_catalog.has_table_privilege('service_role', entry.oid, 'DELETE') then
      raise exception 'Incorrect privileges on Russian view %', entry.relname;
    end if;
  end loop;
end;
$$;

do $$
declare
  relation_name text;
  relation_oid oid;
begin
  foreach relation_name in array array[
    'favorites', 'wallet_accounts', 'wallet_reservations', 'request_status_history',
    'request_messages', 'notifications', 'availability_calendars',
    'availability_windows', 'support_messages', 'admin_actions', 'operation_log', 'member_reviews'
  ] loop
    relation_oid := ('public.' || relation_name)::regclass;
    if not (select relrowsecurity from pg_catalog.pg_class where oid = relation_oid) then
      raise exception 'RLS disabled on %', relation_name;
    end if;
    if pg_catalog.has_table_privilege('anon', relation_oid, 'SELECT')
      or pg_catalog.has_table_privilege('authenticated', relation_oid, 'SELECT') then
      raise exception 'Browser role can read private table %', relation_name;
    end if;
    if not pg_catalog.has_table_privilege('service_role', relation_oid, 'SELECT') then
      raise exception 'Server cannot read reporting table %', relation_name;
    end if;
    if pg_catalog.has_table_privilege('service_role', relation_oid, 'INSERT')
      or pg_catalog.has_table_privilege('service_role', relation_oid, 'UPDATE')
      or pg_catalog.has_table_privilege('service_role', relation_oid, 'DELETE')
      or pg_catalog.has_table_privilege('service_role', relation_oid, 'TRUNCATE') then
      raise exception 'Server can directly mutate reporting table %', relation_name;
    end if;
  end loop;
  if pg_catalog.has_function_privilege('anon', 'public.skillbarter_commit_monitored_state(bigint,jsonb,uuid,text,text,text)', 'EXECUTE')
    or pg_catalog.has_function_privilege('authenticated', 'public.skillbarter_commit_monitored_state(bigint,jsonb,uuid,text,text,text)', 'EXECUTE') then
    raise exception 'Browser can execute the trusted state commit';
  end if;
end;
$$;

do $$
declare
  saved_state jsonb;
  saved_revision bigint;
  saved_log_count bigint;
  saved_favorites bigint;
  actor public.profiles%rowtype;
begin
  select state, revision into saved_state, saved_revision from public.application_state where id = 1;
  select count(*) into saved_log_count from public.operation_log;
  select count(*) into saved_favorites from public.favorites;
  select * into actor from public.profiles order by id limit 1;
  if actor.id is null then raise exception 'Seed at least one profile before running the rollback regression'; end if;

  -- Force an abort after the real RPC and all projection/audit triggers ran.
  begin
    if not public.skillbarter_commit_monitored_state(saved_revision,
      pg_catalog.jsonb_set(saved_state, '{catalog,favorites}', '{"rollback@example.invalid":["rollback-offer"]}'::jsonb),
      actor.id, actor.email, 'favorite.set', 'rollback-offer') then
      raise exception 'Unexpected stale revision';
    end if;
    if not exists (select 1 from public.favorites where offer_id = 'rollback-offer') then
      raise exception 'Test did not exercise projection writes';
    end if;
    if (select count(*) from public.operation_log) <= saved_log_count then
      raise exception 'Test did not exercise audit writes';
    end if;
    raise exception using errcode = 'ZX001', message = 'Intentional regression-test rollback';
  exception when sqlstate 'ZX001' then
    null;
  end;

  if (select state from public.application_state where id = 1) is distinct from saved_state
    or (select revision from public.application_state where id = 1) <> saved_revision
    or (select count(*) from public.operation_log) <> saved_log_count
    or (select count(*) from public.favorites) <> saved_favorites then
    raise exception 'A failed transaction left state, projection or audit changes';
  end if;
end;
$$;

rollback;
