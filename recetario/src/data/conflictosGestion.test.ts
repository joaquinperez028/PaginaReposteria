import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { abrirBase, type Base } from './base'
import { aplicarVersionLocal, descartarBorrador, guardarConflicto, recuperarComoNuevo } from './conflictos'
import { createClient } from '@supabase/supabase-js'
import { replicar } from './replicacion'

let base: Base
beforeEach(async () => { base = await abrirBase(`conflictos-${crypto.randomUUID()}`, false) })
afterEach(async () => { vi.restoreAllMocks(); await base.db.remove() })
const registro = (revision: string, precio: number, archivado = false) => ({
  id: 'catalogo:ingrediente', creado_por: 'autor', editado_por: 'editor', editado: 10, revision, _deleted: false,
  contenido: JSON.stringify({ id: 'ingrediente', tipo: 'ingrediente', nombre: 'Ingrediente', precios: [{ precio, fecha: '2026-12-13' }], fotoId: 'foto-compartida', ...(archivado ? { archivado: true } : {}) }),
})

it('conserva ambas compras distintas antes de adoptar archivo remoto y persiste tras recarga', async () => {
  const local = registro('local', 25)
  const remoto = registro('remoto', 90, true)
  const resultado = await base.registros.conflictHandler.resolve({ newDocumentState: local, realMasterState: remoto, assumedMasterState: undefined }, 'archivo')
  expect(resultado).toEqual(remoto)
  const conflictos = await base.conflictos.find().exec()
  expect(conflictos).toHaveLength(1)
  expect(JSON.parse(conflictos[0].local)).toEqual(local)
  expect(JSON.parse(conflictos[0].remoto)).toEqual(remoto)
  const nombre = base.db.name
  await base.db.close()
  base = await abrirBase(nombre, false)
  expect((await base.conflictos.find().exec()).map(c => [c.local, c.remoto])).toEqual([[JSON.stringify(local), JSON.stringify(remoto)]])
})

it('no presenta una caché limpia como edición pendiente y no duplica un conflicto reintentado', async () => {
  const local = registro('local', 25)
  const remoto = registro('remoto', 90, true)
  await base.registros.conflictHandler.resolve({ newDocumentState: local, realMasterState: remoto, assumedMasterState: local }, 'caché limpia')
  expect(await base.conflictos.find().exec()).toHaveLength(0)
  for (let i = 0; i < 2; i++) await base.registros.conflictHandler.resolve({ newDocumentState: local, realMasterState: remoto, assumedMasterState: registro('base', 10) }, 'edición pendiente')
  expect(await base.conflictos.find().exec()).toHaveLength(1)
})

it('no adopta el remoto si falla guardar el borrador; el reintento conserva las dos versiones', async () => {
  const local = registro('local', 25)
  const remoto = registro('remoto', 90, true)
  const fallo = vi.spyOn(base.conflictos, 'insert').mockRejectedValueOnce(new Error('Corte de almacenamiento'))
  await expect(base.registros.conflictHandler.resolve({ newDocumentState: local, realMasterState: remoto, assumedMasterState: undefined }, 'corte')).rejects.toThrow('Corte')
  fallo.mockRestore()
  expect(await base.registros.conflictHandler.resolve({ newDocumentState: local, realMasterState: remoto, assumedMasterState: undefined }, 'reintento')).toEqual(remoto)
  expect(await base.conflictos.find().exec()).toHaveLength(1)
})

it('conserva una compra solo local frente a un archivo remoto anterior sin compras', async () => {
  const local = registro('local', 25)
  const remoto = { ...registro('remoto', 0, true), contenido: JSON.stringify({ ...JSON.parse(local.contenido), precios: [], archivado: true }) }
  await base.registros.conflictHandler.resolve({ newDocumentState: local, realMasterState: remoto, assumedMasterState: undefined }, 'compra pendiente')
  const [copia] = await base.conflictos.find().exec()
  expect(JSON.parse(JSON.parse(copia.local).contenido).precios[0].precio).toBe(25)
  expect(JSON.parse(JSON.parse(copia.remoto).contenido).precios).toEqual([])
})

it('aplica explícitamente una versión completa al archivo y conserva compras y fotos de ambas copias', async () => {
  const local = registro('local', 25), remoto = registro('remoto', 90, true)
  await base.registros.insert(remoto)
  await base.fotos.insert({ id: 'foto-compartida', datos: 'data:image/jpeg;base64,YQ==', subida: false })
  const id = await guardarConflicto(base.conflictos, local, remoto, 'archivo')
  await aplicarVersionLocal(base, null, id, 'local')
  const dato = JSON.parse((await base.registros.findOne(local.id).exec())!.contenido)
  expect(dato.archivado).toBe(true)
  expect(dato.precios).toEqual([{ precio: 25, fecha: '2026-12-13' }])
  const conservado = (await base.conflictos.findOne(id).exec())!
  expect(conservado.estado).toBe('aplicado')
  expect(JSON.parse(conservado.local)).toEqual(local)
  expect(JSON.parse(conservado.remoto)).toEqual(remoto)
  await descartarBorrador(base, null, id)
  expect(JSON.parse((await base.registros.findOne(local.id).exec())!.contenido).precios[0].precio).toBe(25)
  expect((await base.fotos.findOne('foto-compartida').exec())?.datos).toBe('data:image/jpeg;base64,YQ==')
})

