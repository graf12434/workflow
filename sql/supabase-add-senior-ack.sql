-- v3.5: нагадування старшому про нові роботи і підтвердження "Ознайомлений".
--
-- Нова робота — запис "Розгорнуто" / "Переміщено" (без "Без БР"), внесений після створення
-- акаунта старшого, з яким він ще не ознайомився. Ознайомлення зберігається тут: хто, який
-- запис, коли. Переглянути (адмін, SQL Editor) — запит у кінці файлу.
--
-- Як закрито:
--  * таблицю пише лише функція ack_senior_works (від імені самого старшого, лише видимі йому
--    записи); напряму в неї не пише ніхто;
--  * читати: старший — свої відмітки, адмін — усі; лише з кодом з телефона (require_mfa).
--
-- ПОРЯДОК: виконати цей файл, потім переносити v3.5 на сайт (сайт чекає нові колонки
-- get_senior_works). Повторний запуск безпечний.

begin;

create table if not exists public.senior_acks (
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id uuid not null references public.workflow_records(id) on delete cascade,
  acked_at timestamptz not null default now(),
  primary key (user_id, record_id)
);

create index if not exists senior_acks_record_idx on public.senior_acks(record_id);

alter table public.senior_acks enable row level security;

revoke all on public.senior_acks from anon, authenticated;
grant select on public.senior_acks to authenticated;

drop policy if exists require_mfa on public.senior_acks;
create policy require_mfa on public.senior_acks
  as restrictive for all to authenticated
  using ((select public.has_second_factor()))
  with check ((select public.has_second_factor()));

drop policy if exists senior_acks_select_own_or_admin on public.senior_acks;
create policy senior_acks_select_own_or_admin on public.senior_acks
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.get_my_role()) = 'admin');

-- Роботи для старшого: + id і позначка "нова" (змінюється набір колонок — тому drop)
drop function if exists public.get_senior_works();
create function public.get_senior_works()
returns table (id uuid, date date, asset text, action_type text, is_new boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.date, r.asset, r.action_type,
    (r.created_at >= u.created_at
      and not exists (
        select 1 from public.senior_acks a
        where a.user_id = u.id and a.record_id = r.id
      )) as is_new
  from public.workflow_records r
  cross join auth.users u
  where u.id = (select auth.uid())
    and (select public.get_my_role()) = 'senior'
    and r.action_type in ('deploy', 'relocate')
    and not r.no_br
  order by r.date desc, r.created_at desc;
$$;

revoke execute on function public.get_senior_works() from public, anon;
grant execute on function public.get_senior_works() to authenticated;

-- "Ознайомлений": відмітити показані записи (лише видимі старшому)
create or replace function public.ack_senior_works(ids uuid[])
returns integer
language sql
volatile
security definer
set search_path = ''
as $$
  with added as (
    insert into public.senior_acks (user_id, record_id)
    select (select auth.uid()), r.id
    from public.workflow_records r
    where r.id = any(ids)
      and (select public.get_my_role()) = 'senior'
      and r.action_type in ('deploy', 'relocate')
      and not r.no_br
    on conflict do nothing
    returning 1
  )
  select count(*)::integer from added;
$$;

revoke execute on function public.ack_senior_works(uuid[]) from public, anon;
grant execute on function public.ack_senior_works(uuid[]) to authenticated;

commit;

-- Перевірка
select tablename, policyname from pg_policies where tablename = 'senior_acks' order by 2;
select proname from pg_proc where proname in ('get_senior_works', 'ack_senior_works') order by 1;

-- ХТО З ЧИМ ОЗНАЙОМИВСЯ (останні 50):
-- select p.display_name, a.acked_at, r.date, r.asset, r.action_type
-- from public.senior_acks a
-- join public.profiles p on p.id = a.user_id
-- join public.workflow_records r on r.id = a.record_id
-- order by a.acked_at desc limit 50;
