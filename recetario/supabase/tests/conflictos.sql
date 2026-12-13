-- SOLO en el entorno aislado. Mantiene la comparación y mutación bajo el mismo lock.
begin;
insert into auth.users(id) values ('10000000-0000-4000-8000-000000000001');
insert into public.recetario_miembros(id, usuario, lugar) values ('10000000-0000-4000-8000-000000000001', 'prueba_conflictos', 1);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('request.headers', '{"x-client-info":"recetario-gestion/1"}', true);
insert into public.recetario_registros(id, contenido, editado, revision, creado_por, editado_por) values
 ('catalogo:cas', '{"id":"cas","tipo":"ingrediente","nombre":"Compra remota","precios":[{"precio":90,"fecha":"2026-12-13"}]}', 1, gen_random_uuid(), auth.uid(), auth.uid()),
 ('receta:fuente', '{"id":"fuente","lineas":[{"id":"linea","itemId":"cas","cantidad":1,"unidad":"g"}],"pasos":[]}', 1, gen_random_uuid(), auth.uid(), auth.uid()),
 ('catalogo:libre-cas', '{"id":"libre-cas","tipo":"ingrediente","nombre":"Libre","precios":[]}', 1, gen_random_uuid(), auth.uid(), auth.uid());
do $$
declare anterior uuid; fuente uuid; vigente uuid; dato text; revisiones jsonb;
begin
  select revision, contenido into anterior, dato from public.recetario_registros where id = 'catalogo:cas';
  select revision into fuente from public.recetario_registros where id = 'receta:fuente';
  update public.recetario_registros set revision = gen_random_uuid(), contenido = jsonb_set(contenido::jsonb, '{nombre}', '"Edición concurrente"')::text where id = 'catalogo:cas';
  begin
    perform public.recetario_baja_segura('catalogo:cas', jsonb_build_object('catalogo:cas', anterior, 'receta:fuente', fuente));
    raise exception 'La baja ignoró la carrera';
  exception when serialization_failure then null;
  end;
  assert (select coalesce(contenido::jsonb ->> 'archivado', 'false') = 'false' from public.recetario_registros where id = 'catalogo:cas'), 'No archiva tras revisión obsoleta';
  select revision into anterior from public.recetario_registros where id = 'catalogo:cas';
  update public.recetario_registros set revision = gen_random_uuid() where id = 'receta:fuente';
  begin
    perform public.recetario_baja_segura('catalogo:cas', jsonb_build_object('catalogo:cas', anterior, 'receta:fuente', fuente));
    raise exception 'La baja ignoró la fuente pendiente';
  exception when serialization_failure then null;
  end;
  begin
    perform public.recetario_baja_segura('catalogo:cas', null);
    raise exception 'Aceptó revisiones nulas';
  exception when serialization_failure then null;
  end;
  select jsonb_object_agg(id, revision::text) into revisiones from public.recetario_registros where id in ('catalogo:cas', 'receta:fuente');
  assert public.recetario_baja_segura('catalogo:cas', revisiones) = 'archivado';
  select revision into anterior from public.recetario_registros where id = 'catalogo:cas';
  update public.recetario_registros set revision = gen_random_uuid(), contenido = jsonb_set(contenido::jsonb, '{precios}', '[{"precio":91,"fecha":"2026-12-13"}]')::text where id = 'catalogo:cas';
  begin
    perform public.recetario_resolver_archivo('catalogo:cas', anterior, dato);
    raise exception 'Aplicó sobre una revisión obsoleta';
  exception when serialization_failure then null;
  end;
  assert (select contenido::jsonb #>> '{precios,0,precio}' = '91' from public.recetario_registros where id = 'catalogo:cas');
  select revision into vigente from public.recetario_registros where id = 'catalogo:cas';
  dato := jsonb_set(dato::jsonb, '{precios}', '[{"precio":25,"fecha":"2026-12-13"}]')::text;
  perform public.recetario_resolver_archivo('catalogo:cas', vigente, dato);
  assert (select contenido::jsonb ->> 'archivado' = 'true' and jsonb_array_length(contenido::jsonb -> 'precios') = 1
    and contenido::jsonb #>> '{precios,0,precio}' = '25' from public.recetario_registros where id = 'catalogo:cas'), 'Aplicación explícita completa, archivada y sin mezcla';
  select revision into vigente from public.recetario_registros where id = 'catalogo:libre-cas';
  assert public.recetario_baja_segura('catalogo:libre-cas', jsonb_build_object('catalogo:libre-cas', vigente)) = 'eliminado';
  select revision into vigente from public.recetario_registros where id = 'catalogo:libre-cas';
  begin
    perform public.recetario_resolver_archivo('catalogo:libre-cas', vigente, '{"id":"libre-cas","tipo":"ingrediente","nombre":"No revivir","precios":[]}');
    raise exception 'Revivió un tombstone';
  exception when insufficient_privilege then null;
  end;
  assert not has_function_privilege('authenticated', 'public.recetario_baja(text,boolean)', 'EXECUTE'), 'No permite la RPC anterior sin control de revisión';
end;
$$;
reset role;
rollback;
