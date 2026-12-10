-- v3.10 (виправлення): історія входів — один рядок на кожне відкриття програми.
--
-- Було: рядок на сеанс Supabase. Сеанс живе тижнями (поки не натиснути "Вийти"), тож
-- сьогоднішній захід FAGOT записався лише як "активність" у рядку від 17.11, а старі
-- незакриті сеанси TARANTINO виглядали як "активні" й "без коду".
-- Стало: кожне відкриття програми — окремий рядок (перерва понад 30 хв — новий рядок).
-- IP і браузер — з поточного запиту (а не з дня, коли створено сеанс).
--
-- Старі рядки-сеанси прибираються; заходи, записані сьогодні (10.12), лишаються як відкриття.
-- Виконати один раз після supabase-add-login-history.sql. Повторний запуск безпечний.

begin;

create table if not exists public.workflow_visits (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  opened_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  aal text,
  ip text,
  user_agent text
);

create index if not exists workflow_visits_session_idx on public.workflow_visits(session_id, last_seen_at desc);
create index if not exists workflow_visits_opened_idx on public.workflow_visits(opened_at desc);

alter table public.workflow_visits enable row level security;
revoke all on public.workflow_visits from public, anon, authenticated;

drop policy if exists require_mfa on public.workflow_visits;
create policy require_mfa on public.workflow_visits
  as restrictive for all to authenticated
  using ((select public.has_second_factor()))
  with check ((select public.has_second_factor()));

drop policy if exists no_senior on public.workflow_visits;
create policy no_senior on public.workflow_visits
  as restrictive for all to authenticated
  using ((select public.get_my_role()) is distinct from 'senior')
  with check ((select public.get_my_role()) is distinct from 'senior');

-- Сьогоднішні заходи зі старої таблиці — як відкриття (лише раз, поки стара таблиця є)
do $$
begin
  if to_regclass('public.workflow_logins') is not null then
    insert into public.workflow_visits (session_id, user_id, opened_at, last_seen_at, aal, ip, user_agent)
    select session_id, user_id, last_seen_at, last_seen_at, aal, ip, user_agent
    from public.workflow_logins
    where last_seen_at >= '2026-12-10';
    drop table public.workflow_logins;
  end if;
end $$;

-- Записати відкриття програми (сайт викликає при кожному відкритті сторінки й поверненні на вкладку)
create or replace function public.log_login()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  headers json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  sess record;
  req_ip text;
  req_ua text;
  last_id uuid;
begin
  if sid is null then return; end if;
  select s.aal::text as aal, host(s.ip) as ip, s.user_agent into sess
  from auth.sessions s
  where s.id = sid and s.user_id = (select auth.uid());
  if not found then return; end if;

  req_ip := coalesce(
    nullif(headers ->> 'cf-connecting-ip', ''),
    nullif(btrim(split_part(headers ->> 'x-forwarded-for', ',', 1)), ''),
    sess.ip
  );
  req_ua := left(coalesce(nullif(headers ->> 'user-agent', ''), sess.user_agent), 400);

  -- Те саме відкриття, якщо з останньої активності минуло не більше 30 хв
  select v.id into last_id
  from public.workflow_visits v
  where v.session_id = sid and v.last_seen_at > now() - interval '30 minutes'
  order by v.last_seen_at desc
  limit 1;

  if last_id is not null then
    update public.workflow_visits
    set last_seen_at = now(), aal = sess.aal, ip = coalesce(req_ip, ip), user_agent = coalesce(req_ua, user_agent)
    where id = last_id;
  else
    insert into public.workflow_visits (session_id, user_id, aal, ip, user_agent)
    values (sid, (select auth.uid()), sess.aal, req_ip, req_ua);
  end if;
end;
$$;

-- Історія: лише CHIEF (набір колонок змінився — тому drop)
drop function if exists public.get_login_history();
create function public.get_login_history()
returns table (
  id uuid, user_id uuid, display_name text, role text,
  opened_at timestamptz, last_seen_at timestamptz, aal text, ip text, user_agent text
)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.user_id, p.display_name, p.role, v.opened_at, v.last_seen_at, v.aal, v.ip, v.user_agent
  from public.workflow_visits v
  left join public.profiles p on p.id = v.user_id
  where exists (
    select 1 from public.profiles me
    where me.id = (select auth.uid()) and me.role = 'admin' and me.display_name = 'CHIEF'
  )
    and (select public.has_second_factor())
  order by v.opened_at desc
  limit 1000;
$$;

revoke execute on function public.log_login() from public, anon;
revoke execute on function public.get_login_history() from public, anon;
grant execute on function public.log_login() to authenticated;
grant execute on function public.get_login_history() to authenticated;

commit;

-- Перевірка: стара таблиця прибрана, у новій — сьогоднішні заходи
select to_regclass('public.workflow_logins') as old_table_left;
select p.display_name, v.opened_at, v.aal, v.ip
from public.workflow_visits v left join public.profiles p on p.id = v.user_id
order by v.opened_at desc;
