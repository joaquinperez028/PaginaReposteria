// Ensayo adicional sin red ni servicios reales; no sustituye Supabase/RLS/Realtime reales.
// PGLITE_MODULE debe apuntar al módulo instalado fuera del repositorio.
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

if (!process.env.PGLITE_MODULE) throw new Error('Indicá PGLITE_MODULE con el módulo PGlite de pruebas aislado.')
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href)
const db = new PGlite()
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
    $$;
    grant usage on schema public, auth to authenticated;
    grant execute on function auth.uid() to authenticated;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text);
    alter table storage.objects enable row level security;
    create publication supabase_realtime;
  `)
  for (const archivo of ['migrations/202611270001_recetario.sql', 'migrations/202612130001_gestion.sql', 'tests/gestion.sql', 'migrations/202612130002_conflictos.sql', 'tests/conflictos.sql']) {
    await db.exec(await readFile(resolve('supabase', archivo), 'utf8'))
    if (archivo === 'migrations/202611270001_recetario.sql') await db.exec(`
      insert into public.recetario_registros(id, contenido, editado, revision, creado_por, editado_por, _deleted)
      values ('catalogo:baja-previa', '{"id":"baja-previa","nombre":"Baja previa","tipo":"ingrediente","fotoId":"foto-antigua","precios":[]}',
        1, gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', true);
    `)
    if (archivo === 'migrations/202612130001_gestion.sql') await db.exec(`
      do $$ declare dato jsonb; eliminado boolean; begin
        select contenido::jsonb, _deleted into dato, eliminado from public.recetario_registros where id = 'catalogo:baja-previa';
        assert not eliminado and dato = '{"id":"baja-previa","nombre":"Baja previa","bajaDefinitiva":true}'::jsonb,
          'La migración convierte tombstones previos sin conservar la ficha ni foto';
      end $$;
    `)
    process.stdout.write(`Correcto: ${archivo}\n`)
  }
} finally {
  await db.close()
}
