-- v3.4: роль "старший" (senior) — бачить лише свою сторінку senior.html:
-- довідку й перелік робіт "Розгорнуто" / "Переміщено" (дата, засіб, дія).
--
-- Як закрито:
--  * до таблиць старший доступу не має (обмежувальна політика no_senior на 5 таблицях);
--  * дані — лише через функцію get_senior_works: три колонки, лише deploy/relocate,
--    без записів "Без БР" (no_br); без номерів, позицій, районів, приміток, авторів;
--  * функцію може викликати лише старший і лише з кодом з телефона (aal2 — get_my_role);
--  * позивні інших користувачів (get_display_names) старшому недоступні.
--  Свій профіль (роль) старший читає як і всі — інакше сайт не знатиме, куди його вести.
--
-- ПОРЯДОК: виконати цей файл, потім переносити v3.4 на сайт. Повторний запуск безпечний.

begin;

-- 1. Нова роль
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'operator', 'viewer', 'senior'));

-- 2. Таблиці для старшого закриті повністю
drop policy if exists no_senior on public.workflow_records;
create policy no_senior on public.workflow_records
  as restrictive for all to authenticated
  using ((select public.get_my_role()) is distinct from 'senior')
  with check ((select public.get_my_role()) is distinct from 'senior');

drop policy if exists no_senior on public.workflow_records_history;
create policy no_senior on public.workflow_records_history
  as restrictive for all to authenticated
  using ((select public.get_my_role()) is distinct from 'senior')
  with check ((select public.get_my_role()) is distinct from 'senior');

drop policy if exists no_senior on public.workflow_reb_far;
create policy no_senior on public.workflow_reb_far
  as restrictive for all to authenticated
  using ((select public.get_my_role()) is distinct from 'senior')
  with check ((select public.get_my_role()) is distinct from 'senior');

drop policy if exists no_senior on public.workflow_assets;
create policy no_senior on public.workflow_assets
  as restrictive for all to authenticated
  using ((select public.get_my_role()) is distinct from 'senior')
  with check ((select public.get_my_role()) is distinct from 'senior');

drop policy if exists no_senior on public.workflow_areas;
create policy no_senior on public.workflow_areas
  as restrictive for all to authenticated
  using ((select public.get_my_role()) is distinct from 'senior')
  with check ((select public.get_my_role()) is distinct from 'senior');

-- 3. Позивні — не для старшого
create or replace function public.get_display_names(ids uuid[])
returns table (id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name
  from public.profiles p
  where p.id = any(ids)
    and (select auth.uid()) is not null
    and (select public.has_second_factor())
    and (select public.get_my_role()) is distinct from 'senior';
$$;

-- 4. Дані для сторінки старшого: лише дата, засіб, дія
create or replace function public.get_senior_works()
returns table (date date, asset text, action_type text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.date, r.asset, r.action_type
  from public.workflow_records r
  where (select public.get_my_role()) = 'senior'
    and r.action_type in ('deploy', 'relocate')
    and not r.no_br
  order by r.date desc, r.created_at desc;
$$;

revoke execute on function public.get_senior_works() from public, anon;
grant execute on function public.get_senior_works() to authenticated;

commit;

-- Перевірка: 5 політик no_senior і функція
select tablename, policyname, permissive from pg_policies where policyname = 'no_senior' order by 1;
select proname from pg_proc where proname = 'get_senior_works';

-- ПРИЗНАЧИТИ СТАРШОГО (після створення користувача в Authentication → Users):
-- update public.profiles
--   set role = 'senior', display_name = 'ПОЗИВНИЙ'
--   where id = (select id from auth.users where email = 'пошта_старшого');