it('actualiza la comparación cuando cambió el archivo y exige otra confirmación sin perder versiones', async () => {
  const local = registro('local', 25), remoto = registro('remoto', 90, true), posterior = registro('posterior', 95, true)
  await base.registros.insert(posterior)
  const id = await guardarConflicto(base.conflictos, local, remoto, 'archivo')
  await expect(aplicarVersionLocal(base, null, id, 'local')).rejects.toThrow('Cambió')
  const comparacion = (await base.conflictos.findOne(id).exec())!
  expect(JSON.parse(comparacion.remoto).revision).toBe('posterior')
  expect(JSON.parse(comparacion.historial)).toEqual([JSON.stringify(remoto)])
  expect(JSON.parse((await base.registros.findOne(local.id).exec())!.contenido).precios[0].precio).toBe(95)
  await expect(aplicarVersionLocal(base, null, id, 'local', remoto.revision)).rejects.toThrow('Cambió la comparación')
  await aplicarVersionLocal(base, null, id, 'local')
  expect(JSON.parse((await base.registros.findOne(local.id).exec())!.contenido).precios).toEqual([{ precio: 25, fecha: '2026-12-13' }])
})

it('conserva el contexto tras un corte de respuesta y permite reintentar sin sumar compras', async () => {
  const local = registro('local', 25), remoto = registro('remoto', 90, true)
  await base.registros.insert(remoto)
  const id = await guardarConflicto(base.conflictos, local, remoto, 'archivo')
  let vigente = remoto, intento = 0
  vi.stubGlobal('navigator', { locks: navigator.locks, onLine: true })
  const cliente = createClient('http://prueba.invalid', 'clave-sintetica', { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (entrada, opciones) => {
      if (String(entrada).includes('/rpc/')) {
        const pedido = JSON.parse(String(opciones?.body))
        expect(pedido.revision_esperada).toBe(vigente.revision)
        vigente = { ...vigente, revision: crypto.randomUUID(), contenido: JSON.stringify({ ...JSON.parse(pedido.contenido_local), archivado: true }) }
        return ++intento === 1 ? new Response(JSON.stringify({ code: '40001', message: 'Respuesta perdida' }), { status: 409 }) : new Response(null, { status: 204 })
      }
      return new Response(JSON.stringify(vigente), { status: 200, headers: { 'Content-Type': 'application/json' } })
    } },
  })
  await expect(aplicarVersionLocal(base, cliente, id, 'local')).rejects.toThrow('comparación actualizada')
  expect(JSON.parse((await base.conflictos.findOne(id).exec())!.local)).toEqual(local)
  await aplicarVersionLocal(base, cliente, id, 'local')
  expect(JSON.parse((await base.registros.findOne(local.id).exec())!.contenido).precios).toEqual([{ precio: 25, fecha: '2026-12-13' }])
  expect(JSON.parse((await base.conflictos.findOne(id).exec())!.historial)).toContain(JSON.stringify(remoto))
})

it('recupera un tombstone como UUID nuevo sin reactivar el original ni reenlazar recetas', async () => {
  const local = registro('local', 25), remoto = { ...registro('baja', 0), contenido: '{"id":"ingrediente","nombre":"Eliminado","bajaDefinitiva":true}' }
  await base.registros.insert(remoto)
  await base.registros.insert({ ...registro('receta', 0), id: 'receta:pendiente', contenido: '{"id":"pendiente","lineas":[{"id":"l","itemId":"ingrediente","cantidad":1,"unidad":"g"}]}' })
  const id = await guardarConflicto(base.conflictos, local, remoto, 'baja')
  await expect(aplicarVersionLocal(base, null, id, 'local')).rejects.toThrow('nunca sobre un ID eliminado')
  const nueva = await recuperarComoNuevo(base, id, 'local', 'Recuperado')
  expect(nueva).not.toBe(local.id)
  expect(nueva).toMatch(/^catalogo:[a-f0-9-]{36}$/)
  expect(JSON.parse((await base.registros.findOne(nueva).exec())!.contenido).precios[0].precio).toBe(25)
  expect(JSON.parse((await base.registros.findOne(local.id).exec())!.contenido).bajaDefinitiva).toBe(true)
  expect(JSON.parse((await base.registros.findOne('receta:pendiente').exec())!.contenido).lineas[0].itemId).toBe('ingrediente')
})

