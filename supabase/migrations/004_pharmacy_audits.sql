-- WITAFARMA - Auditoria Farmaceutica
-- Estrutura isolada: nao altera tabelas nem fluxos da Passagem de Plantao ou do Caderno de Perdas.
-- Depende da estrutura profiles/current_user_role criada em 001_initial_schema.sql.
-- A aplicacao so deve usar estas tabelas depois que o login unico estiver integrado ao Supabase Auth.

create or replace function public.can_manage_pharmacy_audits()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.current_user_role() in ('admin','pharmacist'), false);
$$;

revoke all on function public.can_manage_pharmacy_audits() from public, anon;
grant execute on function public.can_manage_pharmacy_audits() to authenticated;

create table if not exists public.pharmacy_audit_modalities (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text not null default '',
  frequency_months integer not null default 1 check (frequency_months between 1 and 36),
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pharmacy_audit_assets (
  id uuid primary key default gen_random_uuid(),
  modality_id uuid not null references public.pharmacy_audit_modalities(id) on delete restrict,
  sector text not null,
  name text not null,
  asset_code text not null default '',
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pharmacy_audit_assets_modality_idx
  on public.pharmacy_audit_assets(modality_id, active, sector, name);

create table if not exists public.pharmacy_audit_checklist_versions (
  id uuid primary key default gen_random_uuid(),
  modality_id uuid not null references public.pharmacy_audit_modalities(id) on delete restrict,
  version_number integer not null check (version_number > 0),
  active boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique(modality_id, version_number)
);
create unique index if not exists pharmacy_audit_one_active_checklist_version
  on public.pharmacy_audit_checklist_versions(modality_id) where active = true;

create table if not exists public.pharmacy_audit_checklist_items (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.pharmacy_audit_checklist_versions(id) on delete restrict,
  code text not null default '',
  category text not null default 'Geral',
  prompt text not null,
  response_type text not null default 'conformity'
    check (response_type in ('conformity','text','number','select','boolean')),
  required boolean not null default true,
  options jsonb not null default '[]'::jsonb,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists pharmacy_audit_checklist_items_order_idx
  on public.pharmacy_audit_checklist_items(version_id, sort_order);

create table if not exists public.pharmacy_audit_records (
  id uuid primary key default gen_random_uuid(),
  modality_id uuid not null references public.pharmacy_audit_modalities(id) on delete restrict,
  asset_id uuid references public.pharmacy_audit_assets(id) on delete set null,
  checklist_version_id uuid references public.pharmacy_audit_checklist_versions(id) on delete set null,
  audit_date date not null,
  month_ref date not null,
  audit_time time,
  sector_snapshot text not null,
  asset_name_snapshot text not null,
  asset_code_snapshot text not null default '',
  seal_previous text not null default '',
  seal_new text not null default '',
  nurse_name text not null default '',
  pharmacist_id uuid references public.profiles(id) on delete set null,
  pharmacist_name_snapshot text not null,
  expired_items_removed text not null default '',
  findings_summary text not null default '',
  conclusion text not null check (conclusion in ('Aprovado','Aprovado com ressalvas','Reprovado')),
  conclusion_notes text not null default '',
  checklist_snapshot jsonb not null,
  answers jsonb not null,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  finalized_at timestamptz not null default now(),
  constraint pharmacy_audit_month_ref_first_day
    check (month_ref = date_trunc('month', month_ref)::date),
  constraint pharmacy_audit_answers_array check (jsonb_typeof(answers) = 'array'),
  constraint pharmacy_audit_checklist_snapshot_array check (jsonb_typeof(checklist_snapshot) = 'array')
);
create index if not exists pharmacy_audit_records_month_idx
  on public.pharmacy_audit_records(month_ref, modality_id, audit_date desc);
create index if not exists pharmacy_audit_records_asset_idx
  on public.pharmacy_audit_records(asset_id, audit_date desc);

-- Trilha append-only: registros finalizados nao podem ser apagados pelo cliente.
create table if not exists public.pharmacy_audit_history (
  id bigint generated always as identity primary key,
  record_id uuid not null references public.pharmacy_audit_records(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists pharmacy_audit_history_record_idx
  on public.pharmacy_audit_history(record_id, created_at desc);

create or replace function public.log_pharmacy_audit_creation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.pharmacy_audit_history(record_id, actor_id, event_type, details)
  values (
    new.id,
    coalesce(auth.uid(), new.created_by),
    'audit_finalized',
    jsonb_build_object(
      'modality_id', new.modality_id,
      'asset_id', new.asset_id,
      'audit_date', new.audit_date,
      'month_ref', new.month_ref,
      'conclusion', new.conclusion
    )
  );
  return new;
end;
$$;

drop trigger if exists pharmacy_audit_records_log_insert on public.pharmacy_audit_records;
create trigger pharmacy_audit_records_log_insert
after insert on public.pharmacy_audit_records
for each row execute function public.log_pharmacy_audit_creation();

-- Todas as tabelas novas ficam protegidas no banco, nao apenas pela interface.
alter table public.pharmacy_audit_modalities enable row level security;
alter table public.pharmacy_audit_assets enable row level security;
alter table public.pharmacy_audit_checklist_versions enable row level security;
alter table public.pharmacy_audit_checklist_items enable row level security;
alter table public.pharmacy_audit_records enable row level security;
alter table public.pharmacy_audit_history enable row level security;

drop policy if exists pharmacy_audit_modalities_pharmacist_all on public.pharmacy_audit_modalities;
create policy pharmacy_audit_modalities_pharmacist_all
on public.pharmacy_audit_modalities for all to authenticated
using (public.can_manage_pharmacy_audits())
with check (public.can_manage_pharmacy_audits());

drop policy if exists pharmacy_audit_assets_pharmacist_all on public.pharmacy_audit_assets;
create policy pharmacy_audit_assets_pharmacist_all
on public.pharmacy_audit_assets for all to authenticated
using (public.can_manage_pharmacy_audits())
with check (public.can_manage_pharmacy_audits());

drop policy if exists pharmacy_audit_checklist_versions_pharmacist_all on public.pharmacy_audit_checklist_versions;
create policy pharmacy_audit_checklist_versions_pharmacist_all
on public.pharmacy_audit_checklist_versions for all to authenticated
using (public.can_manage_pharmacy_audits())
with check (public.can_manage_pharmacy_audits());

drop policy if exists pharmacy_audit_checklist_items_pharmacist_all on public.pharmacy_audit_checklist_items;
create policy pharmacy_audit_checklist_items_pharmacist_all
on public.pharmacy_audit_checklist_items for all to authenticated
using (public.can_manage_pharmacy_audits())
with check (public.can_manage_pharmacy_audits());

drop policy if exists pharmacy_audit_records_read_pharmacist on public.pharmacy_audit_records;
create policy pharmacy_audit_records_read_pharmacist
on public.pharmacy_audit_records for select to authenticated
using (public.can_manage_pharmacy_audits());

drop policy if exists pharmacy_audit_records_insert_pharmacist on public.pharmacy_audit_records;
create policy pharmacy_audit_records_insert_pharmacist
on public.pharmacy_audit_records for insert to authenticated
with check (
  public.can_manage_pharmacy_audits()
  and created_by = auth.uid()
  and pharmacist_id = auth.uid()
);

drop policy if exists pharmacy_audit_history_read_pharmacist on public.pharmacy_audit_history;
create policy pharmacy_audit_history_read_pharmacist
on public.pharmacy_audit_history for select to authenticated
using (public.can_manage_pharmacy_audits());

-- Sem policies de UPDATE/DELETE para auditorias finalizadas e eventos historicos.
-- Mudancas de checklist sao versionadas; auditorias antigas guardam snapshots proprios.

drop trigger if exists pharmacy_audit_modalities_updated_at on public.pharmacy_audit_modalities;
create trigger pharmacy_audit_modalities_updated_at before update on public.pharmacy_audit_modalities
for each row execute function public.set_updated_at();
drop trigger if exists pharmacy_audit_assets_updated_at on public.pharmacy_audit_assets;
create trigger pharmacy_audit_assets_updated_at before update on public.pharmacy_audit_assets
for each row execute function public.set_updated_at();

do $$
begin
  alter publication supabase_realtime add table public.pharmacy_audit_modalities;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.pharmacy_audit_assets;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.pharmacy_audit_checklist_versions;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.pharmacy_audit_checklist_items;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.pharmacy_audit_records;
exception when duplicate_object then null; when undefined_object then null;
end $$;


-- Permissoes explicitas para a API REST do Supabase.
-- O RLS continua sendo a barreira de autorizacao; anon nao recebe acesso.
revoke all on table
  public.pharmacy_audit_modalities,
  public.pharmacy_audit_assets,
  public.pharmacy_audit_checklist_versions,
  public.pharmacy_audit_checklist_items,
  public.pharmacy_audit_records,
  public.pharmacy_audit_history
from anon;

grant select, insert, update, delete on
  public.pharmacy_audit_modalities,
  public.pharmacy_audit_assets,
  public.pharmacy_audit_checklist_versions,
  public.pharmacy_audit_checklist_items
to authenticated;

grant select, insert on public.pharmacy_audit_records to authenticated;
grant select on public.pharmacy_audit_history to authenticated;

-- A trilha historica tambem fica disponivel no Realtime para atualizacao do painel.
do $$
begin
  alter publication supabase_realtime add table public.pharmacy_audit_history;
exception when duplicate_object then null; when undefined_object then null;
end $$;
