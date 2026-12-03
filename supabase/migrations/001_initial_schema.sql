-- Passagem de Plantão - Farmácia Hospitalar
-- Execute no SQL Editor de um projeto Supabase novo.
-- Este script cria a estrutura inicial com RLS e trilha de auditoria.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null default 'assistant' check (role in ('admin','pharmacist','assistant')),
  active boolean not null default true,
  allowed_units text[] not null default array['surgery','central']::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_allowed_units_check check (
    allowed_units <@ array['surgery','central']::text[] and cardinality(allowed_units) > 0
  )
);

create table if not exists public.user_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  last_unit text check (last_unit in ('surgery','central')),
  updated_at timestamptz not null default now()
);

create table if not exists public.passages (
  id uuid primary key default gen_random_uuid(),
  unit text not null check (unit in ('surgery','central')),
  work_date date not null default current_date,
  shift text not null check (shift in ('diurno','noturno')),
  status text not null default 'draft' check (status in ('draft','pending','received')),
  request_items jsonb not null default '[]'::jsonb,
  stock_data jsonb not null default '{}'::jsonb,
  answers jsonb not null default '{}'::jsonb,
  notes text not null default '',
  summary text,
  created_by uuid not null references public.profiles(id),
  signed_by uuid references public.profiles(id),
  signed_at timestamptz,
  received_by uuid references public.profiles(id),
  received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint passage_signature_consistency check (
    (status = 'draft' and signed_by is null and signed_at is null and received_by is null and received_at is null)
    or (status = 'pending' and signed_by is not null and signed_at is not null and received_by is null and received_at is null)
    or (status = 'received' and signed_by is not null and signed_at is not null and received_by is not null and received_at is not null)
  )
);

