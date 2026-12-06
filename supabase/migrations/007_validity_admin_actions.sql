-- WITAFARMA - Acoes administrativas da Gestao de Validade
-- Migration 007: exclusao de lotes e limpeza seletiva dos dados operacionais.
-- IMPORTANTE: o login legado nao usa Supabase Auth. A validacao do papel recebido
-- preserva o modelo atual do WITAFARMA, mas nao substitui autenticacao forte no banco.

create or replace function public.validity_assert_admin(
  p_actor_id text,
  p_actor_name text,
  p_actor_role text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(p_actor_id, '')), '') is null
     or nullif(btrim(coalesce(p_actor_name, '')), '') is null then
    raise exception 'Nao foi possivel identificar o administrador.';
  end if;
  if lower(coalesce(p_actor_role, '')) <> 'admin' then
    raise exception 'Somente o administrador pode executar esta acao.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.validity_admin_delete_lot(
  p_lot_id uuid,
  p_actor_id text,
  p_actor_name text,
  p_actor_role text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_movements integer;
  v_lot_exists boolean;
begin
  perform public.validity_assert_admin(p_actor_id, p_actor_name, p_actor_role);
  select exists(select 1 from public.validity_lots where id = p_lot_id) into v_lot_exists;
  if not v_lot_exists then
    raise exception 'Lote nao encontrado.';
  end if;
  delete from public.validity_movements where lot_id = p_lot_id;
  get diagnostics v_movements = row_count;
  delete from public.validity_lots where id = p_lot_id;
  return jsonb_build_object('deleted_lots', 1, 'deleted_movements', v_movements);
end;
$$;

create or replace function public.validity_admin_clear_lots(
  p_actor_id text,
  p_actor_name text,
  p_actor_role text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lots integer;
  v_movements integer;
begin
  perform public.validity_assert_admin(p_actor_id, p_actor_name, p_actor_role);
  delete from public.validity_movements;
  get diagnostics v_movements = row_count;
  delete from public.validity_lots;
  get diagnostics v_lots = row_count;
  -- Os avisos minimizados vinculados aos lotes sao removidos em cascata.
  return jsonb_build_object('deleted_lots', v_lots, 'deleted_movements', v_movements);
end;
$$;

create or replace function public.validity_admin_clear_history(
  p_actor_id text,
  p_actor_name text,
  p_actor_role text
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  perform public.validity_assert_admin(p_actor_id, p_actor_name, p_actor_role);
  delete from public.validity_movements;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

create or replace function public.validity_admin_clear_dismissals(
  p_actor_id text,
  p_actor_name text,
  p_actor_role text
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  perform public.validity_assert_admin(p_actor_id, p_actor_name, p_actor_role);
  delete from public.validity_alert_dismissals;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

create or replace function public.validity_admin_reset(
  p_actor_id text,
  p_actor_name text,
  p_actor_role text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lots integer;
  v_movements integer;
  v_dismissals integer;
begin
  perform public.validity_assert_admin(p_actor_id, p_actor_name, p_actor_role);
  delete from public.validity_movements;
  get diagnostics v_movements = row_count;
  delete from public.validity_alert_dismissals;
  get diagnostics v_dismissals = row_count;
  delete from public.validity_lots;
  get diagnostics v_lots = row_count;
  -- Preserva validity_alert_settings, catalogo medications, app_state,
  -- perguntas, opcoes, usuarios e todos os demais modulos.
  return jsonb_build_object(
    'deleted_lots', v_lots,
    'deleted_movements', v_movements,
    'deleted_dismissals', v_dismissals
  );
end;
$$;

revoke all on function public.validity_assert_admin(text,text,text) from public;
revoke all on function public.validity_admin_delete_lot(uuid,text,text,text) from public;
revoke all on function public.validity_admin_clear_lots(text,text,text) from public;
revoke all on function public.validity_admin_clear_history(text,text,text) from public;
revoke all on function public.validity_admin_clear_dismissals(text,text,text) from public;
revoke all on function public.validity_admin_reset(text,text,text) from public;

grant execute on function public.validity_admin_delete_lot(uuid,text,text,text) to anon, authenticated;
grant execute on function public.validity_admin_clear_lots(text,text,text) to anon, authenticated;
grant execute on function public.validity_admin_clear_history(text,text,text) to anon, authenticated;
grant execute on function public.validity_admin_clear_dismissals(text,text,text) to anon, authenticated;
grant execute on function public.validity_admin_reset(text,text,text) to anon, authenticated;
