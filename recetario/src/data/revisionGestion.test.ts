import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { abrirBase, version, type Base } from './base'
import { aplicar, guardarLoteFoto, idAltaProducto } from './almacen'
import { darBajaCompartida, darBajaLocal } from './gestion'
import { registrosEjemplo } from './ejemplo'
import { claveCodigo } from '../lib/codigo'

let base: Base
beforeEach(async () => { base = await abrirBase(`revision-${crypto.randomUUID()}`, false) })
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); await base.db.remove() })
const insertar = (id: string, contenido: object) => base.registros.insert({ id, contenido: JSON.stringify(contenido), creado_por: 'local', ...version('local') })
function barrera() {
  let liberar!: () => void
  let avisar!: () => void
  const espera = new Promise<void>(resolve => { liberar = resolve })
  const entrada = new Promise<void>(resolve => { avisar = resolve })
  return { liberar, avisar, espera, entrada }
}
const ficha = () => JSON.parse(registrosEjemplo('local').find(r => r.id === 'catalogo:harina')!.contenido)

it('adopta la compra remota y revisión canónica tras archivar, aunque el reloj local esté adelantado', async () => {
  const local = await insertar('catalogo:revision', { ...ficha(), id: 'revision', precios: [] })
  await local.incrementalPatch({ editado: Number.MAX_SAFE_INTEGER - 5 })
  const compra = { precio: 123, fecha: '2026-12-13', puntoId: 'remoto' }
  const remoto = { ...local.toJSON(), editado: 42, revision: crypto.randomUUID(),
    contenido: JSON.stringify({ ...ficha(), id: 'revision', precios: [compra], archivado: true }), _modified: '2026-12-13T00:00:00Z' }
  vi.stubGlobal('navigator', { locks: navigator.locks, onLine: true })
  const cliente = createClient('http://prueba.invalid', 'clave-sintetica', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async entrada => new Response(JSON.stringify(String(entrada).includes('/rpc/') ? 'archivado' : remoto),
      { status: 200, headers: { 'Content-Type': 'application/json' } }) },
  })
  expect(await darBajaCompartida(base, cliente, local.id)).toBe('archivado')
  const guardado = (await base.registros.findOne(local.id).exec())!
  expect(JSON.parse(guardado.contenido).precios).toEqual([compra])
  expect(guardado.revision).toBe(remoto.revision)
  expect(guardado.editado).toBe(remoto.editado)
  const resuelto = await base.registros.conflictHandler.resolve({
    newDocumentState: { ...local.toJSON(), editado: Number.MAX_SAFE_INTEGER - 5, _deleted: false },
    realMasterState: { ...remoto, _deleted: false }, assumedMasterState: undefined,
  }, 'archivo remoto')
  expect(JSON.parse(resuelto.contenido).precios).toEqual([compra])
  expect(resuelto.revision).toBe(remoto.revision)
  const bajaLocal = { ...local.toJSON(), contenido: JSON.stringify({ id: 'revision', nombre: 'Baja confirmada', bajaDefinitiva: true }), _deleted: false }
  const contraArchivoViejo = await base.registros.conflictHandler.resolve({
    newDocumentState: bajaLocal, realMasterState: { ...remoto, _deleted: false }, assumedMasterState: undefined,
  }, 'baja irreversible')
  expect(JSON.parse(contraArchivoViejo.contenido).bajaDefinitiva).toBe(true)
})

it('no reconstruye ni versiona datos locales si falla la lectura canónica después de confirmar la RPC', async () => {
  const local = await insertar('catalogo:revision', { ...ficha(), id: 'revision', precios: [] })
  vi.stubGlobal('navigator', { locks: navigator.locks, onLine: true })
  const cliente = createClient('http://prueba.invalid', 'clave-sintetica', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async entrada => String(entrada).includes('/rpc/')
      ? new Response(JSON.stringify('archivado'), { status: 200, headers: { 'Content-Type': 'application/json' } })
      : new Response(JSON.stringify({ message: 'Corte sintético' }), { status: 503 }) },
  })
  await expect(darBajaCompartida(base, cliente, local.id)).rejects.toThrow('falta recibir su estado')
  expect((await base.registros.findOne(local.id).exec())!.toJSON()).toEqual(local.toJSON())
})