create table if not exists public.passage_comments (
  id uuid primary key default gen_random_uuid(),
  passage_id uuid not null references public.passages(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now()
);

create table if not exists public.stock_sections (
  id text primary key,
  scope text not null check (scope in ('surgery','central','both')),
  title text not null,
  config jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

create table if not exists public.complementary_questions (
  id text primary key,
  scope text not null check (scope in ('surgery','central','both')),
  title text not null,
  config jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

-- passage_id deliberately has no FK: audit records must survive administrative deletion.
create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  passage_id uuid,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.alert_dismissals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  unit text not null check (unit in ('surgery','central')),
  alert_key text not null,
  dismissed_at timestamptz not null default now(),
  unique(user_id, unit, alert_key)
);

create index if not exists passages_unit_date_idx on public.passages(unit, work_date desc, created_at desc);
create index if not exists passages_status_idx on public.passages(unit, status, updated_at desc);
create index if not exists passage_comments_passage_idx on public.passage_comments(passage_id, created_at);
create index if not exists audit_events_created_idx on public.audit_events(created_at desc);

create or replace function public.current_user_role()
returns text language sql stable security definer set search_path = public
as $$ select role from public.profiles where id = auth.uid() and active = true $$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(public.current_user_role() = 'admin', false) $$;

create or replace function public.can_access_unit(p_unit text)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.allowed_units @> array[p_unit]::text[]
  );
$$;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;

create or replace function public.audit_passage_delete()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.audit_events(passage_id, actor_id, event_type, details)
  values (old.id, auth.uid(), 'passage_deleted', jsonb_build_object(
    'unit', old.unit, 'work_date', old.work_date, 'shift', old.shift,
    'status', old.status, 'created_by', old.created_by,
    'signed_by', old.signed_by, 'received_by', old.received_by
  ));
  return old;
end;
$$;

create or replace function public.admin_clear_passages(p_unit text default null)
returns integer language plpgsql security definer set search_path = public
as $$
declare deleted_count integer;
begin
  if not public.is_admin() then
    raise exception 'Apenas o administrador pode excluir históricos.' using errcode = '42501';
  end if;
  if p_unit is not null and p_unit not in ('surgery','central') then
    raise exception 'Unidade inválida.';
  end if;
  select count(*) into deleted_count from public.passages where p_unit is null or unit = p_unit;
  insert into public.audit_events(actor_id, event_type, details)
  values (auth.uid(), 'admin_bulk_delete_requested', jsonb_build_object('unit',p_unit,'records_count',deleted_count));
  delete from public.passages where p_unit is null or unit = p_unit;
  return deleted_count;
end;
$$;

-- Admin-only profile management. Users can read their own profile.
alter table public.profiles enable row level security;
alter table public.user_preferences enable row level security;
alter table public.passages enable row level security;
alter table public.passage_comments enable row level security;
alter table public.stock_sections enable row level security;
alter table public.complementary_questions enable row level security;
alter table public.audit_events enable row level security;
alter table public.alert_dismissals enable row level security;

drop policy if exists profiles_read_self_or_admin on public.profiles;
create policy profiles_read_self_or_admin on public.profiles for select to authenticated
using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_admin_update on public.profiles;
create policy profiles_admin_update on public.profiles for update to authenticated
using (public.is_admin()) with check (public.is_admin());
drop policy if exists profiles_admin_insert on public.profiles;
create policy profiles_admin_insert on public.profiles for insert to authenticated
with check (public.is_admin());

drop policy if exists preferences_owner_all on public.user_preferences;
create policy preferences_owner_all on public.user_preferences for all to authenticated
using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists passages_read_unit on public.passages;
create policy passages_read_unit on public.passages for select to authenticated
using (public.can_access_unit(unit));
drop policy if exists passages_insert_self on public.passages;
create policy passages_insert_self on public.passages for insert to authenticated
with check (created_by = auth.uid() and public.can_access_unit(unit));
drop policy if exists passages_update_author_or_pharmacist on public.passages;
create policy passages_update_author_or_pharmacist on public.passages for update to authenticated
using (public.can_access_unit(unit) and (created_by = auth.uid() or public.current_user_role() in ('admin','pharmacist')))
with check (public.can_access_unit(unit) and (created_by = auth.uid() or public.current_user_role() in ('admin','pharmacist')));
drop policy if exists passages_delete_admin_only on public.passages;
create policy passages_delete_admin_only on public.passages for delete to authenticated
using (public.is_admin());

drop policy if exists comments_read_unit on public.passage_comments;
create policy comments_read_unit on public.passage_comments for select to authenticated
using (exists(select 1 from public.passages p where p.id = passage_id and public.can_access_unit(p.unit)));
drop policy if exists comments_insert_self on public.passage_comments;
create policy comments_insert_self on public.passage_comments for insert to authenticated
with check (author_id = auth.uid() and exists(select 1 from public.passages p where p.id = passage_id and public.can_access_unit(p.unit)));
drop policy if exists comments_delete_admin on public.passage_comments;
create policy comments_delete_admin on public.passage_comments for delete to authenticated using (public.is_admin());

drop policy if exists sections_read_authenticated on public.stock_sections;
create policy sections_read_authenticated on public.stock_sections for select to authenticated using (true);
drop policy if exists sections_write_pharmacist on public.stock_sections;
create policy sections_write_pharmacist on public.stock_sections for all to authenticated
using (public.current_user_role() in ('admin','pharmacist'))
with check (public.current_user_role() in ('admin','pharmacist'));
drop policy if exists questions_read_authenticated on public.complementary_questions;
create policy questions_read_authenticated on public.complementary_questions for select to authenticated using (true);
drop policy if exists questions_write_pharmacist on public.complementary_questions;
create policy questions_write_pharmacist on public.complementary_questions for all to authenticated
using (public.current_user_role() in ('admin','pharmacist'))
with check (public.current_user_role() in ('admin','pharmacist'));

drop policy if exists audit_read_admin_pharmacist on public.audit_events;
create policy audit_read_admin_pharmacist on public.audit_events for select to authenticated
using (public.current_user_role() in ('admin','pharmacist'));
-- No client INSERT/UPDATE/DELETE policy: audit events are written by trusted DB functions/triggers.

drop policy if exists dismissals_owner_all on public.alert_dismissals;
create policy dismissals_owner_all on public.alert_dismissals for all to authenticated
using (user_id = auth.uid() and public.can_access_unit(unit))
with check (user_id = auth.uid() and public.can_access_unit(unit));

-- Audit deletion and keep immutable evidence even when a passage is removed.
drop trigger if exists passages_audit_delete on public.passages;
create trigger passages_audit_delete before delete on public.passages
for each row execute function public.audit_passage_delete();
drop trigger if exists passages_updated_at on public.passages;
create trigger passages_updated_at before update on public.passages
for each row execute function public.set_updated_at();
drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at before update on public.profiles
for each row execute function public.set_updated_at();

revoke all on function public.admin_clear_passages(text) from public, anon;
grant execute on function public.admin_clear_passages(text) to authenticated;

-- Realtime publication for shared passage updates.
do $$ begin
  alter publication supabase_realtime add table public.passages;
exception when duplicate_object then null;
when undefined_object then null;
end $$;

-- BOOTSTRAP DO PRIMEIRO ADMIN:
-- 1) Crie o usuário em Authentication > Users (email e senha).
-- 2) Substitua ADMIN_EMAIL_AQUI pelo e-mail exato e execute:
-- insert into public.profiles (id, full_name, role, active, allowed_units)
-- select id, 'Administrador do Sistema', 'admin', true, array['surgery','central']::text[]
-- from auth.users where email = 'ADMIN_EMAIL_AQUI'
-- on conflict (id) do update set role='admin', active=true;
