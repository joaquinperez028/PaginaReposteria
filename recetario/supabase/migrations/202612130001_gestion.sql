-- Preparada para ensayo aislado; no ejecutar en producción sin el rollout documentado.
-- Los tombstones son registros vivos de réplica con contenido mínimo permanente.
-- No se purgan: dispositivos desconectados todavía pueden enviar referencias antiguas.
create or replace function public.recetario_cliente_gestion() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-client-info') = 'recetario-gestion/1', false)
$$;
revoke all on function public.recetario_cliente_gestion() from public, anon;
grant execute on function public.recetario_cliente_gestion() to authenticated;

drop policy "Miembros leen registros" on public.recetario_registros;
drop policy "Miembros crean registros" on public.recetario_registros;
drop policy "Miembros editan registros" on public.recetario_registros;
create policy "Miembros leen registros" on public.recetario_registros for select to authenticated
  using ((select public.recetario_es_miembro()) and (select public.recetario_cliente_gestion()));
create policy "Miembros crean registros" on public.recetario_registros for insert to authenticated
  with check ((select public.recetario_es_miembro()) and (select public.recetario_cliente_gestion()));
create policy "Miembros editan registros" on public.recetario_registros for update to authenticated
  using ((select public.recetario_es_miembro()) and (select public.recetario_cliente_gestion()))
  with check ((select public.recetario_es_miembro()) and (select public.recetario_cliente_gestion()));

create function public.recetario_clave(texto text) returns text
language sql immutable set search_path = '' as $$
  select lower(normalize(btrim(regexp_replace(coalesce(texto, ''),
    U&'[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+', ' ', 'g')), NFC))
$$;
create function public.recetario_opcion(ficha jsonb, tipo text) returns text
language plpgsql security definer set search_path = '' as $$
declare clave text; hash_id text; encontrada text;
begin
  if nullif(ficha ->> (tipo || 'Id'), '') is not null then return ficha ->> (tipo || 'Id'); end if;
  clave := public.recetario_clave(ficha ->> tipo);
  if clave = '' or (tipo = 'categoria' and clave = 'sin categoría') then return null; end if;
  hash_id := encode(sha256(convert_to(tipo || ':' || clave, 'UTF8')), 'hex');
  select substring(r.id from length(tipo) + 2) into encontrada from public.recetario_registros r
    where not r._deleted and r.id = tipo || ':' || hash_id;
  if encontrada is not null then return encontrada; end if;
  select substring(r.id from length(tipo) + 2) into encontrada from public.recetario_registros r
    where not r._deleted and r.id like tipo || ':%'
      and public.recetario_clave(r.contenido::jsonb ->> 'nombre') = clave order by r.id limit 1;
  return coalesce(encontrada, hash_id);
end;
$$;
revoke all on function public.recetario_clave(text), public.recetario_opcion(jsonb, text) from public, anon, authenticated;

create function public.recetario_proteger_gestion() returns trigger
language plpgsql security definer set search_path = '' as $$
declare dato jsonb := new.contenido::jsonb; anterior jsonb; linea jsonb; lineas jsonb := '[]';
  destino jsonb; tipo text; referencia text; precio jsonb; precios jsonb := '[]';
