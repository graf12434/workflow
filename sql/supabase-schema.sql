create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  role text not null default 'viewer' check (role in ('admin', 'operator', 'viewer', 'senior')),
  created_at timestamptz not null default now()
);

create table if not exists public.workflow_records (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  asset text not null,
  name text not null,
  serial_number text not null,
  area text not null,
  action_type text not null check (action_type in ('deploy', 'recover', 'relocate', 'repair', 'returned', 'maintenance', 'destroyed')),
  no_br boolean not null default false,
  doc_number text check (doc_number is null or char_length(doc_number) between 1 and 64),
  doc_date date,
  note text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists workflow_records_date_idx on public.workflow_records(date desc);
create index if not exists workflow_records_serial_idx on public.workflow_records(lower(serial_number));
create index if not exists workflow_records_area_idx on public.workflow_records(area);
create index if not exists workflow_records_asset_idx on public.workflow_records(asset);
-- Одна подія — один запис (дата, дія, засіб, номер, позиція)
create unique index if not exists workflow_records_event_key
  on public.workflow_records (date, action_type, lower(btrim(asset)), lower(btrim(serial_number)), lower(btrim(name)));

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists workflow_records_set_updated_at on public.workflow_records;
create trigger workflow_records_set_updated_at
before update on public.workflow_records
for each row execute function public.set_updated_at();

create or replace function public.create_profile_for_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, role)
  values (new.id, new.email, 'viewer')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.create_profile_for_user();

create or replace function public.get_my_role()
returns text
language sql
security definer
set search_path = public
stable
as $$
  select role from public.profiles where id = auth.uid();
$$;

alter table public.profiles enable row level security;
alter table public.workflow_records enable row level security;

drop policy if exists "profiles_select_own_or_admin" on public.profiles;
drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_select_authenticated" on public.profiles;
drop policy if exists "profiles_update_admin" on public.profiles;
drop policy if exists "records_select_authenticated" on public.workflow_records;
drop policy if exists "records_insert_operator_admin" on public.workflow_records;
drop policy if exists "records_update_operator_admin" on public.workflow_records;
drop policy if exists "records_delete_admin" on public.workflow_records;

create policy "profiles_select_authenticated"
on public.profiles for select
to authenticated
using (true);

create policy "records_select_authenticated"
on public.workflow_records for select
to authenticated
using (true);

create policy "records_insert_operator_admin"
on public.workflow_records for insert
to authenticated
with check (
  created_by = auth.uid()
  and public.get_my_role() in ('admin', 'operator')
);

create policy "records_update_operator_admin"
on public.workflow_records for update
to authenticated
using (public.get_my_role() in ('admin', 'operator'))
with check (public.get_my_role() in ('admin', 'operator'));

create policy "records_delete_admin"
on public.workflow_records for delete
to authenticated
using (public.get_my_role() = 'admin');

create table if not exists public.workflow_records_history (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null,
  action text not null check (action in ('created', 'updated', 'deleted')),
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now(),
  snapshot jsonb not null
);

create index if not exists workflow_records_history_record_idx
  on public.workflow_records_history(record_id, changed_at desc);

create or replace function public.log_workflow_records_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (tg_op = 'INSERT') then
    insert into public.workflow_records_history (record_id, action, changed_by, snapshot)
    values (new.id, 'created', auth.uid(), to_jsonb(new));
    return new;
  elsif (tg_op = 'UPDATE') then
    insert into public.workflow_records_history (record_id, action, changed_by, snapshot)
    values (new.id, 'updated', auth.uid(), to_jsonb(new));
    return new;
  elsif (tg_op = 'DELETE') then
    insert into public.workflow_records_history (record_id, action, changed_by, snapshot)
    values (old.id, 'deleted', auth.uid(), to_jsonb(old));
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists workflow_records_log_changes on public.workflow_records;
create trigger workflow_records_log_changes
after insert or update or delete on public.workflow_records
for each row execute function public.log_workflow_records_change();

alter table public.workflow_records_history enable row level security;

drop policy if exists "records_history_select_authenticated" on public.workflow_records_history;

create policy "records_history_select_authenticated"
on public.workflow_records_history for select
to authenticated
using (true);

