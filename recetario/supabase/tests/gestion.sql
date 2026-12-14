-- SOLO en Supabase aislado y vacío, después de las tres migraciones; siempre rollback.
begin;

-- La tercera migración exige CAS y revoca la RPC anterior. Solo adapta la entrada:
-- las fixtures y aserciones de bajas, referencias y conservación siguen intactas.
create function pg_temp.bajaGestion(registroId text) returns text
language sql as $$
  select public.recetario_baja_segura(registroId,
    jsonb_build_object(registroId, null) ||
    coalesce((select jsonb_object_agg(id, revision::text) from public.recetario_registros), '{}'::jsonb))
$$;
do $$ begin
  assert not has_function_privilege('authenticated', 'public.recetario_baja(text,boolean)', 'EXECUTE'), 'RPC anterior revocada';
end $$;
do $$ begin
  assert public.recetario_clave(E'\t CaÑuElAs \n') = 'cañuelas', 'Normaliza espacios de los extremos';
  assert public.recetario_clave(U&'\00A0CAN\0303UELAS\FEFF') = 'cañuelas', 'NFC y espacios Unicode coinciden con el cliente';
end $$;
insert into auth.users(id) values ('10000000-0000-4000-8000-000000000001');
insert into public.recetario_miembros(id, usuario, lugar)
  values ('10000000-0000-4000-8000-000000000001', 'prueba_gestion', 1);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('request.headers', '{"x-client-info":"recetario-gestion/1"}', true);

insert into public.recetario_registros(id, contenido, editado, revision, creado_por, editado_por) values
 ('catalogo:libre', '{"id":"libre","tipo":"ingrediente","nombre":"Ingrediente sintético","marca":"Marca sintética","categoria":"Harinas","precios":[]}', 1, gen_random_uuid(), auth.uid(), auth.uid()),
 ('punto:libre', '{"id":"libre","nombre":"Lugar sintético"}', 1, gen_random_uuid(), auth.uid(), auth.uid()),
 ('catalogo:comprado', '{"id":"comprado","tipo":"ingrediente","nombre":"Con compra","marca":"Marca sintética","categoria":"Harinas","precios":[{"puntoId":"libre","precio":5,"fecha":"2026-12-13"}]}', 1, gen_random_uuid(), auth.uid(), auth.uid());

do $$
declare resultado text; dato jsonb; opcion_id text;
begin
  resultado := pg_temp.bajaGestion('catalogo:libre');
  assert resultado = 'eliminado', 'Una ficha libre debe eliminarse';
  select contenido::jsonb into dato from public.recetario_registros where id = 'catalogo:libre';
  assert dato = '{"id":"libre","nombre":"Ingrediente sintético","bajaDefinitiva":true}'::jsonb, 'El tombstone debe ser mínimo';
  -- Cliente viejo con reloj adelantado intenta resucitar el ID: el servidor conserva el marcador.
  update public.recetario_registros set contenido = '{"id":"libre","tipo":"ingrediente","nombre":"Resucitado","precios":[]}', editado = 9007199254740000, revision = gen_random_uuid() where id = 'catalogo:libre';
  select contenido::jsonb into dato from public.recetario_registros where id = 'catalogo:libre';
  assert dato ->> 'bajaDefinitiva' = 'true', 'La edición antigua no puede resucitar';
  assert pg_temp.bajaGestion('catalogo:comprado') = 'archivado', 'Las compras conocidas se conservan';
  begin
    update public.recetario_registros set _deleted = true where id = 'catalogo:comprado';
    raise exception 'Permitió saltarse la RPC';
  exception when insufficient_privilege then null;
  end;
  assert pg_temp.bajaGestion('punto:libre') = 'archivado', 'La compra referencia al lugar';
  update public.recetario_registros set contenido = '{"id":"libre","nombre":"Editado por cliente viejo"}', revision = gen_random_uuid() where id = 'punto:libre';
  select contenido::jsonb into dato from public.recetario_registros where id = 'punto:libre';
  assert dato ->> 'archivado' = 'true', 'No puede desarchivar';
  select contenido::jsonb ->> 'marcaId' into opcion_id from public.recetario_registros where id = 'catalogo:comprado';
  assert pg_temp.bajaGestion('marca:' || opcion_id) = 'archivado', 'Materializa y archiva la opción derivada al mismo ID';
end;
$$;

-- La referencia tardía se acepta como pendiente; la siguiente escritura independiente también.
insert into public.recetario_registros(id, contenido, editado, revision, creado_por, editado_por) values
 ('receta:tardia', '{"id":"tardia","nombre":"Receta pendiente","lineas":[{"id":"linea","itemId":"libre","cantidad":20,"unidad":"g","nota":"Conservar contexto"}],"pasos":[]}', 2, gen_random_uuid(), auth.uid(), auth.uid()),
 ('punto:independiente', '{"id":"independiente","nombre":"Escritura independiente"}', 2, gen_random_uuid(), auth.uid(), auth.uid());
do $$
declare dato jsonb;
begin
  select contenido::jsonb into dato from public.recetario_registros where id = 'receta:tardia';
  assert dato #>> '{lineas,0,pendiente,motivo}' = 'ingredienteEliminado', 'La receta debe identificar la baja tardía';
  assert dato #>> '{lineas,0,pendiente,nombre}' = 'Ingrediente sintético', 'Conserva el nombre mínimo';
  assert dato #>> '{lineas,0,nota}' = 'Conservar contexto', 'No pierde la nota';
  assert exists(select 1 from public.recetario_registros where id = 'punto:independiente'), 'No bloquea registros independientes';
  update public.recetario_registros set contenido = jsonb_set(dato, '{lineas}', '[]')::text, revision = gen_random_uuid() where id = 'receta:tardia';
  select contenido::jsonb into dato from public.recetario_registros where id = 'receta:tardia';
  assert jsonb_array_length(dato -> 'lineas') = 0, 'Quitar la línea resuelve la receta';
end;
$$;

-- La referencia que llegó primero hace que la baja archive en vez de eliminar.
insert into public.recetario_registros(id, contenido, editado, revision, creado_por, editado_por) values
 ('catalogo:referenciado', '{"id":"referenciado","tipo":"ingrediente","nombre":"Referenciado","precios":[]}', 3, gen_random_uuid(), auth.uid(), auth.uid()),
 ('receta:primera', '{"id":"primera","lineas":[{"id":"linea","itemId":"referenciado","cantidad":1,"unidad":"g"}],"pasos":[]}', 3, gen_random_uuid(), auth.uid(), auth.uid());
do $$ begin assert pg_temp.bajaGestion('catalogo:referenciado') = 'archivado'; end $$;

-- Cliente anterior: no recibe payloads nuevos incompatibles y no puede escribir.
select set_config('request.headers', '{}', true);
do $$
begin
  assert not exists(select 1 from public.recetario_registros), 'RLS exige cliente compatible';
  begin
    perform pg_temp.bajaGestion('punto:independiente');
    raise exception 'La RPC permitió un cliente anterior';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
do $$ begin
  assert not has_table_privilege('authenticated', 'public.recetario_registros', 'DELETE'), 'No se concede borrado físico a miembros';
end $$;
set local role authenticated;
select set_config('request.headers', '{"x-client-info":"recetario-gestion/1"}', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000099","role":"authenticated"}', true);
do $$ begin
  assert not exists(select 1 from public.recetario_registros), 'Un no miembro no lee';
  begin
    perform pg_temp.bajaGestion('punto:independiente');
    raise exception 'La RPC permitió un no miembro';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
rollback;