begin
  if current_setting('recetario.baja', true) = 'si' then return new; end if;
  if TG_OP = 'UPDATE' then
    anterior := old.contenido::jsonb;
    if anterior ->> 'bajaDefinitiva' = 'true' then return old; end if;
    if anterior ->> 'archivado' = 'true' then
      dato := dato || '{"archivado":true}'::jsonb;
      if new.id ~ '^(marca|categoria):' then dato := dato || '{"activa":false}'::jsonb; end if;
    end if;
  end if;
  if new.id ~ '^(catalogo|punto|marca|categoria):' and
    (new._deleted or dato ->> 'bajaDefinitiva' = 'true'
      or (dato ->> 'archivado' = 'true' and coalesce(anterior ->> 'archivado', 'false') <> 'true')) then
    raise exception 'La baja requiere la operación transaccional de gestión' using errcode = '42501';
  end if;
  if new.id like 'receta:%' then
    for linea in select value from jsonb_array_elements(coalesce(dato -> 'lineas', '[]')) loop
      linea := linea - 'pendiente';
      select r.contenido::jsonb into destino from public.recetario_registros r
        where r.id = 'catalogo:' || (linea ->> 'itemId') and not r._deleted;
      if destino ->> 'bajaDefinitiva' = 'true' then
        linea := linea || jsonb_build_object('pendiente', jsonb_build_object(
          'motivo', 'ingredienteEliminado', 'nombre', coalesce(destino ->> 'nombre', 'Ingrediente eliminado')));
      end if;
      select r.contenido::jsonb into destino from public.recetario_registros r
        where r.id = 'punto:' || (linea ->> 'puntoId') and not r._deleted;
      if destino ->> 'bajaDefinitiva' = 'true' then linea := linea || jsonb_build_object('puntoNombre', destino ->> 'nombre'); end if;
      lineas := lineas || jsonb_build_array(linea);
    end loop;
    dato := jsonb_set(dato, '{lineas}', lineas);
  elsif new.id like 'catalogo:%' then
    if dato ->> 'tipo' = 'ingrediente' then
      foreach tipo in array array['marca', 'categoria'] loop
        referencia := public.recetario_opcion(dato, tipo);
        if referencia is not null then
          dato := dato || jsonb_build_object(tipo || 'Id', referencia);
          select r.contenido::jsonb into destino from public.recetario_registros r
            where r.id = tipo || ':' || referencia and not r._deleted;
          if destino ->> 'bajaDefinitiva' = 'true' and nullif(dato ->> tipo, '') is null then
            dato := dato || jsonb_build_object(tipo, destino ->> 'nombre');
          end if;
        end if;
      end loop;
    end if;
    for precio in select value from jsonb_array_elements(coalesce(dato -> 'precios', '[]')) loop
      select r.contenido::jsonb into destino from public.recetario_registros r
        where r.id = 'punto:' || (precio ->> 'puntoId') and not r._deleted;
      if destino ->> 'bajaDefinitiva' = 'true' then precio := precio || jsonb_build_object('puntoNombre', destino ->> 'nombre'); end if;
      precios := precios || jsonb_build_array(precio);
    end loop;
    dato := jsonb_set(dato, '{precios}', precios);
  end if;
  new.contenido := dato::text;
  return new;
end;
$$;
revoke all on function public.recetario_proteger_gestion() from public, anon, authenticated;
create trigger recetario_gestion before insert or update on public.recetario_registros
  for each row execute function public.recetario_proteger_gestion();

