import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { abrirBase, version, type Base } from './base'
import {
  altaOpcionIngrediente, altaPuntoVenta, editarOpcionIngrediente, editarPuntoVenta, leerCatalogos, nombresIngrediente,
  resolverSugerenciaIngrediente, validarAsignacionesIngrediente,
} from './catalogos'
import type { ItemCatalogo, PuntoVenta } from '../lib/tipos'

const usuario = 'local'
let base: Base

beforeEach(async () => { base = await abrirBase(`prueba-${crypto.randomUUID()}`, false) })
afterEach(async () => { await base.db.remove() })

function insertar(id: string, contenido: object) {
  return base.registros.insert({ id, contenido: JSON.stringify(contenido), creado_por: usuario, ...version(usuario) })
}

function ingrediente(id: string, cambios: Partial<ItemCatalogo> = {}): ItemCatalogo {
  return {
    id, nombre: id, tipo: 'ingrediente', marca: ' Cañuelas ', categoria: 'Harinas',
    presentacion: { cantidad: 1, unidad: 'kg' }, merma: 0.1, usos: [], tono: '#fff',
    fotoId: 'foto-1', precios: [{ precio: 12, puntoId: 'historico', fecha: '2026-12-12' }],
    puntoPreferidoId: 'historico', ...cambios,
  }
}

it('proyecta fichas históricas sin reescribirlas y usa IDs estables para variantes inequívocas', async () => {
  const historico = ingrediente('a')
  const doc = await insertar('catalogo:a', historico)
  await insertar('catalogo:b', ingrediente('b', { marca: 'CAÑUELAS', categoria: ' harinas ' }))
  await insertar('catalogo:c', ingrediente('c', { marca: 'Canuelas', categoria: ' Sin  categoría ' }))
  await insertar('catalogo:d', ingrediente('d', { marca: undefined, categoria: '' }))
  await insertar('catalogo:e', ingrediente('e', { tipo: 'insumo', marca: 'Solo insumo', categoria: 'Envases' }))
  await insertar('receta:r', { categoria: 'Dulce' })
  const primera = await leerCatalogos(base)
  expect(primera.marcas.map(({ nombre }) => nombre)).toEqual(expect.arrayContaining(['Cañuelas', 'Canuelas']))
  expect(primera.marcas).toHaveLength(2)
  expect(primera.categorias.map(({ nombre }) => nombre)).toEqual(['Harinas'])
  const [a, b, c, d, e] = primera.fichas
  expect(a).toMatchObject(historico)
  expect(a.marcaId).toBe(b.marcaId)
  expect(a.categoriaId).toBe(b.categoriaId)
  expect(a.marcaId).not.toBe(c.marcaId)
  expect(c.categoriaId).toBeUndefined()
  expect(d.marcaId).toBeUndefined()
  expect(e.categoriaId).toBeUndefined()

  const precioNuevo = { ...historico.precios[0], precio: 44 }
  await doc.incrementalPatch({ contenido: JSON.stringify({ ...historico, precios: [precioNuevo] }), ...version(usuario, doc.editado) })
  const segunda = await leerCatalogos(base)
  expect(segunda.marcas).toEqual(primera.marcas)
  expect(segunda.categorias).toEqual(primera.categorias)
  expect(segunda.fichas[0]).toMatchObject({ marcaId: a.marcaId, precios: [precioNuevo] })
  expect(await leerCatalogos(base)).toEqual(segunda)
  expect(JSON.parse((await base.registros.findOne('catalogo:a').exec())!.contenido)).toEqual({ ...historico, precios: [precioNuevo] })
})

it('da de alta opciones independientes y conserva la precedencia de su ID al renombrar o desactivar', async () => {
  await insertar('catalogo:a', ingrediente('a'))
  const anterior = await leerCatalogos(base)
  const [primera, segunda] = await Promise.all([
    altaOpcionIngrediente(base, usuario, 'marca', 'CAÑUELAS'),
    altaOpcionIngrediente(base, usuario, 'marca', 'Cañuelas'),
  ])
  expect(primera).toEqual(segunda)
  expect(primera.id).toBe(anterior.marcas[0].id)
  const categoria = await altaOpcionIngrediente(base, usuario, 'categoria', 'Semillas')
  await expect(altaOpcionIngrediente(base, usuario, 'categoria', ' sin  categoría ')).rejects.toThrow()
  const doc = await base.registros.findOne('marca:' + primera.id).exec()
  await doc!.incrementalPatch({ contenido: JSON.stringify({ ...primera, nombre: 'Molino Nuevo' }) })
  const renombrado = await leerCatalogos(base)
  expect(renombrado.marcas).toEqual([{ ...primera, nombre: 'Molino Nuevo' }])
  expect(renombrado.fichas[0]).toMatchObject({ marca: ' Cañuelas ', marcaId: primera.id })
  expect(renombrado.categorias).toContainEqual(categoria)
  await doc!.incrementalPatch({ contenido: JSON.stringify({ ...primera, nombre: 'Molino Nuevo', activa: false }) })
  const inactivo = await leerCatalogos(base)
  expect(inactivo.marcas).toEqual([])
  expect(inactivo.fichas[0]).toMatchObject({ marca: ' Cañuelas ', marcaId: primera.id })
  expect(inactivo.opcionesPorId.get(primera.id)?.nombre).toBe('Molino Nuevo')
  expect(await altaOpcionIngrediente(base, usuario, 'marca', 'Molino Nuevo')).toEqual(inactivo.opcionesPorId.get(primera.id))
  expect(await altaOpcionIngrediente(base, usuario, 'marca', 'Cañuelas')).toEqual(inactivo.opcionesPorId.get(primera.id))
  expect((await leerCatalogos(base)).marcas).toEqual([])
})

