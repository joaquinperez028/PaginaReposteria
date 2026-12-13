-- Preparada para Supabase aislado; no aplicada en producción.
-- La comprobación y la mutación comparten el lock de todas las escrituras.
create function public.recetario_baja_segura(registro_id text, revisiones_esperadas jsonb, conservar boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare entrada record; vigente text; esperada text;
begin
  if not public.recetario_es_miembro() or not public.recetario_cliente_gestion() then
    raise exception 'Cliente o miembro no autorizado' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(59275, 1);
  if revisiones_esperadas is null or jsonb_typeof(revisiones_esperadas) <> 'object' or not revisiones_esperadas ? registro_id then
    raise exception 'Falta la revisión esperada' using errcode = '40001';
  end if;
  for entrada in select key, value from jsonb_each(revisiones_esperadas) loop
    if jsonb_typeof(entrada.value) not in ('string', 'null') then raise exception 'Revisión inválida' using errcode = '40001'; end if;
    esperada := entrada.value #>> '{}';
    select revision::text into vigente from public.recetario_registros where id = entrada.key and not _deleted;
    if vigente is distinct from esperada then raise exception 'Cambió una revisión; la baja no se ejecutó' using errcode = '40001'; end if;
  end loop;
  return public.recetario_baja(registro_id, conservar);
end;
$$;
revoke all on function public.recetario_baja(text, boolean) from authenticated;
revoke all on function public.recetario_baja_segura(text, jsonb, boolean) from public, anon;
grant execute on function public.recetario_baja_segura(text, jsonb, boolean) to authenticated;

create function public.recetario_resolver_archivo(registro_id text, revision_esperada uuid, contenido_local text) returns void
language plpgsql security definer set search_path = '' as $$
declare actual public.recetario_registros; dato jsonb := contenido_local::jsonb;
begin
  if not public.recetario_es_miembro() or not public.recetario_cliente_gestion() then
    raise exception 'Cliente o miembro no autorizado' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(59275, 1);
  select * into actual from public.recetario_registros where id = registro_id for update;
  if actual.id is null or actual.revision is distinct from revision_esperada then
    raise exception 'Cambió la revisión; no se aplicó el borrador' using errcode = '40001';
  end if;
  if actual._deleted or actual.contenido::jsonb ->> 'bajaDefinitiva' = 'true'
    or coalesce(actual.contenido::jsonb ->> 'archivado', 'false') <> 'true' then
    raise exception 'Solo se puede aplicar sobre un archivo, nunca revivir un ID eliminado' using errcode = '42501';
  end if;
  if registro_id !~ '^(catalogo|punto|marca|categoria):[^:]+$' or jsonb_typeof(dato) <> 'object'
    or dato ->> 'id' is distinct from split_part(registro_id, ':', 2)
    or dato ->> 'tipo' is distinct from actual.contenido::jsonb ->> 'tipo' then
    raise exception 'La versión no corresponde al registro' using errcode = '22023';
  end if;
  dato := (dato - 'bajaDefinitiva') || '{"archivado":true}'::jsonb;
  if registro_id ~ '^(marca|categoria):' then dato := dato || '{"activa":false}'::jsonb; end if;
  -- Sustitución explícita de la versión completa: no concatena ni mezcla precios.
  update public.recetario_registros set contenido = dato::text,
    editado = greatest(actual.editado + 1, floor(extract(epoch from clock_timestamp()) * 1000)::bigint),
    revision = gen_random_uuid() where id = registro_id;
end;
$$;
revoke all on function public.recetario_resolver_archivo(text, uuid, text) from public, anon;
grant execute on function public.recetario_resolver_archivo(text, uuid, text) to authenticated;