create function public.recetario_baja(registro_id text, conservar boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare actual public.recetario_registros; tipo text; entidad_id text; ficha jsonb;
  referenciado boolean := false; opcion_nombre text; permiso_anterior text;
begin
  if not public.recetario_es_miembro() or not public.recetario_cliente_gestion() then
    raise exception 'Actualizá Recetario e ingresá al espacio para gestionar bajas' using errcode = '42501';
  end if;
  if registro_id !~ '^(catalogo|punto|marca|categoria):[^:]+$' then raise exception 'Tipo de baja no permitido'; end if;
  -- Mismo lock que el trigger statement recetario_orden: cuenta y escribe sin otra escritura intermedia.
  perform pg_advisory_xact_lock(59275, 1);
  tipo := split_part(registro_id, ':', 1); entidad_id := split_part(registro_id, ':', 2);
  select * into actual from public.recetario_registros where id = registro_id for update;
  if not found and tipo in ('marca', 'categoria') then
    select r.contenido::jsonb ->> tipo into opcion_nombre from public.recetario_registros r
      where r.id like 'catalogo:%' and not r._deleted and r.contenido::jsonb ->> 'tipo' = 'ingrediente'
        and coalesce(r.contenido::jsonb ->> 'bajaDefinitiva', 'false') <> 'true'
        and public.recetario_opcion(r.contenido::jsonb, tipo) = entidad_id order by r.id limit 1;
    if opcion_nombre is not null then
      insert into public.recetario_registros(id, contenido, editado, revision, creado_por, editado_por)
        values (registro_id, jsonb_build_object('id', entidad_id, 'nombre', opcion_nombre, 'activa', true)::text,
          0, gen_random_uuid(), auth.uid(), auth.uid());
      select * into actual from public.recetario_registros where id = registro_id for update;
    end if;
  end if;
  if actual.id is null then raise exception 'El registro no está sincronizado; sincronizá antes de darlo de baja'; end if;
  if actual.contenido::jsonb ->> 'bajaDefinitiva' = 'true' then return 'eliminado'; end if;
  if actual.contenido::jsonb ->> 'archivado' = 'true' then return 'archivado'; end if;
  for ficha in select r.contenido::jsonb from public.recetario_registros r
    where r.id like 'catalogo:%' and not r._deleted and coalesce(r.contenido::jsonb ->> 'bajaDefinitiva', 'false') <> 'true' loop
    if tipo = 'catalogo' and ficha ->> 'id' = entidad_id and jsonb_array_length(coalesce(ficha -> 'precios', '[]')) > 0 then referenciado := true; end if;
    if tipo in ('marca', 'categoria') and ficha ->> 'tipo' = 'ingrediente'
      and public.recetario_opcion(ficha, tipo) = entidad_id then referenciado := true; end if;
    if tipo = 'punto' and (ficha ->> 'puntoPreferidoId' = entidad_id or exists
      (select 1 from jsonb_array_elements(coalesce(ficha -> 'precios', '[]')) p where p ->> 'puntoId' = entidad_id)) then referenciado := true; end if;
  end loop;
  if tipo in ('catalogo', 'punto') then
    referenciado := referenciado or exists (select 1 from public.recetario_registros r,
      lateral jsonb_array_elements(coalesce(r.contenido::jsonb -> 'lineas', '[]')) l
      where r.id like 'receta:%' and not r._deleted and l ->> (case when tipo = 'catalogo' then 'itemId' else 'puntoId' end) = entidad_id);
  end if;
  permiso_anterior := current_setting('recetario.baja', true);
  perform set_config('recetario.baja', 'si', true);
  update public.recetario_registros set contenido = (case when referenciado or conservar then
    actual.contenido::jsonb || '{"archivado":true}'::jsonb || case when tipo in ('marca', 'categoria') then '{"activa":false}'::jsonb else '{}'::jsonb end
    else jsonb_build_object('id', entidad_id, 'nombre', actual.contenido::jsonb ->> 'nombre', 'bajaDefinitiva', true) end)::text,
    _deleted = false, editado = greatest(actual.editado + 1, floor(extract(epoch from clock_timestamp()) * 1000)::bigint),
    revision = gen_random_uuid()
    where id = registro_id;
  perform set_config('recetario.baja', coalesce(permiso_anterior, ''), true);
  return case when referenciado or conservar then 'archivado' else 'eliminado' end;
end;
$$;
revoke all on function public.recetario_baja(text, boolean) from public, anon;
grant execute on function public.recetario_baja(text, boolean) to authenticated;

-- Convertir tombstones previos del catálogo al marcador permanente antes de habilitar la UI.
do $$
begin
  perform set_config('recetario.baja', 'si', true);
  update public.recetario_registros set _deleted = false,
    contenido = jsonb_build_object('id', split_part(id, ':', 2), 'nombre', contenido::jsonb ->> 'nombre', 'bajaDefinitiva', true)::text,
    revision = gen_random_uuid(), editado = greatest(editado + 1, floor(extract(epoch from clock_timestamp()) * 1000)::bigint)
    where _deleted and id ~ '^(catalogo|punto|marca|categoria):';
  perform set_config('recetario.baja', '', true);
end;
$$;