it('resuelve sugerencias externas sin materializarlas ni seleccionar opciones inactivas', async () => {
  const activa = await altaOpcionIngrediente(base, usuario, 'marca', 'Molino')
  const anterior = await altaOpcionIngrediente(base, usuario, 'categoria', 'Harinas')
  const doc = await base.registros.findOne('categoria:' + anterior.id).exec()
  await doc!.incrementalPatch({ contenido: JSON.stringify({ ...anterior, nombre: 'Mezclas', activa: false }) })
  const catalogos = await leerCatalogos(base)
  expect(await resolverSugerenciaIngrediente(catalogos, 'marca', ' MOLINO ')).toEqual(activa)
  expect(await resolverSugerenciaIngrediente(catalogos, 'categoria', 'Harinas')).toBeUndefined()
  expect(await resolverSugerenciaIngrediente(catalogos, 'categoria', ' mezclas ')).toBeUndefined()
  expect(await resolverSugerenciaIngrediente(catalogos, 'categoria', ' Sin  categoría ')).toBeUndefined()
  const nueva = await resolverSugerenciaIngrediente(catalogos, 'categoria', ' QA   Cacao ')
  expect(nueva).toEqual({ nombre: 'QA Cacao' })
  expect(await leerCatalogos(base)).toEqual(catalogos)
  await insertar('catalogo:confirmada', ingrediente('confirmada', { marca: activa.nombre, marcaId: activa.id, categoria: nueva!.nombre }))
  const confirmada = await leerCatalogos(base)
  expect(confirmada.categorias).toEqual([{ id: confirmada.fichas[0].categoriaId, nombre: 'QA Cacao', activa: true }])
  expect((await base.registros.find().exec()).filter(({ id }) => id.startsWith('categoria:'))).toHaveLength(1)
})

it('rechaza asignaciones nuevas contra el estado local vigente y conserva las históricas sin cambios', async () => {
  const marca = await altaOpcionIngrediente(base, usuario, 'marca', 'Cañuelas')
  const categoria = await altaOpcionIngrediente(base, usuario, 'categoria', 'Harinas')
  const anterior = ingrediente('historica', { categoriaId: categoria.id })
  await insertar('catalogo:historica', anterior)
  const borrador = ingrediente('nueva', { marcaId: marca.id })
  await expect(validarAsignacionesIngrediente(base, borrador, false)).resolves.toEqual(borrador)
  for (const [tipo, opcion] of [['marca', marca], ['categoria', categoria]] as const) {
    const doc = await base.registros.findOne(`${tipo}:${opcion.id}`).exec()
    await doc!.incrementalPatch({ contenido: JSON.stringify({ ...opcion, activa: false }) })
  }
  await expect(validarAsignacionesIngrediente(base, borrador, false)).rejects.toMatchObject({ tipo: 'marca' })
  await expect(validarAsignacionesIngrediente(base, { ...borrador, marcaId: undefined, marca: undefined }, false))
    .rejects.toMatchObject({ tipo: 'categoria' })
  const salto = { ...borrador, marca: undefined, marcaId: undefined, categoria: 'Sin categoría' }
  await expect(validarAsignacionesIngrediente(base, salto, false)).resolves.toEqual(salto)
  await expect(validarAsignacionesIngrediente(base, { ...anterior, marcaId: marca.id, nombre: 'Editada' }, true))
    .resolves.toEqual({ ...anterior, nombre: 'Editada' })
  await expect(validarAsignacionesIngrediente(base, { ...anterior, marcaId: 'ausente' }, true))
    .rejects.toMatchObject({ tipo: 'marca' })
})

