-- Un proyecto Supabase dedicado aloja un espacio. Los dos lugares son fijos.
create table public.recetario_miembros (
  id uuid primary key references auth.users(id) on delete cascade,
  usuario text unique not null check (usuario ~ '^[a-z0-9_]{3,24}$'),
  lugar smallint unique not null check (lugar in (1, 2))
);
create table public.recetario_codigos (
  digest text primary key,
  clase text not null check (clase in ('invitar', 'restablecer')),
  destinatario uuid references public.recetario_miembros(id) on delete cascade,
  vence timestamptz not null default (now() + interval '30 minutes'),
  check ((clase = 'restablecer') = (destinatario is not null))
);
alter table public.recetario_miembros enable row level security;
alter table public.recetario_codigos enable row level security;
revoke all on public.recetario_miembros, public.recetario_codigos from anon, authenticated;
grant select, insert, update, delete on public.recetario_miembros, public.recetario_codigos to service_role;

create function public.recetario_es_miembro() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.recetario_miembros where id = (select auth.uid()))
$$;
revoke all on function public.recetario_es_miembro() from public;
grant execute on function public.recetario_es_miembro() to authenticated;

-- Consumir invitación y ocupar el segundo lugar es una sola transacción.
create function public.recetario_aceptar(digest_codigo text, miembro uuid, nombre text) returns void
language plpgsql set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(59275, 2);
  delete from public.recetario_codigos
    where digest = digest_codigo and clase = 'invitar' and vence > now();
  if not found then
    raise exception 'Código inválido o vencido';
  end if;
  insert into public.recetario_miembros (id, usuario, lugar) values (miembro, nombre, 2);
  delete from public.recetario_codigos where clase = 'invitar';
end;
$$;
revoke all on function public.recetario_aceptar(text, uuid, text) from public, anon, authenticated;
grant execute on function public.recetario_aceptar(text, uuid, text) to service_role;

create table public.recetario_registros (
  id text primary key check (length(id) between 1 and 100),
  contenido text not null check (octet_length(contenido) <= 262144 and jsonb_typeof(contenido::jsonb) = 'object'),
  editado bigint not null check (editado between 0 and 9007199254740991),
  revision uuid not null,
  creado_por uuid not null,
  editado_por uuid not null,
  _deleted boolean not null default false,
  _modified timestamptz not null default clock_timestamp()
);
create index recetario_checkpoint on public.recetario_registros (_modified, id);
alter table public.recetario_registros enable row level security;
revoke all on public.recetario_registros from anon, authenticated;
grant select, insert, update on public.recetario_registros to authenticated;
grant select, insert, update, delete on public.recetario_registros to service_role;
create policy "Miembros leen registros" on public.recetario_registros for select to authenticated
  using ((select public.recetario_es_miembro()));
create policy "Miembros crean registros" on public.recetario_registros for insert to authenticated
  with check ((select public.recetario_es_miembro()));
create policy "Miembros editan registros" on public.recetario_registros for update to authenticated
  using ((select public.recetario_es_miembro())) with check ((select public.recetario_es_miembro()));

create function public.recetario_ordenar_escrituras() returns trigger
language plpgsql set search_path = ''
as $$
begin
  -- El checkpoint no debe adelantar una escritura todavía sin confirmar.
  perform pg_advisory_xact_lock(59275, 1);
  return null;
end;
$$;
create trigger recetario_orden before insert or update on public.recetario_registros
  for each statement execute function public.recetario_ordenar_escrituras();

create function public.recetario_auditar() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new._modified = clock_timestamp();
  if TG_OP = 'UPDATE' then
    new.id = old.id;
    new.creado_por = old.creado_por;
  elsif auth.uid() is not null then
    new.creado_por = auth.uid();
  end if;
  if auth.uid() is not null then
    new.editado_por = auth.uid();
  end if;
  return new;
end;
$$;
create trigger recetario_auditoria before insert or update on public.recetario_registros
  for each row execute function public.recetario_auditar();
alter publication supabase_realtime add table public.recetario_registros;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recetario-fotos', 'recetario-fotos', false, 350000, array['image/jpeg']);
create policy "Miembros leen fotos" on storage.objects for select to authenticated
  using (bucket_id = 'recetario-fotos' and (select public.recetario_es_miembro()));
create policy "Miembros suben fotos con Id único" on storage.objects for insert to authenticated
  with check (bucket_id = 'recetario-fotos' and name ~ '^[a-f0-9-]{36}\.jpg$'
    and (select public.recetario_es_miembro()));
