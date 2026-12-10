-- WITAFARMA | Conferência Mensal - Centro Cirúrgico
-- Migration 009: dados isolados do novo módulo; não altera tabelas existentes.
-- Compatível com o login legado do WITAFARMA (pp_users), sem exigir Supabase Auth.

create table if not exists public.pp_monthly_stock_employees (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.pp_monthly_stock_items (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.pp_monthly_stock_periods (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.pp_monthly_stock_employees enable row level security;
alter table public.pp_monthly_stock_items enable row level security;
alter table public.pp_monthly_stock_periods enable row level security;

revoke all on table public.pp_monthly_stock_employees, public.pp_monthly_stock_items, public.pp_monthly_stock_periods from public;
grant select, insert, update, delete on public.pp_monthly_stock_employees, public.pp_monthly_stock_items, public.pp_monthly_stock_periods to anon, authenticated;

drop policy if exists pp_monthly_stock_employees_legacy on public.pp_monthly_stock_employees;
create policy pp_monthly_stock_employees_legacy on public.pp_monthly_stock_employees for all to anon, authenticated using (true) with check (true);
drop policy if exists pp_monthly_stock_items_legacy on public.pp_monthly_stock_items;
create policy pp_monthly_stock_items_legacy on public.pp_monthly_stock_items for all to anon, authenticated using (true) with check (true);
drop policy if exists pp_monthly_stock_periods_legacy on public.pp_monthly_stock_periods;
create policy pp_monthly_stock_periods_legacy on public.pp_monthly_stock_periods for all to anon, authenticated using (true) with check (true);

create index if not exists pp_monthly_stock_periods_updated_idx on public.pp_monthly_stock_periods(updated_at desc);