it.each(['marca', 'categoria'] as const)('renombra una %s derivada al mismo ID sin escribir fichas históricas', async (tipo) => {
  const doc = await insertar('catalogo:a', ingrediente('a'))
  const contenido = doc.contenido
  const anterior = await leerCatalogos(base)
  const opcion = (tipo === 'marca' ? anterior.marcas : anterior.categorias)[0]
  const nueva = await editarOpcionIngrediente(base, usuario, tipo, opcion.id, '  Nombre   nuevo  ')
  expect(nueva).toEqual({ ...opcion, nombre: 'Nombre nuevo' })
  expect((await base.registros.findOne(`${tipo}:${opcion.id}`).exec())?.creado_por).toBe(usuario)
  expect((await base.registros.findOne('catalogo:a').exec())?.contenido).toBe(contenido)
  const nombreBase = base.db.name
  await base.db.close()
  base = await abrirBase(nombreBase, false)
  const lectura = await leerCatalogos(base)
  expect((tipo === 'marca' ? lectura.marcas : lectura.categorias)).toEqual([nueva])
  expect(nombresIngrediente(lectura.fichas[0], lectura.opcionesPorId)[tipo]).toBe(nueva.nombre)
  expect(lectura.fichas[0][tipo === 'marca' ? 'marcaId' : 'categoriaId']).toBe(opcion.id)
})

it('rechaza colisiones con nombres derivados, inactivos y la identidad original de una opción renombrada', async () => {
  await insertar('catalogo:a', ingrediente('a'))
  const opcion = await altaOpcionIngrediente(base, usuario, 'marca', 'Primera')
  const otra = await altaOpcionIngrediente(base, usuario, 'marca', 'Reservada')
  await editarOpcionIngrediente(base, usuario, 'marca', otra.id, 'Renombrada')
  await (await base.registros.findOne(`marca:${otra.id}`).exec())!.incrementalPatch({
    contenido: JSON.stringify({ ...otra, nombre: 'Renombrada', activa: false }),
  })
  for (const nombre of [' CAÑUELAS ', ' renombrada ', 'RESERVADA']) {
    await expect(editarOpcionIngrediente(base, usuario, 'marca', opcion.id, nombre)).rejects.toThrow('otra')
  }
  expect((await leerCatalogos(base)).opcionesPorId.get(opcion.id)).toEqual(opcion)
  await expect(editarOpcionIngrediente(base, usuario, 'marca', opcion.id, 'CANUELAS')).resolves.toMatchObject({ nombre: 'CANUELAS' })
})

it('valida nombres e IDs y conserva el estado de la opción editada', async () => {
  const opcion = await altaOpcionIngrediente(base, usuario, 'categoria', 'Harinas')
  for (const nombre of ['', '   ', ' Sin  categoría ']) {
    await expect(editarOpcionIngrediente(base, usuario, 'categoria', opcion.id, nombre)).rejects.toThrow()
  }
  await expect(editarOpcionIngrediente(base, usuario, 'marca', opcion.id, 'Otra')).rejects.toThrow('disponible')
  await expect(editarOpcionIngrediente(base, usuario, 'categoria', 'ausente', 'Otra')).rejects.toThrow('disponible')
  const doc = (await base.registros.findOne(`categoria:${opcion.id}`).exec())!
  const editado = doc.editado
  const revision = doc.revision
  await doc.incrementalPatch({
    contenido: JSON.stringify({ ...opcion, activa: false, extra: { conservado: true } }),
  })
  expect(await editarOpcionIngrediente(base, 'editor', 'categoria', opcion.id, 'Mezclas'))
    .toMatchObject({ activa: false, extra: { conservado: true } })
  const guardado = (await base.registros.findOne(`categoria:${opcion.id}`).exec())!
  expect(guardado.creado_por).toBe(usuario)
  expect(guardado.editado_por).toBe('editor')
  expect(guardado.editado).toBeGreaterThan(editado)
  expect(guardado.revision).not.toBe(revision)
})

it('serializa renombrados que compiten por un nombre en la misma base', async () => {
  const a = await altaOpcionIngrediente(base, usuario, 'marca', 'Primera')
  const b = await altaOpcionIngrediente(base, usuario, 'marca', 'Segunda')
  const resultados = await Promise.allSettled([
    editarOpcionIngrediente(base, usuario, 'marca', a.id, 'Destino'),
    editarOpcionIngrediente(base, usuario, 'marca', b.id, ' destino '),
  ])
  expect(resultados.map(({ status }) => status)).toEqual(['fulfilled', 'rejected'])
})

