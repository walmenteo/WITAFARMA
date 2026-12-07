-- WITAFARMA - Logotipo institucional compartilhado dos relatórios
-- Compatível com o login legado armazenado em public.pp_users.
-- Leitura pública do arquivo institucional; gravação exclusivamente por RPC
-- que valida usuário ativo com perfil admin e senha no cadastro legado.

create table if not exists public.witafarma_report_branding (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.witafarma_report_branding enable row level security;

drop policy if exists witafarma_report_branding_read on public.witafarma_report_branding;
create policy witafarma_report_branding_read
on public.witafarma_report_branding
for select to anon, authenticated
using (true);

revoke all on table public.witafarma_report_branding from public;
revoke insert, update, delete on table public.witafarma_report_branding from anon, authenticated;
grant select on table public.witafarma_report_branding to anon, authenticated;

create or replace function public.save_witafarma_report_logo(
  p_username text,
  p_password text,
  p_data_url text,
  p_file_name text,
  p_mime_type text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.pp_users u
    where lower(coalesce(u.data->>'username','')) = lower(trim(coalesce(p_username,'')))
      and coalesce(u.data->>'password','') = coalesce(p_password,'')
      and lower(coalesce(u.data->>'role','')) = 'admin'
      and lower(coalesce(u.data->>'active','true')) <> 'false'
  ) then
    raise exception 'Acesso negado: credenciais de administrador inválidas.' using errcode = '42501';
  end if;

  if p_mime_type is null or p_mime_type not in ('image/png','image/jpeg','image/webp') then
    raise exception 'Formato inválido. Envie PNG, JPG ou WEBP.';
  end if;

  if p_data_url is null
     or length(p_data_url) > 2800000
     or p_data_url not like ('data:' || p_mime_type || ';base64,%') then
    raise exception 'Arquivo inválido ou maior que 2 MB.';
  end if;

  insert into public.witafarma_report_branding(id, data, updated_at)
  values (
    'institutional-logo',
    jsonb_build_object(
      'dataUrl', p_data_url,
      'fileName', left(coalesce(p_file_name,'logotipo'), 180),
      'mimeType', p_mime_type,
      'updatedAt', now()
    ),
    now()
  )
  on conflict (id) do update
    set data = excluded.data,
        updated_at = now();
end;
$$;

create or replace function public.delete_witafarma_report_logo(
  p_username text,
  p_password text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.pp_users u
    where lower(coalesce(u.data->>'username','')) = lower(trim(coalesce(p_username,'')))
      and coalesce(u.data->>'password','') = coalesce(p_password,'')
      and lower(coalesce(u.data->>'role','')) = 'admin'
      and lower(coalesce(u.data->>'active','true')) <> 'false'
  ) then
    raise exception 'Acesso negado: credenciais de administrador inválidas.' using errcode = '42501';
  end if;

  delete from public.witafarma_report_branding where id = 'institutional-logo';
end;
$$;

revoke all on function public.save_witafarma_report_logo(text,text,text,text,text) from public;
revoke all on function public.delete_witafarma_report_logo(text,text) from public;
grant execute on function public.save_witafarma_report_logo(text,text,text,text,text) to anon, authenticated;
grant execute on function public.delete_witafarma_report_logo(text,text) to anon, authenticated;