it('conserva una edición de nombre durante archivo remoto y deduplica capturas con flags internos distintos', async () => {
  const baseAnterior = registro('base', 25)
  const local = { ...registro('local', 25), contenido: JSON.stringify({ ...JSON.parse(baseAnterior.contenido), nombre: 'Edición local pendiente' }) }
  const remoto = registro('remoto', 25, true)
  const { _deleted: _local, ...sinFlags } = local
  const { _deleted: _remoto, ...remotoSinFlags } = remoto
  await guardarConflicto(base.conflictos, sinFlags, remotoSinFlags, 'capturaPrevia')
  expect(await base.registros.conflictHandler.resolve({ newDocumentState: local, realMasterState: remoto, assumedMasterState: baseAnterior }, 'archivo durante edición')).toEqual(remoto)
  const copias = await base.conflictos.find().exec()
  expect(copias).toHaveLength(1)
  expect(JSON.parse(JSON.parse(copias[0].local).contenido).nombre).toBe('Edición local pendiente')
  expect(JSON.parse(copias[0].remoto).revision).toBe('remoto')
})

it('un descarte explícito borra las instantáneas y no reaparece al reintentar la misma revisión', async () => {
  const local = registro('local', 25), remoto = registro('remoto', 90, true)
  await base.registros.insert(remoto)
  const id = await guardarConflicto(base.conflictos, local, remoto, 'archivo')
  await descartarBorrador(base, null, id)
  await guardarConflicto(base.conflictos, local, remoto, 'reintento')
  const marcador = (await base.conflictos.findOne(id).exec())!
  expect(marcador.estado).toBe('descartado')
  expect([marcador.local, marcador.remoto, marcador.historial]).toEqual(['null', 'null', '[]'])
  expect(await base.conflictos.find({ selector: { estado: 'pendiente' } }).exec()).toHaveLength(0)
  const nuevoRemoto = registro('posterior', 95, true)
  const nuevoLocal = registro('nueva-edicion', 26)
  await guardarConflicto(base.conflictos, nuevoLocal, nuevoRemoto, 'otro cambio')
  expect(await base.conflictos.find({ selector: { estado: 'pendiente' } }).exec()).toHaveLength(1)
})

it('mantiene compras distintas como conflicto separado y deja sincronizar un registro independiente', async () => {
  const local = { ...registro('local', 25), editado: Number.MAX_SAFE_INTEGER - 1 }
  const remoto = { ...registro('remoto', 90), _modified: '2026-12-13T00:00:00Z' }
  // Sin foto en este ensayo de transporte: el binario se comprueba por separado.
  local.contenido = JSON.stringify({ ...JSON.parse(local.contenido), fotoId: undefined })
  remoto.contenido = JSON.stringify({ ...JSON.parse(remoto.contenido), fotoId: undefined })
  const maestro = new Map([[remoto.id, remoto]])
  await base.registros.insert(local)
  await base.registros.insert({ ...local, id: 'punto:independiente', contenido: '{"id":"independiente","nombre":"Independiente"}' })
  await guardarConflicto(base.conflictos, local, remoto, 'pendientesAntesDeBaja')
  const cliente = createClient('http://prueba.invalid', 'clave-sintetica', { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (entrada, opciones) => {
      const url = new URL(String(entrada)), metodo = opciones?.method ?? 'GET'
      const respuesta = (valor: unknown, status = 200) => new Response(JSON.stringify(valor), { status, headers: { 'Content-Type': 'application/json' } })
      if (metodo === 'POST' || metodo === 'PATCH') {
        const dato = JSON.parse(String(opciones?.body))
        if (metodo === 'POST' && maestro.has(dato.id)) return respuesta({ code: '23505' }, 409)
        maestro.set(dato.id, { ...dato, _modified: '2026-12-13T00:00:01Z' })
        return metodo === 'PATCH' ? respuesta([maestro.get(dato.id)]) : new Response(null, { status: 201 })
      }
      let filas = [...maestro.values()]
      const id = url.searchParams.get('id')
      if (id?.startsWith('eq.')) filas = filas.filter(r => r.id === id.slice(3))
      if (id?.startsWith('in.')) filas = filas.filter(r => id.slice(4, -1).split(',').includes(r.id))
      const checkpoint = url.searchParams.get('or')?.match(/_modified.*?gt\.([^,]+)/)?.[1]
      if (checkpoint) filas = filas.filter(r => r._modified > checkpoint)
      return respuesta(filas.sort((a, b) => a._modified.localeCompare(b._modified)))
    } },
  })
  const replica = replicar(base, cliente, 'local', false)
  try {
    await replica.awaitInSync()
    expect(JSON.parse(maestro.get(local.id)!.contenido).precios[0].precio).toBe(90)
    expect(maestro.has('punto:independiente')).toBe(true)
    expect(JSON.parse((await base.registros.findOne(local.id).exec())!.contenido).precios[0].precio).toBe(90)
    const [copia] = await base.conflictos.find({ selector: { estado: 'pendiente' } }).exec()
    expect(JSON.parse(JSON.parse(copia.local).contenido).precios[0].precio).toBe(25)
    expect(JSON.parse(JSON.parse(copia.remoto).contenido).precios[0].precio).toBe(90)
  } finally { await replica.cancel() }
}, 12000)
