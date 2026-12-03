-- WITAFARMA - Persistencia da Auditoria Farmaceutica
-- Compatibilidade com o login local ja existente no App.jsx.
-- O frontend usa a chave publica do Supabase e controla o acesso ao modulo
-- pelo perfil carregado no login atual. Este modelo NAO equivale a identidade
-- autenticada no banco; nao armazenar dados pessoais sensiveis nesta tabela.

create table if not exists public.pp_pharmacy_audit_state (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.pp_pharmacy_audit_state enable row level security;

revoke all on table public.pp_pharmacy_audit_state from public;
grant select, insert, update, delete on table public.pp_pharmacy_audit_state to anon, authenticated;

drop policy if exists pp_pharmacy_audit_state_legacy_login on public.pp_pharmacy_audit_state;
create policy pp_pharmacy_audit_state_legacy_login
on public.pp_pharmacy_audit_state
for all
to anon, authenticated
using (true)
with check (true);

create index if not exists pp_pharmacy_audit_state_updated_idx
on public.pp_pharmacy_audit_state(updated_at desc);
