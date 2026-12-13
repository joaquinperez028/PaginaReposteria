import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ItemCatalogo } from '../lib/tipos'
import { aplicar, guardarLoteFoto } from './almacen'
import { abrirBase, type Base } from './base'
import { leerCatalogos } from './catalogos'
import { prepararFotoLote } from './fotos'
import type { FilaFotoLote } from './loteFoto'

const usuario = 'local'
const jpeg = 'data:image/jpeg;base64,YQ=='
let base: Base

beforeEach(async () => { base = await abrirBase(`prueba-${crypto.randomUUID()}`, false) })
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await base.db.remove()
})

function fila(nombre: string): FilaFotoLote {
  return { id: crypto.randomUUID(), nombre, cantidad: 500, unidad: 'g', importe: 99, fecha: '2026-12-13' }
}

async function fichas(): Promise<ItemCatalogo[]> {
  return (await base.registros.find().exec()).map((doc) => JSON.parse(doc.contenido))
}

it('prepara y descarta un borrador sin escribir en el almacenamiento', async () => {
  const blob = new Blob(['a'], { type: 'image/jpeg' })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close: vi.fn() }))
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
    toBlob: (resolver: (foto: Blob) => void) => resolver(blob),
  }) })
  vi.stubGlobal('FileReader', class {
    result = jpeg
    onload?: () => void
    readAsDataURL() { this.onload?.() }
  })

  expect(await prepararFotoLote(blob)).toEqual({ id: expect.any(String), datos: jpeg })
  expect(await base.registros.find().exec()).toHaveLength(0)
  expect(await base.fotos.find().exec()).toHaveLength(0)
})

it('conserva el éxito parcial, reintenta con los mismos IDs y reemplaza solo la referencia editada', async () => {
  const foto = { id: crypto.randomUUID(), datos: jpeg }
  const harina = { ...fila(' Harina '), marca: { nombre: ' Marca ' } }
  const azucar = { ...fila('Azúcar'), puntoId: 'tienda', importe: 0 }
  const insertar = base.registros.insert.bind(base.registros)
  vi.spyOn(base.registros, 'insert').mockImplementation(async (registro) => {
    if (registro.id === `catalogo:${azucar.id}`) throw new Error('Error de almacenamiento simulado')
    return insertar(registro)
  })
  expect(await guardarLoteFoto(base, usuario, foto, [azucar, harina])).toEqual([
    { id: azucar.id, estado: 'fallida', mensaje: expect.any(String) },
    { id: harina.id, estado: 'guardada' },
  ])
  const original = await base.registros.findOne(`catalogo:${harina.id}`).exec()
  expect(await fichas()).toHaveLength(1)
  expect((await leerCatalogos(base)).marcas.map(({ nombre }) => nombre)).toEqual(['Marca'])
  vi.restoreAllMocks()

  await Promise.all(Array.from({ length: 2 }, async () => {
    expect(await guardarLoteFoto(base, usuario, foto, [harina, azucar])).toEqual([
      { id: harina.id, estado: 'guardada' }, { id: azucar.id, estado: 'guardada' },
    ])
  }))
  expect((await base.registros.findOne(`catalogo:${harina.id}`).exec())?.revision).toBe(original?.revision)
  expect(await base.fotos.find().exec()).toHaveLength(1)
  const items = await fichas()
  expect(items).toHaveLength(2)
  expect(items.every((item) => item.fotoId === foto.id && item.foto === undefined)).toBe(true)
  const editada = items.find((item) => item.id === azucar.id)!
  expect(editada.precios).toEqual([{
    precio: 0, presentacion: { cantidad: 500, unidad: 'g' }, fecha: '2026-12-13T00:00:00',
    fuente: 'manual', puntoId: 'tienda',
  }])
  await aplicar(base, usuario, { tipo: 'editarItem', item: editada, editarEnvase: false, foto: 'data:image/jpeg;base64,Yg==' })
  const actualizadas = await fichas()
  expect(actualizadas.find((item) => item.id === harina.id)?.fotoId).toBe(foto.id)
  const reemplazoId = actualizadas.find((item) => item.id === azucar.id)!.fotoId!
  expect(reemplazoId).not.toBe(foto.id)
  expect((await base.fotos.findOne(reemplazoId).exec())?.datos).toBe('data:image/jpeg;base64,Yg==')
  expect((await base.fotos.findOne(foto.id).exec())?.datos).toBe(jpeg)
  expect(await base.fotos.find().exec()).toHaveLength(2)
  expect(await guardarLoteFoto(base, usuario, foto, [azucar])).toEqual([{ id: azucar.id, estado: 'guardada' }])
  expect(await fichas()).toEqual(actualizadas)
})

it('evita persistir una foto para filas inválidas y rechaza cambiar los datos de una foto guardada', async () => {
  const foto = { id: crypto.randomUUID(), datos: jpeg }
  const borrador = fila('')
  expect(await guardarLoteFoto(base, usuario, foto, [borrador])).toEqual([
    { id: borrador.id, estado: 'fallida', mensaje: 'Ingresá el nombre del ingrediente.' },
  ])
  expect(await base.fotos.find().exec()).toHaveLength(0)
  await guardarLoteFoto(base, usuario, foto, [{ ...borrador, nombre: 'Harina' }])
  const otra = fila('Azúcar')
  expect(await guardarLoteFoto(base, usuario, { ...foto, datos: 'data:image/jpeg;base64,Yg==' }, [otra])).toEqual([
    { id: otra.id, estado: 'fallida', mensaje: expect.any(String) },
  ])
  expect(await fichas()).toHaveLength(1)
  expect((await base.fotos.findOne(foto.id).exec())?.datos).toBe(jpeg)
})