create table if not exists public.workflow_assets (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  type text check (type in ('long', 'medium')),
  variant text check (variant in ('РЕБ', 'РЕР', 'АДР', 'Спец обладнання', 'Запчастини', 'Інше')),
  category text check (category in ('directional', 'dome', 'rer', 'video')),
  jam_mode text not null default 'noise' check (jam_mode in ('noise', 'curtain')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  constraint workflow_assets_curtain_check
    check (jam_mode <> 'curtain' or (category = 'directional' and type = 'long'))
);

create index if not exists workflow_assets_name_idx on public.workflow_assets(lower(name));
create index if not exists workflow_assets_type_idx on public.workflow_assets(type);
create index if not exists workflow_assets_variant_idx on public.workflow_assets(variant);
create index if not exists workflow_assets_category_idx on public.workflow_assets(category);
create index if not exists workflow_assets_jam_mode_idx on public.workflow_assets(jam_mode);

alter table public.workflow_assets enable row level security;

drop policy if exists "assets_select_authenticated" on public.workflow_assets;
drop policy if exists "assets_insert_admin" on public.workflow_assets;
drop policy if exists "assets_update_admin" on public.workflow_assets;

create policy "assets_select_authenticated"
on public.workflow_assets for select
to authenticated
using (true);

create policy "assets_insert_admin"
on public.workflow_assets for insert
to authenticated
with check (
  created_by = auth.uid()
  and public.get_my_role() = 'admin'
);

create policy "assets_update_admin"
on public.workflow_assets for update
to authenticated
using (public.get_my_role() = 'admin')
with check (public.get_my_role() = 'admin');

insert into public.workflow_assets (name)
values ('Starlink'), ('РЕБ'), ('Ретранслятор')
on conflict (name) do nothing;

create table if not exists public.workflow_areas (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists workflow_areas_name_idx on public.workflow_areas(lower(name));

alter table public.workflow_areas enable row level security;

drop policy if exists "areas_select_authenticated" on public.workflow_areas;
drop policy if exists "areas_insert_admin" on public.workflow_areas;

create policy "areas_select_authenticated"
on public.workflow_areas for select
to authenticated
using (true);

create policy "areas_insert_admin"
on public.workflow_areas for insert
to authenticated
with check (
  created_by = auth.uid()
  and public.get_my_role() = 'admin'
);

create table if not exists public.workflow_reb_far (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  serial_number text not null,
  ownership text not null check (ownership in ('company', 'regiment', 'community')),
  status text not null check (status in ('in_formation', 'company_storage', 'logistics_storage', 'repair', 'destroyed')),
  type text not null default 'long' check (type in ('long', 'medium')),
  variant text not null default 'РЕБ' check (variant in ('РЕБ', 'РЕР', 'АДР', 'Спец обладнання', 'Запчастини', 'Інше')),
  category text check (category in ('directional', 'dome', 'rer', 'video')),
  jam_mode text not null default 'noise' check (jam_mode in ('noise', 'curtain')),
  doc_not_required boolean not null default false,
  note text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workflow_reb_far_curtain_check
    check (jam_mode <> 'curtain' or (category = 'directional' and type = 'long'))
);

create index if not exists workflow_reb_far_name_idx on public.workflow_reb_far(lower(name));
create index if not exists workflow_reb_far_serial_idx on public.workflow_reb_far(lower(serial_number));
create index if not exists workflow_reb_far_variant_idx on public.workflow_reb_far(variant);
create index if not exists workflow_reb_far_type_idx on public.workflow_reb_far(type);
create index if not exists workflow_reb_far_category_idx on public.workflow_reb_far(category);
create index if not exists workflow_reb_far_jam_mode_idx on public.workflow_reb_far(jam_mode);
-- Засіб з назвою й номером — один на обліку; "Б/Н" (без номера) — виняток
create unique index if not exists workflow_reb_far_name_serial_key
  on public.workflow_reb_far (lower(btrim(name)), lower(btrim(serial_number)))
  where lower(btrim(serial_number)) <> 'б/н';

drop trigger if exists workflow_reb_far_set_updated_at on public.workflow_reb_far;
create trigger workflow_reb_far_set_updated_at
before update on public.workflow_reb_far
for each row execute function public.set_updated_at();

alter table public.workflow_reb_far enable row level security;

drop policy if exists "reb_far_select_authenticated" on public.workflow_reb_far;
drop policy if exists "reb_far_insert_operator_admin" on public.workflow_reb_far;
drop policy if exists "reb_far_update_operator_admin" on public.workflow_reb_far;
drop policy if exists "reb_far_delete_admin" on public.workflow_reb_far;

create policy "reb_far_select_authenticated"
on public.workflow_reb_far for select
to authenticated
using (true);

create policy "reb_far_insert_operator_admin"
on public.workflow_reb_far for insert
to authenticated
with check (
  created_by = auth.uid()
  and public.get_my_role() in ('admin', 'operator')
);

create policy "reb_far_update_operator_admin"
on public.workflow_reb_far for update
to authenticated
using (public.get_my_role() in ('admin', 'operator'))
with check (public.get_my_role() in ('admin', 'operator'));

create policy "reb_far_delete_admin"
on public.workflow_reb_far for delete
to authenticated
using (public.get_my_role() = 'admin');

-- Після створення першого користувача призначте адміністратора:
-- update public.profiles set role = 'admin' where email = 'your@email.com';

-- Після схеми виконайте sql/supabase-harden-security.sql, sql/supabase-harden-v2.5.sql, sql/supabase-require-mfa.sql, sql/supabase-add-senior-role.sql, sql/supabase-add-senior-ack.sql і sql/supabase-add-messages.sql (повідомлення між адмінами), sql/supabase-add-login-history.sql і sql/supabase-fix-login-history.sql (історія входів) — права й функції закриваються там.
