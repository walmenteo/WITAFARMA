-- WITAFARMA - Gestao de Validades
-- Migration 006: lotes, movimentacoes, alertas e minimizacao individual.
-- Compatibilidade com o login legado do WITAFARMA (sem Supabase Auth).
-- A identificacao do operador e enviada pelo frontend, seguindo o modelo atual
-- do sistema; nao equivale a autenticacao forte no banco.

create extension if not exists pgcrypto;

create table if not exists public.validity_lots (
  id uuid primary key default gen_random_uuid(),
  pharmacy text not null check (pharmacy in ('central', 'surgery')),
  product_name text not null,
  product_type text not null default 'Medicamento',
  batch_number text not null,
  expiry_date date not null,
  unit_label text not null default 'Unidades',
  current_quantity numeric(14,3) not null default 0 check (current_quantity >= 0),
  status text not null default 'active' check (status in ('active', 'closed')),
  created_by_id text not null,
  created_by_name text not null,
  created_by_role text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists validity_lots_active_identity_uidx
on public.validity_lots (
  pharmacy,
  lower(btrim(product_name)),
  lower(btrim(batch_number))
)
where status = 'active';

create index if not exists validity_lots_expiry_idx
on public.validity_lots (pharmacy, expiry_date)
where status = 'active';

create table if not exists public.validity_movements (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.validity_lots(id),
  movement_type text not null check (movement_type in ('initial', 'addition', 'withdrawal')),
  quantity numeric(14,3) not null check (quantity > 0),
  reason text not null default '',
  notes text not null default '',
  actor_id text not null,
  actor_name text not null,
  actor_role text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists validity_movements_lot_date_idx
on public.validity_movements (lot_id, created_at desc);

create table if not exists public.validity_alert_settings (
  id smallint primary key default 1 check (id = 1),
  green_days integer not null default 60 check (green_days > 0),
  yellow_days integer not null default 30 check (yellow_days >= 0 and yellow_days < green_days),
  updated_by_id text,
  updated_by_name text,
  updated_at timestamptz not null default now()
);

insert into public.validity_alert_settings (id, green_days, yellow_days)
values (1, 60, 30)
on conflict (id) do nothing;

create table if not exists public.validity_alert_dismissals (
  user_id text not null,
  lot_id uuid not null references public.validity_lots(id) on delete cascade,
  dismissed_level text not null default 'green' check (dismissed_level in ('green', 'yellow', 'orange')),
  dismissed_at timestamptz not null default now(),
  primary key (user_id, lot_id)
);

alter table public.validity_lots enable row level security;
alter table public.validity_movements enable row level security;
alter table public.validity_alert_settings enable row level security;
alter table public.validity_alert_dismissals enable row level security;

revoke all on public.validity_lots from anon, authenticated;
revoke all on public.validity_movements from anon, authenticated;
revoke all on public.validity_alert_settings from anon, authenticated;
grant select on public.validity_lots to anon, authenticated;
grant select on public.validity_movements to anon, authenticated;
grant select on public.validity_alert_settings to anon, authenticated;
grant select, insert, update, delete on public.validity_alert_dismissals to anon, authenticated;

drop policy if exists validity_lots_read on public.validity_lots;
create policy validity_lots_read on public.validity_lots
for select to anon, authenticated using (true);

drop policy if exists validity_movements_read on public.validity_movements;
create policy validity_movements_read on public.validity_movements
for select to anon, authenticated using (true);

drop policy if exists validity_settings_read on public.validity_alert_settings;
create policy validity_settings_read on public.validity_alert_settings
for select to anon, authenticated using (true);

drop policy if exists validity_dismissals_read on public.validity_alert_dismissals;
create policy validity_dismissals_read on public.validity_alert_dismissals
for select to anon, authenticated using (true);

drop policy if exists validity_dismissals_insert on public.validity_alert_dismissals;
create policy validity_dismissals_insert on public.validity_alert_dismissals
for insert to anon, authenticated with check (true);

drop policy if exists validity_dismissals_delete on public.validity_alert_dismissals;
create policy validity_dismissals_delete on public.validity_alert_dismissals
for delete to anon, authenticated using (true);

drop policy if exists validity_dismissals_update on public.validity_alert_dismissals;
create policy validity_dismissals_update on public.validity_alert_dismissals
for update to anon, authenticated using (true) with check (true);

-- Cria um lote. Se ja existir o mesmo produto + lote + validade na mesma
-- farmacia, retorna o registro existente sem somar quantidade automaticamente.
create or replace function public.validity_create_lot(
  p_pharmacy text,
  p_product_name text,
  p_product_type text,
  p_batch_number text,
  p_expiry_date date,
  p_quantity numeric,
  p_unit_label text,
  p_actor_id text,
  p_actor_name text,
  p_actor_role text default ''
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot public.validity_lots%rowtype;
  v_lock_key text;
begin
  if p_pharmacy not in ('central', 'surgery') then
    raise exception 'Farmacia invalida.';
  end if;
  if nullif(btrim(p_product_name), '') is null or nullif(btrim(p_batch_number), '') is null then
    raise exception 'Medicamento/material e lote sao obrigatorios.';
  end if;
  if p_expiry_date is null or p_quantity is null or p_quantity <= 0 then
    raise exception 'Validade e quantidade positiva sao obrigatorias.';
  end if;
  if nullif(btrim(p_actor_id), '') is null or nullif(btrim(p_actor_name), '') is null then
    raise exception 'Nao foi possivel identificar o responsavel.';
  end if;

  v_lock_key := concat_ws('|', p_pharmacy, lower(btrim(p_product_name)), lower(btrim(p_batch_number)), p_expiry_date::text);
  perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));

  select * into v_lot
  from public.validity_lots
  where status = 'active'
    and pharmacy = p_pharmacy
    and lower(btrim(product_name)) = lower(btrim(p_product_name))
    and lower(btrim(batch_number)) = lower(btrim(p_batch_number))
  limit 1
  for update;

  if found then
    return jsonb_build_object(
      'duplicate', true,
      'expiry_mismatch', v_lot.expiry_date <> p_expiry_date,
      'existing_expiry_date', v_lot.expiry_date,
      'lot_id', v_lot.id,
      'current_quantity', v_lot.current_quantity,
      'unit_label', v_lot.unit_label
    );
  end if;

  insert into public.validity_lots (
    pharmacy, product_name, product_type, batch_number, expiry_date,
    unit_label, current_quantity, created_by_id, created_by_name, created_by_role
  ) values (
    p_pharmacy, btrim(p_product_name), coalesce(nullif(btrim(p_product_type), ''), 'Medicamento'),
    btrim(p_batch_number), p_expiry_date, coalesce(nullif(btrim(p_unit_label), ''), 'Unidades'),
    p_quantity, p_actor_id, btrim(p_actor_name), coalesce(p_actor_role, '')
  )
  returning * into v_lot;

  insert into public.validity_movements (
    lot_id, movement_type, quantity, reason, actor_id, actor_name, actor_role
  ) values (
    v_lot.id, 'initial', p_quantity, 'Cadastro inicial do lote',
    p_actor_id, btrim(p_actor_name), coalesce(p_actor_role, '')
  );

  return jsonb_build_object(
    'duplicate', false,
    'lot_id', v_lot.id,
    'current_quantity', v_lot.current_quantity,
    'unit_label', v_lot.unit_label
  );
end;
$$;

-- Adiciona quantidade ao lote mantendo o operador e a movimentacao separados.
create or replace function public.validity_add_quantity(
  p_lot_id uuid,
  p_quantity numeric,
  p_actor_id text,
  p_actor_name text,
  p_actor_role text default '',
  p_notes text default ''
) returns public.validity_lots
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot public.validity_lots%rowtype;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Informe uma quantidade maior que zero.';
  end if;
  if nullif(btrim(p_actor_id), '') is null or nullif(btrim(p_actor_name), '') is null then
    raise exception 'Nao foi possivel identificar o responsavel.';
  end if;

  select * into v_lot from public.validity_lots where id = p_lot_id for update;
  if not found or v_lot.status <> 'active' then
    raise exception 'Lote nao encontrado ou encerrado.';
  end if;

  update public.validity_lots
  set current_quantity = current_quantity + p_quantity, updated_at = now()
  where id = p_lot_id
  returning * into v_lot;

  insert into public.validity_movements (
    lot_id, movement_type, quantity, reason, notes, actor_id, actor_name, actor_role
  ) values (
    p_lot_id, 'addition', p_quantity, 'Adicao de quantidade', coalesce(p_notes, ''),
    p_actor_id, btrim(p_actor_name), coalesce(p_actor_role, '')
  );
  return v_lot;
end;
$$;

-- Retira quantidade de forma atomica. Saldo zero encerra o lote e o alerta.
create or replace function public.validity_withdraw_quantity(
  p_lot_id uuid,
  p_quantity numeric,
  p_reason text,
  p_actor_id text,
  p_actor_name text,
  p_actor_role text default '',
  p_notes text default ''
) returns public.validity_lots
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot public.validity_lots%rowtype;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Informe uma quantidade maior que zero.';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Informe o motivo da retirada.';
  end if;
  if nullif(btrim(p_actor_id), '') is null or nullif(btrim(p_actor_name), '') is null then
    raise exception 'Nao foi possivel identificar o responsavel.';
  end if;

  select * into v_lot from public.validity_lots where id = p_lot_id for update;
  if not found or v_lot.status <> 'active' then
    raise exception 'Lote nao encontrado ou encerrado.';
  end if;
  if p_quantity > v_lot.current_quantity then
    raise exception 'Quantidade solicitada maior que o saldo disponivel (%).', v_lot.current_quantity;
  end if;

  update public.validity_lots
  set current_quantity = current_quantity - p_quantity,
      status = case when current_quantity - p_quantity = 0 then 'closed' else status end,
      updated_at = now()
  where id = p_lot_id
  returning * into v_lot;

  insert into public.validity_movements (
    lot_id, movement_type, quantity, reason, notes, actor_id, actor_name, actor_role
  ) values (
    p_lot_id, 'withdrawal', p_quantity, btrim(p_reason), coalesce(p_notes, ''),
    p_actor_id, btrim(p_actor_name), coalesce(p_actor_role, '')
  );
  return v_lot;
end;
$$;

-- Prazos globais configurados por farmacêutico/administrador no frontend.
create or replace function public.validity_set_alert_thresholds(
  p_green_days integer,
  p_yellow_days integer,
  p_actor_id text,
  p_actor_name text,
  p_actor_role text
) returns public.validity_alert_settings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.validity_alert_settings%rowtype;
begin
  if lower(coalesce(p_actor_role, '')) not in ('admin', 'pharmacist', 'farmaceutico') then
    raise exception 'Somente farmacêuticos ou administradores podem alterar os prazos.';
  end if;
  if p_green_days is null or p_yellow_days is null or p_green_days <= p_yellow_days or p_yellow_days < 0 then
    raise exception 'O prazo verde deve ser maior que o amarelo, e o amarelo nao pode ser negativo.';
  end if;

  insert into public.validity_alert_settings (
    id, green_days, yellow_days, updated_by_id, updated_by_name, updated_at
  ) values (
    1, p_green_days, p_yellow_days, p_actor_id, p_actor_name, now()
  )
  on conflict (id) do update set
    green_days = excluded.green_days,
    yellow_days = excluded.yellow_days,
    updated_by_id = excluded.updated_by_id,
    updated_by_name = excluded.updated_by_name,
    updated_at = now()
  returning * into v_settings;
  return v_settings;
end;
$$;

revoke all on function public.validity_create_lot(text,text,text,text,date,numeric,text,text,text,text) from public;
revoke all on function public.validity_add_quantity(uuid,numeric,text,text,text,text) from public;
revoke all on function public.validity_withdraw_quantity(uuid,numeric,text,text,text,text,text) from public;
revoke all on function public.validity_set_alert_thresholds(integer,integer,text,text,text) from public;

grant execute on function public.validity_create_lot(text,text,text,text,date,numeric,text,text,text,text) to anon, authenticated;
grant execute on function public.validity_add_quantity(uuid,numeric,text,text,text,text) to anon, authenticated;
grant execute on function public.validity_withdraw_quantity(uuid,numeric,text,text,text,text,text) to anon, authenticated;
grant execute on function public.validity_set_alert_thresholds(integer,integer,text,text,text) to anon, authenticated;
