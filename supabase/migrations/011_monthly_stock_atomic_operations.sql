-- WITAFARMA | Conferência Semanal — Centro Cirúrgico
-- Migration 011: gravações e mudanças de responsável atômicas.
-- Mantém compatibilidade com o modelo legado JSONB e com o login atual.

create or replace function public.pp_monthly_stock_save_period(
  p_period_id text,
  p_expected_employee_id text,
  p_entries jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_data jsonb;
  v_now timestamptz := now();
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_entries jsonb;
  v_item record;
begin
  if p_period_id is null or p_expected_employee_id is null or jsonb_typeof(coalesce(p_entries,'{}'::jsonb)) <> 'object' then
    raise exception 'Dados inválidos para salvar a conferência.';
  end if;

  select data into v_data
  from pp_monthly_stock_periods
  where id = p_period_id
  for update;

  if v_data is null then raise exception 'Conferência não encontrada.'; end if;
  if v_data->>'employeeId' is distinct from p_expected_employee_id then
    raise exception 'A conferência foi reatribuída. Atualize a tela.';
  end if;
  if coalesce(v_data->>'status','') not in ('assigned','in_progress') then
    raise exception 'Esta conferência não aceita mais alterações.';
  end if;

  v_entries := coalesce(v_data->'entries','{}'::jsonb);
  for v_item in select key,value from jsonb_each(coalesce(p_entries,'{}'::jsonb)) loop
    v_entries := jsonb_set(v_entries, array[v_item.key], coalesce(v_entries->v_item.key,'{}'::jsonb) || v_item.value, true);
  end loop;

  v_data := v_data || jsonb_build_object(
    'entries', v_entries,
    'status', 'in_progress',
    'startedAt', case when nullif(v_data->>'startedAt','') is null then to_jsonb(v_now) else v_data->'startedAt' end,
    'actualStart', case when nullif(v_data->>'actualStart','') is null then to_jsonb(v_today::text) else v_data->'actualStart' end,
    'updatedAt', to_jsonb(v_now)
  );

  update pp_monthly_stock_periods
  set data = v_data, updated_at = v_now
  where id = p_period_id;

  return v_data;
end;
$$;

create or replace function public.pp_monthly_stock_submit_period(
  p_period_id text,
  p_expected_employee_id text,
  p_entries jsonb,
  p_user_id text,
  p_user_name text
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_data jsonb;
  v_now timestamptz := now();
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_entries jsonb;
  v_item record;
begin
  if p_period_id is null or p_expected_employee_id is null or jsonb_typeof(coalesce(p_entries,'{}'::jsonb)) <> 'object' then
    raise exception 'Dados inválidos para concluir a conferência.';
  end if;

  select data into v_data
  from pp_monthly_stock_periods
  where id = p_period_id
  for update;

  if v_data is null then raise exception 'Conferência não encontrada.'; end if;
  if v_data->>'employeeId' is distinct from p_expected_employee_id then
    raise exception 'A conferência foi reatribuída. Atualize a tela.';
  end if;
  if coalesce(v_data->>'status','') not in ('assigned','in_progress') then
    raise exception 'Esta conferência já foi finalizada ou interrompida.';
  end if;

  v_entries := coalesce(v_data->'entries','{}'::jsonb);
  for v_item in select key,value from jsonb_each(coalesce(p_entries,'{}'::jsonb)) loop
    v_entries := jsonb_set(v_entries, array[v_item.key], coalesce(v_entries->v_item.key,'{}'::jsonb) || v_item.value, true);
  end loop;
  v_data := v_data || jsonb_build_object('entries',v_entries);
  if exists (
    select 1
    from pp_monthly_stock_items i
    where coalesce(i.data->>'active','true') <> 'false'
      and (
        nullif(btrim(coalesce(v_data->'entries'->i.id->>'physical','')),'') is null
        or nullif(btrim(coalesce(v_data->'entries'->i.id->>'tasy','')),'') is null
        or nullif(btrim(coalesce(v_data->'entries'->i.id->>'caf','')),'') is null
      )
  ) then
    raise exception 'Há itens sem quantidade física, sistema ou CAF. Revise todos os campos.';
  end if;

  v_data := v_data || jsonb_build_object(
    'status','submitted',
    'submittedAt',v_now,
    'updatedAt',v_now,
    'startedAt',case when nullif(v_data->>'startedAt','') is null then to_jsonb(v_now) else v_data->'startedAt' end,
    'actualStart',case when nullif(v_data->>'actualStart','') is null then to_jsonb(v_today::text) else v_data->'actualStart' end,
    'signature',jsonb_build_object(
      'userId',p_user_id,
      'userName',p_user_name,
      'signedAt',v_now,
      'method','button_confirmation'
    )
  );

  update pp_monthly_stock_periods
  set data=v_data, updated_at=v_now
  where id=p_period_id;

  return v_data;
end;
$$;

create or replace function public.pp_monthly_stock_change_responsible(
  p_period_id text,
  p_expected_employee_id text,
  p_reason text,
  p_actor_user_id text,
  p_actor_name text
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_data jsonb;
  v_employee record;
  v_current_name text;
  v_now timestamptz := now();
  v_due date;
  v_start date;
  v_new jsonb;
begin
  if nullif(btrim(p_reason),'') is null then raise exception 'Informe o motivo da troca.'; end if;

  perform 1 from pp_monthly_stock_rotation where id='global' for update;
  if not found then
    insert into pp_monthly_stock_rotation(id) values('global') on conflict(id) do nothing;
    perform 1 from pp_monthly_stock_rotation where id='global' for update;
  end if;

  select data into v_data from pp_monthly_stock_periods where id=p_period_id for update;
  if v_data is null then raise exception 'Conferência não encontrada.'; end if;
  if v_data->>'employeeId' is distinct from p_expected_employee_id then raise exception 'A conferência foi alterada em outra sessão. Atualize a tela.'; end if;
  if coalesce(v_data->>'status','') not in ('assigned','in_progress') then raise exception 'Esta conferência não pode ser reatribuída.'; end if;

  v_start := (v_data->>'plannedStart')::date;
  v_due := coalesce((v_data->>'dueDate')::date,v_start+6);
  v_current_name := coalesce(v_data->>'employeeName','');

  select e.id, e.data into v_employee
  from pp_monthly_stock_employees e
  where e.id <> p_expected_employee_id
    and coalesce(e.data->>'active','true') <> 'false'
    and not exists (
      select 1 from jsonb_array_elements(coalesce(e.data->'unavailable','[]'::jsonb)) u
      where coalesce(u->>'start','9999-12-31')::date <= v_due
        and coalesce(u->>'end','0001-01-01')::date >= (now() at time zone 'America/Sao_Paulo')::date
    )
  order by
    case when lower(coalesce(e.data->>'name','')) > lower(v_current_name) then 0 else 1 end,
    lower(coalesce(e.data->>'name','')), e.id
  limit 1;

  if v_employee.id is null then raise exception 'Não há outro auxiliar ativo e disponível para assumir.'; end if;

  v_new := v_data || jsonb_build_object(
    'employeeId',v_employee.id,
    'employeeName',v_employee.data->>'name',
    'reassignedFrom',p_expected_employee_id,
    'reassignedFromName',v_data->>'employeeName',
    'reassignedAt',v_now,
    'reassignedBy',p_actor_user_id,
    'reassignedByName',p_actor_name,
    'reassignmentReason',btrim(p_reason),
    'updatedAt',v_now
  );

  update pp_monthly_stock_periods set data=v_new, updated_at=v_now where id=p_period_id;

  insert into pp_monthly_stock_audit(id,period_id,event_type,actor_user_id,actor_name,reason,details,created_at)
  values (
    gen_random_uuid()::text,p_period_id,'responsible_change_anticipated',
    p_actor_user_id,p_actor_name,btrim(p_reason),
    jsonb_build_object('previousEmployeeId',p_expected_employee_id,'previousEmployeeName',v_data->>'employeeName',
      'nextEmployeeId',v_employee.id,'nextEmployeeName',v_employee.data->>'name',
      'preservedEntries',coalesce(v_data->'entries','{}'::jsonb)),v_now
  );

  return v_new;
end;
$$;

create or replace function public.pp_monthly_stock_skip_period(
  p_period_id text,
  p_expected_employee_id text,
  p_reason text,
  p_actor_user_id text,
  p_actor_name text
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_current jsonb;
  v_next jsonb;
  v_employee record;
  v_start date;
  v_next_start date;
  v_due date;
  v_current_name text;
  v_now timestamptz := now();
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_next_status text;
begin
  if nullif(btrim(p_reason),'') is null then raise exception 'Informe o motivo para pular a semana.'; end if;

  perform 1 from pp_monthly_stock_rotation where id='global' for update;
  if not found then
    insert into pp_monthly_stock_rotation(id) values('global') on conflict(id) do nothing;
    perform 1 from pp_monthly_stock_rotation where id='global' for update;
  end if;

  select data into v_current from pp_monthly_stock_periods where id=p_period_id for update;
  if v_current is null then raise exception 'Conferência não encontrada.'; end if;
  if v_current->>'employeeId' is distinct from p_expected_employee_id then raise exception 'A conferência foi alterada em outra sessão. Atualize a tela.'; end if;
  if coalesce(v_current->>'status','') not in ('assigned','in_progress') then raise exception 'Esta semana não pode ser pulada.'; end if;

  v_start := (v_current->>'plannedStart')::date;
  v_next_start := v_start + 7;
  v_due := v_next_start + 6;
  v_current_name := coalesce(v_current->>'employeeName','');

  select data into v_next from pp_monthly_stock_periods where id=v_next_start::text for update;
  if v_next is not null and coalesce(v_next->>'status','') not in ('scheduled','assigned') then
    raise exception 'A próxima semana já foi iniciada. Não é seguro substituí-la.';
  end if;

  select e.id,e.data into v_employee
  from pp_monthly_stock_employees e
  where e.id <> p_expected_employee_id
    and coalesce(e.data->>'active','true') <> 'false'
    and not exists (
      select 1 from jsonb_array_elements(coalesce(e.data->'unavailable','[]'::jsonb)) u
      where coalesce(u->>'start','9999-12-31')::date <= v_due
        and coalesce(u->>'end','0001-01-01')::date >= v_next_start
    )
  order by
    case when lower(coalesce(e.data->>'name','')) > lower(v_current_name) then 0 else 1 end,
    lower(coalesce(e.data->>'name','')), e.id
  limit 1;
  if v_employee.id is null then raise exception 'Não há outro auxiliar ativo e disponível para assumir a próxima semana.'; end if;

  v_current := v_current || jsonb_build_object(
    'status','skipped','skippedAt',v_now,'skippedBy',p_actor_user_id,
    'skippedByName',p_actor_name,'skipReason',btrim(p_reason),'updatedAt',v_now
  );
  update pp_monthly_stock_periods set data=v_current,updated_at=v_now where id=p_period_id;

  v_next_status := case when v_next_start <= v_today then 'assigned' else 'scheduled' end;
  if v_next is null then
    v_next := jsonb_build_object(
      'id',v_next_start::text,'plannedStart',v_next_start::text,'actualStart',null,
      'dueDate',v_due::text,'status',v_next_status,'startedAt',null,'submittedAt',null,
      'signature',null,'entries','{}'::jsonb,'createdAt',v_now,'createdBySkip',true,
      'previousPeriodId',p_period_id
    );
  end if;

  v_next := v_next || jsonb_build_object(
    'employeeId',v_employee.id,'employeeName',v_employee.data->>'name',
    'reassignedFrom',v_next->>'employeeId','reassignedAt',v_now,
    'reassignedBy',p_actor_user_id,'reassignmentReason',btrim(p_reason),
    'status',v_next_status,'updatedAt',v_now
  );
  update pp_monthly_stock_periods set data=v_next,updated_at=v_now where id=v_next_start::text;
  if not found then
    insert into pp_monthly_stock_periods(id,data,updated_at) values(v_next_start::text,v_next,v_now);
  end if;

  update pp_monthly_stock_rotation
  set last_employee_id=v_employee.id,last_employee_name=v_employee.data->>'name',updated_at=v_now
  where id='global';

  insert into pp_monthly_stock_audit(id,period_id,event_type,actor_user_id,actor_name,reason,details,created_at)
  values (
    gen_random_uuid()::text,p_period_id,'responsible_skipped',
    p_actor_user_id,p_actor_name,btrim(p_reason),
    jsonb_build_object('previousEmployeeId',p_expected_employee_id,'previousEmployeeName',v_current->>'employeeName',
      'nextEmployeeId',v_employee.id,'nextEmployeeName',v_employee.data->>'name',
      'nextPeriodId',v_next_start::text,'preservedEntries',coalesce(v_current->'entries','{}'::jsonb)),v_now
  );

  return jsonb_build_object('skippedPeriod',v_current,'nextPeriod',v_next);
end;
$$;

revoke all on function public.pp_monthly_stock_save_period(text,text,jsonb) from public;
revoke all on function public.pp_monthly_stock_submit_period(text,text,jsonb,text,text) from public;
revoke all on function public.pp_monthly_stock_change_responsible(text,text,text,text,text) from public;
revoke all on function public.pp_monthly_stock_skip_period(text,text,text,text,text) from public;

grant execute on function public.pp_monthly_stock_save_period(text,text,jsonb) to anon, authenticated;
grant execute on function public.pp_monthly_stock_submit_period(text,text,jsonb,text,text) to anon, authenticated;
grant execute on function public.pp_monthly_stock_change_responsible(text,text,text,text,text) to anon, authenticated;
grant execute on function public.pp_monthly_stock_skip_period(text,text,text,text,text) to anon, authenticated;
