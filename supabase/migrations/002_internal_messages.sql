-- Mensagens privadas entre auxiliares e farmacêuticos.
-- Execute depois de 001_initial_schema.sql no SQL Editor do Supabase.

-- A lista de destinatários é fornecida por uma função limitada, sem abrir
-- leitura geral da tabela de perfis.
create or replace function public.list_active_pharmacists()
returns table(id uuid, full_name text)
language sql stable security definer set search_path = public
as $$
  select p.id, p.full_name from public.profiles p
  where p.active=true and p.role='pharmacist'
  order by p.full_name;
$$;
grant execute on function public.list_active_pharmacists() to authenticated;

create table if not exists public.message_threads (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id),
  recipient_ids uuid[] not null,
  audience text not null check (audience in ('individual','all_pharmacists')),
  created_at timestamptz not null default now(),
  constraint message_thread_has_recipients check (cardinality(recipient_ids) > 0)
);

create table if not exists public.message_posts (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.message_threads(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now()
);

create table if not exists public.message_reads (
  thread_id uuid not null references public.message_threads(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (thread_id,user_id)
);

create index if not exists message_threads_sender_idx on public.message_threads(sender_id,created_at desc);
create index if not exists message_posts_thread_idx on public.message_posts(thread_id,created_at);

create or replace function public.can_access_message_thread(p_thread_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.message_threads t
    where t.id = p_thread_id
      and (t.sender_id = auth.uid() or auth.uid() = any(t.recipient_ids))
  );
$$;

create or replace function public.validate_message_thread()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  invalid_count integer;
  pharmacist_count integer;
begin
  if new.sender_id <> auth.uid() then
    raise exception 'A mensagem deve ser enviada pelo usuário autenticado.' using errcode='42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id=new.sender_id and p.active=true) then
    raise exception 'Remetente inativo ou inválido.';
  end if;
  select count(*) into invalid_count
  from unnest(new.recipient_ids) rid
  left join public.profiles p on p.id=rid and p.active=true and p.role='pharmacist'
  where p.id is null;
  if invalid_count > 0 then
    raise exception 'Todos os destinatários devem ser farmacêuticos ativos.' using errcode='42501';
  end if;
  if new.audience='individual' and cardinality(new.recipient_ids) <> 1 then
    raise exception 'Mensagem individual deve ter exatamente um destinatário.';
  end if;
  if new.audience='all_pharmacists' then
    select count(*) into pharmacist_count from public.profiles p
    where p.active=true and p.role='pharmacist';
    if pharmacist_count=0 or cardinality(new.recipient_ids)<>pharmacist_count then
      raise exception 'A lista de destinatários não corresponde a todos os farmacêuticos ativos.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists message_thread_validate on public.message_threads;
create trigger message_thread_validate before insert on public.message_threads
for each row execute function public.validate_message_thread();

alter table public.message_threads enable row level security;
alter table public.message_posts enable row level security;
alter table public.message_reads enable row level security;

drop policy if exists message_threads_read_participants on public.message_threads;
create policy message_threads_read_participants on public.message_threads
for select to authenticated using (sender_id=auth.uid() or auth.uid()=any(recipient_ids));

drop policy if exists message_threads_insert_sender on public.message_threads;
create policy message_threads_insert_sender on public.message_threads
for insert to authenticated with check (sender_id=auth.uid());

-- Participantes podem ler e responder; terceiros não conseguem consultar a conversa.
drop policy if exists message_posts_read_participants on public.message_posts;
create policy message_posts_read_participants on public.message_posts
for select to authenticated using (public.can_access_message_thread(thread_id));

drop policy if exists message_posts_insert_participants on public.message_posts;
create policy message_posts_insert_participants on public.message_posts
for insert to authenticated with check (
  author_id=auth.uid() and public.can_access_message_thread(thread_id)
);

drop policy if exists message_reads_owner_select on public.message_reads;
create policy message_reads_owner_select on public.message_reads
for select to authenticated using (user_id=auth.uid());
drop policy if exists message_reads_owner_insert on public.message_reads;
create policy message_reads_owner_insert on public.message_reads
for insert to authenticated with check (
  user_id=auth.uid() and public.can_access_message_thread(thread_id)
);
drop policy if exists message_reads_owner_update on public.message_reads;
create policy message_reads_owner_update on public.message_reads
for update to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid());

-- Nenhuma política de UPDATE/DELETE para conversas ou mensagens: o histórico é preservado.
