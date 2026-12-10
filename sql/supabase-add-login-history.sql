-- v3.10 (доповнення): історія входів у програму. Бачить лише CHIEF.
--
-- Supabase сам старих входів не зберігає (журнал аудиту порожній, сеанс зникає після "Вийти"),
-- тож історія ведеться тут: один рядок на вхід (сеанс). Сайт при кожному відкритті викликає
-- log_login() — функція бере час входу, IP і браузер із сеансу Supabase (auth.sessions), а не
-- з того, що надіслав браузер, і оновлює "остання активність". Вхід лише паролем, без коду
-- з телефона, теж записується (позначка "без коду") — так видно, якщо хтось знає чужий пароль.
--
-- Як закрито:
--  * таблицю напряму не читає й не пише ніхто (немає грантів);
--  * log_login пише лише рядок власного поточного сеансу;
--  * get_login_history віддає дані лише адміну з позивним CHIEF і з кодом з телефона.
--    Позивні змінюються лише SQL-командою, тож підмінити CHIEF із сайту неможливо.
--
-- ПОРЯДОК: виконати цей файл, потім пушити сайт. Повторний запуск безпечний.
-- Під час виконання в історію одразу потрапляють сеанси, активні зараз.

begin;

create table if not exists public.workflow_logins (
  session_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  signed_in_at timestamptz not null,
  last_seen_at timestamptz not null default now(),
  aal text,
  ip text,
  user_agent text
);

create index if not exists workflow_logins_user_idx on public.workflow_logins(user_id, signed_in_at desc);

alter table public.workflow_logins enable row level security;
revoke all on public.workflow_logins from public, anon, authenticated;

drop policy if exists require_mfa on public.workflow_logins;
create policy require_mfa on public.workflow_logins
  as restrictive for all to authenticated
  using ((select public.has_second_factor()))
  with check ((select public.has_second_factor()));

drop policy if exists no_senior on public.workflow_logins;
create policy no_senior on public.workflow_logins
  as restrictive for all to authenticated
  using ((select public.get_my_role()) is distinct from 'senior')
  with check ((select public.get_my_role()) is distinct from 'senior');

-- Записати / оновити свій поточний сеанс (викликає сайт при кожному відкритті)
create or replace function public.log_login()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.workflow_logins as l (session_id, user_id, signed_in_at, last_seen_at, aal, ip, user_agent)
  select s.id, s.user_id, s.created_at, now(), s.aal::text, host(s.ip), left(s.user_agent, 400)
  from auth.sessions s
  where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
    and s.user_id = (select auth.uid())
  on conflict (session_id) do update
    set last_seen_at = now(),
        aal = excluded.aal,
        ip = coalesce(excluded.ip, l.ip),
        user_agent = coalesce(excluded.user_agent, l.user_agent);
$$;

-- Історія входів: лише CHIEF
create or replace function public.get_login_history()
returns table (
  session_id uuid, user_id uuid, display_name text, role text,
  signed_in_at timestamptz, last_seen_at timestamptz, aal text, ip text, user_agent text, active boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.session_id, l.user_id, p.display_name, p.role,
         l.signed_in_at, l.last_seen_at, l.aal, l.ip, l.user_agent,
         exists (select 1 from auth.sessions s where s.id = l.session_id) as active
  from public.workflow_logins l
  left join public.profiles p on p.id = l.user_id
  where exists (
    select 1 from public.profiles me
    where me.id = (select auth.uid()) and me.role = 'admin' and me.display_name = 'CHIEF'
  )
    and (select public.has_second_factor())
  order by l.signed_in_at desc
  limit 1000;
$$;

-- Чи показувати кнопку (без даних)
create or replace function public.can_view_logins()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles me
    where me.id = (select auth.uid()) and me.role = 'admin' and me.display_name = 'CHIEF'
  ) and (select public.has_second_factor());
$$;

revoke execute on function public.log_login() from public, anon;
revoke execute on function public.get_login_history() from public, anon;
revoke execute on function public.can_view_logins() from public, anon;
grant execute on function public.log_login() to authenticated;
grant execute on function public.get_login_history() to authenticated;
grant execute on function public.can_view_logins() to authenticated;

-- Сеанси, активні зараз
insert into public.workflow_logins (session_id, user_id, signed_in_at, last_seen_at, aal, ip, user_agent)
select s.id, s.user_id, s.created_at, coalesce(s.refreshed_at::timestamptz, s.updated_at, s.created_at),
       s.aal::text, host(s.ip), left(s.user_agent, 400)
from auth.sessions s
on conflict (session_id) do nothing;

commit;

-- Перевірка: 2 політики, 3 функції, скільки сеансів записано
select policyname from pg_policies where tablename = 'workflow_logins' order by 1;
select proname from pg_proc where proname in ('log_login', 'get_login_history', 'can_view_logins') order by 1;
select count(*) as sessions_logged from public.workflow_logins;
