import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { abrirBase, version, type Base, type Registro } from './base'
import { consultarGestion, darBajaLocal, prepararRecetaPendiente } from './gestion'
import { leerCatalogos } from './catalogos'
import { registrosEjemplo } from './ejemplo'
import type { Receta } from '../lib/tipos'
import { aplicar } from './almacen'
import { calcularReceta } from '../lib/receta'

let base: Base
beforeEach(async () => { base = await abrirBase(`gestion-${crypto.randomUUID()}`, false) })
afterEach(async () => { await base.db.remove() })
const insertar = (id: string, dato: object) => base.registros.insert({ id, contenido: JSON.stringify(dato), creado_por: 'local', ...version('local') })

it('cuenta recetas, compras y preferencias de lugar sin modificar el snapshot', async () => {
  await base.registros.bulkInsert(registrosEjemplo('local'))
  const ficha = JSON.parse((await base.registros.findOne('catalogo:harina').exec())!.contenido)
  await insertar('catalogo:preferencia', { ...ficha, id: 'preferencia', puntoPreferidoId: 'tienda-inglesa' })
  const antes = (await base.registros.find().exec()).map(d => d.toJSON())
  const ingrediente = await consultarGestion(base, 'catalogo:harina')
  expect(ingrediente.referencias.filter(r => r.campo.endsWith('itemId'))).toHaveLength(4)
  expect(ingrediente.comprasPropias).toBe(1)
  const lugar = await consultarGestion(base, 'punto:tienda-inglesa')
  expect(lugar.referencias.some(r => r.campo === 'puntoPreferidoId')).toBe(true)
  expect(lugar.referencias.some(r => r.campo.includes('precios'))).toBe(true)
  expect((await base.registros.find().exec()).map(d => d.toJSON())).toEqual(antes)
})

it('cuenta referencias legacy de opciones, conserva archivados e ignora categorías de insumos y recetas', async () => {
  await base.registros.bulkInsert(registrosEjemplo('local'))
  const opcion = (await leerCatalogos(base)).categorias.find(o => o.nombre === 'Harinas')!
  const antes = await consultarGestion(base, `categoria:${opcion.id}`)
  expect(antes.referencias.map(r => r.registroId).sort()).toEqual(['catalogo:harina', 'catalogo:maicena'])
  await (await base.registros.findOne('catalogo:harina').exec())!.incrementalModify((r: Registro) => ({
    ...r, contenido: JSON.stringify({ ...JSON.parse(r.contenido), archivado: true }),
  }))
  expect((await consultarGestion(base, `categoria:${opcion.id}`)).referencias).toEqual(antes.referencias)
})

it('archiva los referenciados preservando datos y fotos, y deja tombstone mínimo en los libres', async () => {
  await base.registros.bulkInsert(registrosEjemplo('local'))
  const harina = (await base.registros.findOne('catalogo:harina').exec())!
  const anterior = JSON.parse(harina.contenido)
  expect(await darBajaLocal(base, 'local', harina.id)).toBe('archivado')
  expect(JSON.parse((await base.registros.findOne(harina.id).exec())!.contenido)).toEqual({ ...anterior, archivado: true })
  await insertar('catalogo:libre', { ...anterior, id: 'libre', precios: [], fotoId: 'foto-compartida' })
  await base.fotos.insert({ id: 'foto-compartida', datos: 'data:image/jpeg;base64,AA==', subida: false })
  expect(await darBajaLocal(base, 'local', 'catalogo:libre')).toBe('eliminado')
  expect(JSON.parse((await base.registros.findOne('catalogo:libre').exec())!.contenido))
    .toEqual({ id: 'libre', nombre: anterior.nombre, bajaDefinitiva: true })
  expect(await base.fotos.findOne('foto-compartida').exec()).not.toBeNull()
  expect((await leerCatalogos(base)).fichas.some(i => i.id === 'libre')).toBe(false)
})

it('materializa y archiva opciones derivadas; una opción libre eliminada no vuelve a estar activa', async () => {
  await base.registros.bulkInsert(registrosEjemplo('local'))
  const opcion = (await leerCatalogos(base)).marcas.find(o => o.nombre === 'Cañuelas')!
  expect(await darBajaLocal(base, 'local', `marca:${opcion.id}`)).toBe('archivado')
  expect((await leerCatalogos(base)).opcionesPorId.get(opcion.id)?.activa).toBe(false)
  await insertar('marca:libre', { id: 'libre', nombre: 'Marca libre', activa: true })
  expect(await darBajaLocal(base, 'local', 'marca:libre')).toBe('eliminado')
  expect((await leerCatalogos(base)).marcas.some(o => o.id === 'libre')).toBe(false)
  expect((await leerCatalogos(base)).opcionesPorId.get('libre')).toMatchObject({ activa: false, bajaDefinitiva: true })
})

