import 'fake-indexeddb/auto'
import { createClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { abrirBase, version, type Registro } from './base'
import { replicar } from './replicacion'

const usuario = '27862649-97ad-4dd0-865b-be770b2e6b23'
const nombre = () => `prueba-${crypto.randomUUID()}`
const registro = (id: string) => ({ id, contenido: '{"valor":0}', creado_por: usuario, ...version(usuario) })

it('conserva escrituras y fotos locales al reabrir Dexie', async () => {
  const db = nombre()
  const id = nombre()
  const antes = await abrirBase(db, false)
  await antes.registros.insert(registro(id))
  const fotoId = crypto.randomUUID()
  await antes.fotos.insert({ id: fotoId, datos: 'data:image/jpeg;base64,AA==', subida: false })
  await antes.db.close()
  const despues = await abrirBase(db, false)
  try {
    expect((await despues.registros.findOne(id).exec())?.contenido).toBe('{"valor":0}')
    expect((await despues.fotos.findOne(fotoId).exec())?.datos).toBe('data:image/jpeg;base64,AA==')
  } finally {
    await despues.db.remove()
  }
})

const url = process.env.RECETARIO_TEST_SUPABASE_URL
const key = process.env.RECETARIO_TEST_SUPABASE_SERVICE_KEY
if (url) {
  const endpoint = new URL(url)
  const qaRef = process.env.RECETARIO_TEST_SUPABASE_QA_REF
  if (endpoint.hostname === 'flqffzxxouzdjxdlcltf.supabase.co'
    || (!['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
      && !(qaRef === 'havjchqeygtvxcxggmez' && endpoint.origin === `https://${qaRef}.supabase.co`))) {
    throw new Error('Las integraciones solo permiten Supabase local o el proyecto QA explícito.')
  }
}
describe.skipIf(!url || !key)('plugin oficial con Supabase local', () => {
  it('reintenta una subida fallida antes de confirmar el registro con foto', async () => {
    let subidas = 0
    const cliente = createClient(url!, key!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (entrada, opciones) => {
        if (opciones?.method === 'POST' && String(entrada).includes('/storage/v1/object/recetario-fotos/')) {
          subidas++
          if (subidas === 1) return Promise.resolve(new Response('{"message":"Corte simulado"}', { status: 503 }))
        }
        return fetch(entrada, opciones)
      } },
    })
    const base = await abrirBase(nombre(), false)
    const fotoId = crypto.randomUUID()
    const id = `catalogo:${nombre()}`
    let cancelar: (() => Promise<unknown>) | undefined
    try {
      await base.fotos.insert({ id: fotoId, datos: 'data:image/jpeg;base64,/9j/2Q==', subida: false })
      await base.registros.insert({ ...registro(id), contenido: JSON.stringify({ fotoId }) })
      const replica = replicar(base, cliente, usuario, false)
      cancelar = () => replica.cancel()
      await replica.awaitInSync()
      const remoto = await cliente.from('recetario_registros').select('id').eq('id', id).single()
      expect(remoto.data?.id).toBe(id)
      expect(subidas).toBe(2)
      expect((await base.fotos.findOne(fotoId).exec())?.subida).toBe(true)
    } finally {
      await cancelar?.()
      await base.db.remove()
      await cliente.from('recetario_registros').delete().eq('id', id)
      await cliente.storage.from('recetario-fotos').remove([`${fotoId}.jpg`])
    }
  }, 15000)

  it.each(['nueva primero', 'vieja primero', 'empate'])('reconecta, resuelve conflicto y replica bajas (%s)', async (orden) => {
    const cliente = createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false } })
    const a = await abrirBase(nombre(), false)
    const b = await abrirBase(nombre(), false)
    const id = nombre()
    async function sincronizar(base: typeof a) {
      const replica = replicar(base, cliente, usuario, false)
      const error = new Promise<never>((_, rechazar) => {
        replica.error$.subscribe(rechazar)
      })
      let reloj: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          replica.awaitInSync(),
          error,
          new Promise((_, rechazar) => { reloj = setTimeout(() => rechazar(new Error('Venció la sincronización')), 8000) }),
        ])
      } finally {
        clearTimeout(reloj)
        await replica.cancel()
      }
    }
    try {
      const inicial = registro(id)
      await a.registros.insert(inicial)
      await sincronizar(a)
      await sincronizar(b)
      const docA = (await a.registros.findOne(id).exec())!
      const docB = (await b.registros.findOne(id).exec())!
      await docA.incrementalPatch({
        contenido: '{"valor":1}', editado: inicial.editado + 1, revision: '10000000-0000-4000-8000-000000000000',
      })
      await docB.incrementalPatch({
        contenido: '{"valor":2}', editado: inicial.editado + (orden === 'empate' ? 1 : 2),
        revision: '20000000-0000-4000-8000-000000000000',
      })
      if (orden === 'vieja primero') {
        await sincronizar(a)
        await sincronizar(b)
      } else {
        await sincronizar(b)
        await sincronizar(a)
      }
      await sincronizar(a)
      await sincronizar(b)
      for (const base of [a, b]) {
        // PostgreSQL serializa el JSON canónico con espacios; se compara el objeto completo.
        expect(JSON.parse((await base.registros.findOne(id).exec())!.contenido)).toEqual({ valor: 2 })
      }
      await (await a.registros.findOne(id).exec())!.incrementalModify((doc: Registro) => ({
        ...doc, ...version(usuario, doc.editado), _deleted: true,
      }))
      await sincronizar(a)
      await sincronizar(b)
      expect(await b.registros.findOne(id).exec()).toBeNull()
      const remoto = await cliente.from('recetario_registros').select('_deleted').eq('id', id).single()
      expect(remoto.data?._deleted).toBe(true)
    } finally {
      await Promise.all([a.db.remove(), b.db.remove(), cliente.from('recetario_registros').delete().eq('id', id)])
    }
  }, 45000)
})
