-- Passagem de Plantão - ampliação segura de mensagens e compatibilidade do payload
-- Executar DEPOIS de 001_initial_schema.sql e 002_internal_messages.sql.
-- Esta migration prepara o banco para os fluxos de mensagens bidirecionais.

-- Preserva o formato completo da passagem do frontend durante a transição,
-- sem perder os campos normalizados já existentes.
alter table public.passages
  add column if not exists payload jsonb not null default '{}'::jsonb;

-- Diretório mínimo de usuários para compor destinatários sem liberar leitura
-- indiscriminada da tabela profiles.
create or replace function public.list_active_users()
returns table(id uuid, full_name text, role text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.full_name, p.role
  from public.profiles p
  where p.active = true
    and public.current_user_role() in ('admin','pharmacist','assistant')
    and (
      (public.current_user_role() = 'assistant' and p.role in ('admin','pharmacist'))
      or (public.current_user_role() in ('admin','pharmacist') and p.role in ('admin','pharmacist','assistant'))
    )
  order by p.full_name;
$$;
revoke all on function public.list_active_users() from public, anon;
grant execute on function public.list_active_users() to authenticated;

-- Compatibilidade com os três perfis e envios individuais / em grupo.
alter table public.message_threads
  drop constraint if exists message_threads_audience_check;
alter table public.message_threads
  add constraint message_threads_audience_check
  check (audience in ('individual','all_pharmacists','all_assistants'));

create or replace function public.validate_message_thread()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  sender_role text;
  invalid_count integer;
  expected_count integer;
begin
  if new.sender_id <> auth.uid() then
    raise exception 'A mensagem deve ser enviada pelo usuário autenticado.' using errcode='42501';
  end if;

  select p.role into sender_role
  from public.profiles p
  where p.id = auth.uid() and p.active = true;

  if sender_role is null then
    raise exception 'Remetente inativo ou inválido.' using errcode='42501';
  end if;

  if coalesce(cardinality(new.recipient_ids), 0) = 0 then
    raise exception 'Informe ao menos um destinatário.';
  end if;

  if new.audience = 'individual' then
    if cardinality(new.recipient_ids) <> 1 then
      raise exception 'Mensagem individual deve ter exatamente um destinatário.';
    end if;
    select count(*) into invalid_count
    from unnest(new.recipient_ids) rid
    left join public.profiles p on p.id = rid and p.active = true
    where p.id is null
      or (sender_role = 'assistant' and p.role not in ('admin','pharmacist'))
      or (sender_role in ('admin','pharmacist') and p.role not in ('admin','pharmacist','assistant'));
    if invalid_count > 0 then
      raise exception 'Destinatário não permitido para este perfil.' using errcode='42501';
    end if;
  elsif new.audience = 'all_pharmacists' then
    if sender_role not in ('admin','pharmacist','assistant') then
      raise exception 'Perfil sem permissão para este envio.' using errcode='42501';
    end if;
    select count(*) into invalid_count
    from unnest(new.recipient_ids) rid
    left join public.profiles p on p.id = rid and p.active = true and p.role in ('admin','pharmacist')
    where p.id is null;
    select count(*) into expected_count from public.profiles p
    where p.active = true and p.role in ('admin','pharmacist');
    if invalid_count > 0 or expected_count = 0 or cardinality(new.recipient_ids) <> expected_count then
      raise exception 'A lista deve conter todos os farmacêuticos e administradores ativos.' using errcode='42501';
    end if;
  elsif new.audience = 'all_assistants' then
    if sender_role not in ('admin','pharmacist') then
      raise exception 'Somente farmacêuticos e administradores podem enviar a todos os auxiliares.' using errcode='42501';
    end if;
    select count(*) into invalid_count
    from unnest(new.recipient_ids) rid
    left join public.profiles p on p.id = rid and p.active = true and p.role = 'assistant'
    where p.id is null;
    select count(*) into expected_count from public.profiles p
    where p.active = true and p.role = 'assistant';
    if invalid_count > 0 or expected_count = 0 or cardinality(new.recipient_ids) <> expected_count then
      raise exception 'A lista deve conter todos os auxiliares ativos.' using errcode='42501';
    end if;
  else
    raise exception 'Tipo de público inválido.';
  end if;

  return new;
end;
$$;

-- A lista de farmacêuticos passa a incluir Admin, que herda as funções do perfil.
create or replace function public.list_active_pharmacists()
returns table(id uuid, full_name text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.full_name
  from public.profiles p
  where p.active = true and p.role in ('admin','pharmacist')
  order by p.full_name;
$$;
revoke all on function public.list_active_pharmacists() from public, anon;
grant execute on function public.list_active_pharmacists() to authenticated;

-- Índice GIN para consultas futuras de participantes.
create index if not exists message_threads_recipient_ids_gin
  on public.message_threads using gin(recipient_ids);

-- Segurança: apenas participantes leem threads/posts; o remetente autenticado
-- é validado no trigger. Nenhuma policy de DELETE é adicionada.