it('elige un UUID estable para el formulario al recrear un GTIN y rechaza éxito frente al ID eliminado', async () => {
  const codigo = '7730376000061'
  const viejoId = `gtin-${claveCodigo(codigo)}`
  await insertar(`catalogo:${viejoId}`, { id: viejoId, nombre: 'Borrado', bajaDefinitiva: true })
  const nuevoId = crypto.randomUUID()
  expect(await idAltaProducto(base, codigo, nuevoId)).toBe(nuevoId)
  await expect(aplicar(base, 'local', { tipo: 'agregarItem', item: { ...ficha(), id: viejoId, codigo, precios: [] } })).rejects.toThrow('eliminado')
  await aplicar(base, 'local', { tipo: 'agregarItem', item: { ...ficha(), id: nuevoId, codigo, precios: [] } })
  expect(JSON.parse((await base.registros.findOne(`catalogo:${nuevoId}`).exec())!.contenido).codigo).toBe(codigo)
  expect(JSON.parse((await base.registros.findOne(`catalogo:${viejoId}`).exec())!.contenido).bajaDefinitiva).toBe(true)
})

it.each(['lote primero', 'baja primero'] as const)('protege el punto entre validación, foto e inserción (%s)', async orden => {
  const punto = await insertar('punto:revision', { id: 'revision', nombre: 'Lugar' })
  const foto = { id: crypto.randomUUID(), datos: 'data:image/jpeg;base64,YQ==' }
  const fila = { id: crypto.randomUUID(), nombre: 'Fila', cantidad: 1, unidad: 'kg' as const, importe: 10, fecha: '2026-12-13', puntoId: 'revision' }
  const pausa = barrera()
  if (orden === 'lote primero') {
    const insertarFoto = base.fotos.insert.bind(base.fotos)
    vi.spyOn(base.fotos, 'insert').mockImplementation(async dato => { pausa.avisar(); await pausa.espera; return insertarFoto(dato) })
  } else {
    const modificar = punto.incrementalModify.bind(punto)
    vi.spyOn(punto, 'incrementalModify').mockImplementation(async mutar => { pausa.avisar(); await pausa.espera; return modificar(mutar) })
  }
  const primero = orden === 'lote primero' ? guardarLoteFoto(base, 'local', foto, [fila]) : darBajaLocal(base, 'local', punto.id)
  await pausa.entrada
  const segundo = orden === 'lote primero' ? darBajaLocal(base, 'local', punto.id) : guardarLoteFoto(base, 'local', foto, [fila])
  let bloqueo: Awaited<ReturnType<typeof navigator.locks.query>>
  try {
    bloqueo = await navigator.locks.query()
  } finally {
    pausa.liberar()
  }
  const resultados = await Promise.all([primero, segundo])
  expect(bloqueo.pending?.some(l => l.name === `recetario-gestion:${base.db.name}`)).toBe(true)
  if (orden === 'lote primero') {
    expect(resultados).toEqual([[{ id: fila.id, estado: 'guardada' }], 'archivado'])
    expect(JSON.parse((await base.registros.findOne(punto.id).exec())!.contenido).archivado).toBe(true)
    expect((await base.fotos.find().exec())).toHaveLength(1)
  } else {
    expect(resultados[0]).toBe('eliminado')
    expect(resultados[1]).toEqual([{ id: fila.id, estado: 'fallida', mensaje: expect.stringContaining('lugar') }])
    expect(await base.registros.findOne(`catalogo:${fila.id}`).exec()).toBeNull()
    expect(await base.fotos.find().exec()).toHaveLength(0)
  }
})
