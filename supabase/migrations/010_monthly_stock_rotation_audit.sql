-- WITAFARMA | Conferência Mensal CCO
-- Migration 010: cursor persistente de rodízio e trilha de auditoria.
-- Mantém o formato legado JSONB das tabelas do módulo.

create table if not exists public.pp_monthly_stock_rotation (
  id text primary key check (id = 'global'),
  last_employee_id text,
  last_employee_name text,
  updated_at timestamptz not null default now()
);
insert into public.pp_monthly_stock_rotation (id)
values ('global')
on conflict (id) do nothing;

create table if not exists public.pp_monthly_stock_audit (
  id text primary key,
  period_id text not null,
  event_type text not null,
  actor_user_id text,
  actor_name text,
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists pp_monthly_stock_audit_period_idx
  on public.pp_monthly_stock_audit(period_id, created_at desc);

alter table public.pp_monthly_stock_rotation enable row level security;
alter table public.pp_monthly_stock_audit enable row level security;

-- Compatibilidade temporária com o modelo legado. A revisão de autorização
-- será feita junto da migração do login para autenticação verificável no servidor.
revoke all on public.pp_monthly_stock_rotation, public.pp_monthly_stock_audit from public;
grant select, insert, update, delete on public.pp_monthly_stock_rotation, public.pp_monthly_stock_audit to anon, authenticated;
drop policy if exists pp_monthly_stock_rotation_legacy on public.pp_monthly_stock_rotation;
create policy pp_monthly_stock_rotation_legacy on public.pp_monthly_stock_rotation
  for all to anon, authenticated using (true) with check (true);
drop policy if exists pp_monthly_stock_audit_legacy on public.pp_monthly_stock_audit;
create policy pp_monthly_stock_audit_legacy on public.pp_monthly_stock_audit
  for all to anon, authenticated using (true) with check (true);

-- Migra o cursor para o último responsável já escalado antes desta migration.
update public.pp_monthly_stock_rotation r
set last_employee_id = p.data->>'employeeId',
    last_employee_name = p.data->>'employeeName',
    updated_at = now()
from (
  select data
  from public.pp_monthly_stock_periods
  order by (data->>'plannedStart') desc
  limit 1
) p
where r.id = 'global'
  and r.last_employee_id is null;

create or replace function public.pp_monthly_stock_plan_period(p_period_start date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing jsonb;
  v_due date := p_period_start + 6;
  v_last_id text;
  v_last_name text;
  v_employee record;
  v_period jsonb;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if p_period_start is null or extract(dow from p_period_start) <> 0 then
    raise exception 'A data inicial deve ser um domingo.';
  end if;

  perform 1 from pp_monthly_stock_rotation where id = 'global' for update;
  if not found then
    insert into pp_monthly_stock_rotation(id) values ('global')
    on conflict (id) do nothing;
    perform 1 from pp_monthly_stock_rotation where id = 'global' for update;
  end if;

  select data into v_existing
  from pp_monthly_stock_periods
  where id = p_period_start::text;

  if v_existing is not null then
    return v_existing;
  end if;

  select last_employee_id, last_employee_name
    into v_last_id, v_last_name
  from pp_monthly_stock_rotation
  where id = 'global';

  select e.id, e.data
    into v_employee
  from pp_monthly_stock_employees e
  where coalesce(e.data->>'active','true') <> 'false'
    and not exists (
      select 1
      from jsonb_array_elements(coalesce(e.data->'unavailable','[]'::jsonb)) u
      where coalesce(u->>'start','9999-12-31')::date <= v_due
        and coalesce(u->>'end','0001-01-01')::date >= p_period_start
    )
  order by
    case
      when v_last_name is null then 0
      when lower(coalesce(e.data->>'name','')) > lower(v_last_name) then 0
      else 1
    end,
    lower(coalesce(e.data->>'name','')),
    e.id
  limit 1;

  if v_employee.id is null then
    return null;
  end if;

  v_period := jsonb_build_object(
    'id', p_period_start::text,
    'plannedStart', p_period_start::text,
    'actualStart', null,
    'dueDate', v_due::text,
    'employeeId', v_employee.id,
    'employeeName', v_employee.data->>'name',
    'status', case when p_period_start <= v_today then 'assigned' else 'scheduled' end,
    'startedAt', null,
    'submittedAt', null,
    'signature', null,
    'entries', '{}'::jsonb,
    'createdAt', now(),
    'rotationCursorVersion', 1
  );

  insert into pp_monthly_stock_periods(id, data, updated_at)
  values (p_period_start::text, v_period, now())
  on conflict (id) do nothing;

  select data into v_period
  from pp_monthly_stock_periods
  where id = p_period_start::text;

  update pp_monthly_stock_rotation
  set last_employee_id = v_period->>'employeeId',
      last_employee_name = v_period->>'employeeName',
      updated_at = now()
  where id = 'global';

  return v_period;
end;
$$;

revoke all on function public.pp_monthly_stock_plan_period(date) from public;
grant execute on function public.pp_monthly_stock_plan_period(date) to anon, authenticated;
