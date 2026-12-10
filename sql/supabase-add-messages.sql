-- v3.10: повідомлення між адмінами з підтвердженням "Прийняв".
--
-- Адмін пише повідомлення одному або кільком адмінам. Адресат бачить його при відкритті
-- журналу і тисне "Прийняв"; відправник при наступному відкритті бачить, що адресат
-- ознайомився (і тисне "Добре", щоб сповіщення зникло). Історія — у вікні повідомлень.
--
-- Як закрито:
--  * напряму в таблиці не пише й не читає ніхто (немає грантів) — лише через функції нижче;
--  * кожна функція перевіряє: роль admin і код з телефона (get_my_role повертає роль лише при aal2);
--  * адресати — лише адміни, не сам відправник; кожен бачить тільки свої вхідні й надіслані.
--
-- ПОРЯДОК: виконати цей файл, потім переносити v3.10 на сайт. Повторний запуск безпечний.

begin;

create table if not exists public.workflow_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create table if not exists public.workflow_message_recipients (
  message_id uuid not null references public.workflow_messages(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  acked_at timestamptz,
  ack_seen_at timestamptz,
  primary key (message_id, recipient_id)
);

create index if not exists workflow_messages_sender_idx on public.workflow_messages(sender_id);
create index if not exists workflow_message_recipients_recipient_idx
  on public.workflow_message_recipients(recipient_id);

alter table public.workflow_messages enable row level security;
alter table public.workflow_message_recipients enable row level security;

revoke all on public.workflow_messages from public, anon, authenticated;
revoke all on public.workflow_message_recipients from public, anon, authenticated;

-- Як і в інших таблицях: код з телефона й без старшого (на випадок майбутніх грантів)
drop policy if exists require_mfa on public.workflow_messages;
create policy require_mfa on public.workflow_messages
  as restrictive for all to authenticated
  using ((select public.has_second_factor()))
  with check ((select public.has_second_factor()));

drop policy if exists require_mfa on public.workflow_message_recipients;
create policy require_mfa on public.workflow_message_recipients
  as restrictive for all to authenticated
  using ((select public.has_second_factor()))
  with check ((select public.has_second_factor()));

drop policy if exists no_senior on public.workflow_messages;
create policy no_senior on public.workflow_messages
  as restrictive for all to authenticated
  using ((select public.get_my_role()) is distinct from 'senior')
  with check ((select public.get_my_role()) is distinct from 'senior');

drop policy if exists no_senior on public.workflow_message_recipients;
create policy no_senior on public.workflow_message_recipients
  as restrictive for all to authenticated
  using ((select public.get_my_role()) is distinct from 'senior')
  with check ((select public.get_my_role()) is distinct from 'senior');

-- Кому можна писати: інші адміни
create or replace function public.get_message_admins()
returns table (id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name
  from public.profiles p
  where p.role = 'admin'
    and p.id <> (select auth.uid())
    and (select public.get_my_role()) = 'admin'
  order by p.display_name nulls last;
$$;

-- Надіслати: повертає id повідомлення
create or replace function public.send_message(message_body text, recipient_ids uuid[])
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  new_id uuid;
  valid_count integer;
begin
  if (select public.get_my_role()) is distinct from 'admin' then
    raise exception 'Лише адмін може надсилати повідомлення';
  end if;
  if char_length(btrim(coalesce(message_body, ''))) not between 1 and 2000 then
    raise exception 'Повідомлення порожнє або задовге (до 2000 символів)';
  end if;

  select count(*) into valid_count
  from public.profiles p
  where p.id = any(recipient_ids) and p.role = 'admin' and p.id <> (select auth.uid());
  if valid_count = 0 or valid_count <> cardinality(array(select distinct unnest(recipient_ids))) then
    raise exception 'Адресати — лише інші адміни';
  end if;

  insert into public.workflow_messages (sender_id, body)
  values ((select auth.uid()), btrim(message_body))
  returning id into new_id;

  insert into public.workflow_message_recipients (message_id, recipient_id)
  select new_id, r from (select distinct unnest(recipient_ids) r) s;

  return new_id;
end;
$$;

-- Вхідні й надіслані: по рядку на адресата
--   box = 'in'  — повідомлення мені (recipient_id = я)
--   box = 'out' — мої повідомлення (по рядку на кожного адресата)
create or replace function public.get_my_messages()
returns table (
  box text, id uuid, body text, created_at timestamptz,
  sender_id uuid, recipient_id uuid, acked_at timestamptz, ack_seen_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select case when r.recipient_id = (select auth.uid()) then 'in' else 'out' end,
         m.id, m.body, m.created_at, m.sender_id, r.recipient_id, r.acked_at, r.ack_seen_at
  from public.workflow_messages m
  join public.workflow_message_recipients r on r.message_id = m.id
  where (select public.get_my_role()) = 'admin'
    and (r.recipient_id = (select auth.uid()) or m.sender_id = (select auth.uid()))
  order by m.created_at desc
  limit 500;
$$;

-- "Прийняв" (адресат)
create or replace function public.ack_message(message_ids uuid[])
returns integer
language sql
volatile
security definer
set search_path = ''
as $$
  with done as (
    update public.workflow_message_recipients r
    set acked_at = now()
    where r.message_id = any(message_ids)
      and r.recipient_id = (select auth.uid())
      and r.acked_at is null
      and (select public.get_my_role()) = 'admin'
    returning 1
  )
  select count(*)::integer from done;
$$;

-- "Добре" (відправник побачив, що адресат ознайомився)
create or replace function public.mark_message_acks_seen(message_ids uuid[])
returns integer
language sql
volatile
security definer
set search_path = ''
as $$
  with done as (
    update public.workflow_message_recipients r
    set ack_seen_at = now()
    from public.workflow_messages m
    where m.id = r.message_id
      and r.message_id = any(message_ids)
      and m.sender_id = (select auth.uid())
      and r.acked_at is not null
      and r.ack_seen_at is null
      and (select public.get_my_role()) = 'admin'
    returning 1
  )
  select count(*)::integer from done;
$$;

revoke execute on function public.get_message_admins() from public, anon;
revoke execute on function public.send_message(text, uuid[]) from public, anon;
revoke execute on function public.get_my_messages() from public, anon;
revoke execute on function public.ack_message(uuid[]) from public, anon;
revoke execute on function public.mark_message_acks_seen(uuid[]) from public, anon;
grant execute on function public.get_message_admins() to authenticated;
grant execute on function public.send_message(text, uuid[]) to authenticated;
grant execute on function public.get_my_messages() to authenticated;
grant execute on function public.ack_message(uuid[]) to authenticated;
grant execute on function public.mark_message_acks_seen(uuid[]) to authenticated;

commit;

-- Перевірка: 4 політики, 5 функцій
select tablename, policyname from pg_policies
where tablename in ('workflow_messages', 'workflow_message_recipients') order by 1, 2;
select proname from pg_proc
where proname in ('get_message_admins', 'send_message', 'get_my_messages', 'ack_message', 'mark_message_acks_seen')
order by 1;