it('preserva la línea tardía como pendiente sin revivir la ficha y permite corregirla', () => {
  const receta = registrosEjemplo('local').find(r => r.id.startsWith('receta:'))!
  const dato = JSON.parse(receta.contenido) as Receta
  const itemId = dato.lineas[0].itemId
  const bajas = new Map([[itemId, 'Ingrediente borrado']])
  const pendiente = prepararRecetaPendiente(dato, bajas)
  expect(pendiente.lineas[0]).toEqual({ ...dato.lineas[0], pendiente: { motivo: 'ingredienteEliminado', nombre: 'Ingrediente borrado' } })
  expect(prepararRecetaPendiente({ ...pendiente, lineas: [{ ...pendiente.lineas[0], itemId: 'reemplazo' }] }, bajas).lineas[0].pendiente).toBeUndefined()
  expect(dato.lineas[0].pendiente).toBeUndefined()
})

it('costea como incompleta una receta con una línea ausente y permite quitar o reemplazar sin perder otras líneas', async () => {
  await base.registros.bulkInsert(registrosEjemplo('local'))
  const registro = (await base.registros.find().exec()).find(r => r.id.startsWith('receta:'))!
  const receta = JSON.parse(registro.contenido) as Receta
  const pendiente = { id: 'pendiente', itemId: 'eliminado', cantidad: 42, unidad: 'g' as const, nota: 'Dato conservado' }
  await registro.incrementalPatch({ contenido: JSON.stringify({ ...receta, lineas: [...receta.lineas, pendiente] }) })
  const catalogo = (await leerCatalogos(base)).fichas
  expect(calcularReceta({ ...receta, lineas: [...receta.lineas, pendiente] }, catalogo, []).pendientes).toEqual([pendiente])
  await aplicar(base, 'local', { tipo: 'resolverLinea', recetaId: receta.id, lineaId: pendiente.id,
    reemplazo: { id: pendiente.id, itemId: 'harina', cantidad: 20, unidad: 'g' } })
  let guardada = JSON.parse((await base.registros.findOne(registro.id).exec())!.contenido) as Receta
  expect(guardada.lineas.slice(0, receta.lineas.length)).toEqual(receta.lineas)
  expect(guardada.lineas.at(-1)?.nota).toBe(pendiente.nota)
  expect(calcularReceta(guardada, catalogo, []).pendientes).toEqual([])
  await aplicar(base, 'local', { tipo: 'resolverLinea', recetaId: receta.id, lineaId: pendiente.id })
  guardada = JSON.parse((await base.registros.findOne(registro.id).exec())!.contenido) as Receta
  expect(guardada.lineas).toEqual(receta.lineas)
})

it('un tombstone remoto gana a ediciones antiguas incluso con reloj adelantado', async () => {
  const normal = { id: 'catalogo:a', contenido: '{"id":"a","nombre":"Viejo"}', creado_por: 'autor', ...version('editor'), _deleted: false }
  const baja = { ...normal, editado: 1, revision: 'baja', contenido: '{"id":"a","nombre":"Viejo","bajaDefinitiva":true}' }
  const resultado = await base.registros.conflictHandler.resolve({ newDocumentState: normal, realMasterState: baja, assumedMasterState: undefined }, 'prueba')
  expect(resultado).toEqual(baja)
  const canonico = { ...normal, contenido: '{"id":"a","pendiente":true}' }
  expect(base.registros.conflictHandler.isEqual(normal, canonico, 'prueba')).toBe(false)
  expect(await base.registros.conflictHandler.resolve({ newDocumentState: normal, realMasterState: canonico, assumedMasterState: undefined }, 'prueba')).toEqual(canonico)
})

it('recrear un código con otro ID no reconecta la línea eliminada', async () => {
  await base.registros.bulkInsert(registrosEjemplo('local'))
  const harina = JSON.parse((await base.registros.findOne('catalogo:harina').exec())!.contenido)
  await insertar('catalogo:anterior', { ...harina, id: 'anterior', precios: [], codigo: 'codigo-recreado' })
  await darBajaLocal(base, 'local', 'catalogo:anterior')
  await aplicar(base, 'local', { tipo: 'agregarItem', item: { ...harina, id: 'nuevo', precios: [], codigo: 'codigo-recreado' } })
  const receta = JSON.parse(registrosEjemplo('local').find(r => r.id.startsWith('receta:'))!.contenido) as Receta
  const linea = { id: 'tardia', itemId: 'anterior', cantidad: 1, unidad: 'g' as const }
  expect(calcularReceta({ ...receta, lineas: [linea] }, (await leerCatalogos(base)).fichas, []).pendientes).toEqual([linea])
  expect((await leerCatalogos(base)).fichas.some(i => i.id === 'nuevo')).toBe(true)
})

it('el lugar archivado conserva compras existentes pero no acepta nuevas selecciones', async () => {
  await base.registros.bulkInsert(registrosEjemplo('local'))
  await darBajaLocal(base, 'local', 'punto:tienda-inglesa')
  const harina = JSON.parse((await base.registros.findOne('catalogo:harina').exec())!.contenido)
  await expect(aplicar(base, 'local', { tipo: 'agregarItem', item: { ...harina, id: 'nuevo', codigo: undefined } })).rejects.toThrow('lugar')
  const precio = { ...harina.precios[0], precio: 46 }
  await aplicar(base, 'local', { tipo: 'actualizarPrecio', itemId: harina.id, precio })
  expect(JSON.parse((await base.registros.findOne('catalogo:harina').exec())!.contenido).precios).toContainEqual(precio)
})