it('admite lugares históricos y exige distinción de sucursales para altas homónimas', async () => {
  const anterior: PuntoVenta = { id: 'historico', nombre: 'La Feria', notas: 'Histórico' }
  const incompleto: PuntoVenta = { id: 'incompleto', nombre: 'La Feria' }
  await insertar('punto:historico', anterior)
  await insertar('punto:incompleto', incompleto)
  await insertar('catalogo:a', ingrediente('a'))
  const sucursal = {
    id: 'sucursal', nombre: ' la  FERIA ', localidad: 'Centro',
    mapsUrl: 'https://www.google.com/maps/place/Centro',
  }
  await expect(altaPuntoVenta(base, usuario, { ...sucursal, localidad: undefined })).rejects.toThrow()
  await expect(altaPuntoVenta(base, usuario, { ...sucursal, mapsUrl: 'https://google.com.example/maps' })).rejects.toThrow()
  const [primera, duplicada] = await Promise.allSettled([
    altaPuntoVenta(base, usuario, sucursal),
    altaPuntoVenta(base, usuario, { ...sucursal, id: 'duplicada' }),
  ])
  expect(duplicada.status).toBe('rejected')
  if (primera.status === 'rejected') throw primera.reason
  const creado = primera.value
  expect(await altaPuntoVenta(base, usuario, sucursal)).toEqual(creado)
  await expect(altaPuntoVenta(base, usuario, { ...sucursal, id: 'otra', localidad: 'Pocitos' })).rejects.toThrow()
  await expect(altaPuntoVenta(base, usuario, {
    ...sucursal, id: 'otra', mapsUrl: 'https://maps.app.goo.gl/otra',
  })).rejects.toThrow()
  const otra = await altaPuntoVenta(base, usuario, {
    id: 'otra', nombre: 'La Feria', notas: 'Frente a la plaza', mapsUrl: 'https://maps.app.goo.gl/otra',
  })
  const lectura = await leerCatalogos(base)
  expect(lectura.puntos).toHaveLength(4)
  expect(lectura.puntos).toEqual(expect.arrayContaining([anterior, incompleto, creado, otra]))
  expect(lectura.fichas[0].precios[0].puntoId).toBe(anterior.id)
})

it('rechaza un ID vacío y solo acepta un reintento con el mismo lugar', async () => {
  const punto = { id: 'lugar', nombre: 'Feria', localidad: 'Cordón' }
  await expect(altaPuntoVenta(base, usuario, { ...punto, id: '  ' })).rejects.toThrow('identificador')
  const guardado = await altaPuntoVenta(base, usuario, punto)
  await expect(altaPuntoVenta(base, usuario, { ...punto, nombre: ' FERIA ' })).resolves.toEqual(guardado)
  await expect(altaPuntoVenta(base, usuario, { ...punto, localidad: 'Centro' })).rejects.toThrow('otros datos')
  expect((await leerCatalogos(base)).puntos).toEqual([guardado])
})

it('compara enlaces de sucursales sin seguimiento y conserva los parámetros de destino', async () => {
  const punto = {
    id: 'lugar', nombre: 'Feria', localidad: 'Cordón',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Cordón&gclid=ejemplo',
  }
  const guardado = await altaPuntoVenta(base, usuario, punto)
  const otra = {
    ...punto, id: 'otra', localidad: 'Centro',
    mapsUrl: 'https://www.google.com/maps/search/?utm_source=prueba&query=Cordón&api=1&g_st=ic',
  }
  await expect(altaPuntoVenta(base, usuario, otra)).rejects.toThrow('enlace de Google Maps distintos')
  await expect(altaPuntoVenta(base, usuario, { ...punto, mapsUrl: otra.mapsUrl })).resolves.toEqual(guardado)
  await expect(altaPuntoVenta(base, usuario, { ...otra, mapsUrl: otra.mapsUrl.replace('Cordón', 'Centro') })).resolves.toMatchObject({ id: 'otra' })
})

it('edita con el ID original y admite guardar un histórico homónimo incompleto', async () => {
  const historico = { id: 'historico', nombre: 'Feria' }
  await insertar('punto:historico', historico)
  await insertar('punto:otro', { id: 'otro', nombre: 'Feria' })
  await insertar('catalogo:a', ingrediente('a'))
  await expect(editarPuntoVenta(base, usuario, { ...historico, nombre: ' FERIA ' })).resolves.toMatchObject({ id: historico.id })
  await expect(editarPuntoVenta(base, usuario, { ...historico, localidad: 'Centro' })).rejects.toThrow('sucursal')
  const actualizado = await editarPuntoVenta(base, usuario, { ...historico, nombre: 'Mercado', localidad: 'Centro' })
  const { fichas, puntos } = await leerCatalogos(base)
  expect(puntos).toContainEqual(actualizado)
  expect(fichas[0].precios).toEqual(ingrediente('a').precios)
  expect(fichas[0].puntoPreferidoId).toBe(historico.id)
})
