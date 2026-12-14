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

it('rechaza archivar revisiones distintas y conserva compra remota y copia local con reloj adelantado', async () => {
  const local = await insertar('catalogo:revision', { ...ficha(), id: 'revision', precios: [] })
  await local.incrementalPatch({ editado: Number.MAX_SAFE_INTEGER - 5 })
  const compra = { precio: 123, fecha: '2026-12-13', puntoId: 'remoto' }
  const remoto = { ...local.toJSON(), editado: 42, revision: crypto.randomUUID(),
    contenido: JSON.stringify({ ...ficha(), id: 'revision', precios: [compra], archivado: true }), _modified: '2026-12-13T00:00:00Z' }
  vi.stubGlobal('navigator', { locks: navigator.locks, onLine: true })
  let llamadasRpc = 0
  const cliente = createClient('http://prueba.invalid', 'clave-sintetica', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async entrada => { if (String(entrada).includes('/rpc/')) llamadasRpc++
      return new Response(JSON.stringify(String(entrada).includes('/rpc/') ? 'archivado' : remoto),
        { status: 200, headers: { 'Content-Type': 'application/json' } }) } },
  })
  await expect(darBajaCompartida(base, cliente, local.id)).rejects.toThrow('La baja no se ejecutó')
  expect(llamadasRpc).toBe(0)
  const guardado = (await base.registros.findOne(local.id).exec())!
  expect(JSON.parse(guardado.contenido).precios).toEqual([])
  expect(guardado.revision).toBe(local.revision)
  expect(guardado.editado).toBe(Number.MAX_SAFE_INTEGER - 5)
  const conservados = await base.conflictos.find().exec()
  expect(conservados).toHaveLength(1)
  expect(JSON.parse(JSON.parse(conservados[0].remoto).contenido).precios).toEqual([compra])
  expect(JSON.parse(conservados[0].local).editado).toBe(Number.MAX_SAFE_INTEGER - 5)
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
  let confirmada = false
  const cliente = createClient('http://prueba.invalid', 'clave-sintetica', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async entrada => {
      if (String(entrada).includes('/rpc/')) { confirmada = true; return new Response(JSON.stringify('archivado'), { status: 200, headers: { 'Content-Type': 'application/json' } }) }
      return confirmada ? new Response(JSON.stringify({ message: 'Corte sintético' }), { status: 503 })
        : new Response(JSON.stringify(local.toJSON()), { status: 200, headers: { 'Content-Type': 'application/json' } })
    } },
  })
  await expect(darBajaCompartida(base, cliente, local.id)).rejects.toThrow('falta recibir su estado')
  expect((await base.registros.findOne(local.id).exec())!.toJSON()).toEqual(local.toJSON())
})

it('archiva cuando las revisiones pertinentes están confirmadas y envía sus expectativas al servidor', async () => {
  const local = await insertar('catalogo:revision', { ...ficha(), id: 'revision', precios: [{ precio: 25, fecha: '2026-12-13' }] })
  let servidor = local.toJSON(), llamadas = 0
  vi.stubGlobal('navigator', { locks: navigator.locks, onLine: true })
  const cliente = createClient('http://prueba.invalid', 'clave-sintetica', { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (entrada, opciones) => {
      if (String(entrada).includes('/rpc/')) {
        const pedido = JSON.parse(String(opciones?.body))
        expect(pedido.revisiones_esperadas).toEqual({ [local.id]: local.revision })
        servidor = { ...servidor, revision: crypto.randomUUID(), contenido: JSON.stringify({ ...JSON.parse(servidor.contenido), archivado: true }) }
        llamadas++
        return new Response(JSON.stringify('archivado'), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify(servidor), { status: 200, headers: { 'Content-Type': 'application/json' } })
    } },
  })
  expect(await darBajaCompartida(base, cliente, local.id)).toBe('archivado')
  expect(llamadas).toBe(1)
  expect((await base.registros.findOne(local.id).exec())!.revision).toBe(servidor.revision)
  expect(JSON.parse((await base.registros.findOne(local.id).exec())!.contenido).precios[0].precio).toBe(25)
  expect(await base.conflictos.find().exec()).toHaveLength(0)
})

it('conserva el borrador cuando CAS rechaza una carrera después de la comprobación HTTP', async () => {
  const local = await insertar('catalogo:revision', { ...ficha(), id: 'revision', precios: [{ precio: 25, fecha: '2026-12-13' }] })
  let servidor = local.toJSON()
  vi.stubGlobal('navigator', { locks: navigator.locks, onLine: true })
  const cliente = createClient('http://prueba.invalid', 'clave-sintetica', { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (entrada, opciones) => {
      if (String(entrada).includes('/rpc/')) {
        expect(JSON.parse(String(opciones?.body)).revisiones_esperadas[local.id]).toBe(local.revision)
        servidor = { ...servidor, revision: crypto.randomUUID(), contenido: JSON.stringify({ ...JSON.parse(servidor.contenido), precios: [{ precio: 90, fecha: '2026-12-13' }] }) }
        return new Response(JSON.stringify({ code: '40001', message: 'Cambió la revisión' }), { status: 409 })
      }
      return new Response(JSON.stringify(servidor), { status: 200, headers: { 'Content-Type': 'application/json' } })
    } },
  })
  await expect(darBajaCompartida(base, cliente, local.id)).rejects.toThrow('Cambió una revisión')
  expect(JSON.parse(servidor.contenido).archivado).toBeUndefined()
  expect((await base.registros.findOne(local.id).exec())!.toJSON()).toEqual(local.toJSON())
  const [copia] = await base.conflictos.find().exec()
  expect(JSON.parse(JSON.parse(copia.local).contenido).precios[0].precio).toBe(25)
  expect(JSON.parse(JSON.parse(copia.remoto).contenido).precios[0].precio).toBe(90)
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
