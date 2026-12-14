import type { ItemCatalogo, PuntoVenta } from '../lib/tipos'
import { version, type Base, type Registro } from './base'

export type TipoOpcion = 'marca' | 'categoria'

export interface OpcionIngrediente {
  id: string
  nombre: string
  activa: boolean
  archivado?: boolean
  bajaDefinitiva?: boolean
}

function limpiar(texto?: string) {
  return (texto ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ')
}

function clave(texto?: string) {
  return limpiar(texto).toLocaleLowerCase('es-UY').normalize('NFC')
}

function claveOpcion(tipo: TipoOpcion, texto?: string) {
  const normalizado = clave(texto)
  return tipo === 'categoria' && normalizado === 'sin categoría' ? '' : normalizado
}

async function idOpcion(tipo: TipoOpcion, clave: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${tipo}:${clave}`))
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function leer<T>(registros: readonly Registro[], prefijo: string): T[] {
  return registros.filter(({ id }) => id.startsWith(`${prefijo}:`))
    .map(({ contenido }) => JSON.parse(contenido) as T)
}

function opcionesPersistidas(registros: readonly Registro[], tipo: TipoOpcion) {
  const opciones = leer<OpcionIngrediente>(registros, tipo)
    .map(opcion => opcion.bajaDefinitiva ? { ...opcion, activa: false } : opcion)
  const porId = new Map(opciones.map((opcion) => [opcion.id, opcion]))
  const porNombre = new Map(opciones.map((opcion) => [claveOpcion(tipo, opcion.nombre), opcion]))
  return { porId, porNombre }
}

export async function proyectarCatalogos(registros: readonly Registro[]) {
  const marcas = opcionesPersistidas(registros, 'marca')
  const categorias = opcionesPersistidas(registros, 'categoria')
  const vigentes = registros.filter(r => !JSON.parse(r.contenido).bajaDefinitiva)
  const fichas = leer<ItemCatalogo>(vigentes, 'catalogo')
  const ids = new Map<string, Promise<string>>()

  async function resolver(tipo: TipoOpcion, texto?: string, referencia?: string) {
    if (referencia) return referencia
    const normalizado = claveOpcion(tipo, texto)
    if (!normalizado) return undefined
    const claveId = `${tipo}:${normalizado}`
    let calculo = ids.get(claveId)
    if (!calculo) {
      calculo = idOpcion(tipo, normalizado)
      ids.set(claveId, calculo)
    }
    const id = await calculo
    const { porId, porNombre } = tipo === 'marca' ? marcas : categorias
    if (porId.has(id)) return id
    const persistida = porNombre.get(normalizado)
    if (persistida) return persistida.id
    porId.set(id, { id, nombre: limpiar(texto), activa: true })
    return id
  }

  // Orden estable para elegir el texto visible de las fichas equivalentes.
  fichas.sort((a, b) => a.id < b.id ? -1 : Number(a.id > b.id))
  const fichasResueltas = await Promise.all(fichas.map(async (ficha) => {
    if (ficha.tipo !== 'ingrediente') return ficha
    const [marcaId, categoriaId] = await Promise.all([
      resolver('marca', ficha.marca, ficha.marcaId),
      resolver('categoria', ficha.categoria, ficha.categoriaId),
    ])
    return { ...ficha, marcaId, categoriaId }
  }))
  const activas = (opciones: Map<string, OpcionIngrediente>) =>
    [...opciones.values()].filter(({ activa, bajaDefinitiva }) => activa && !bajaDefinitiva)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-UY') || a.id.localeCompare(b.id))

  return {
    fichas: fichasResueltas,
    marcas: activas(marcas.porId),
    categorias: activas(categorias.porId),
    opcionesPorId: new Map([...marcas.porId, ...categorias.porId]),
    opcionesPorTipo: { marca: marcas.porId, categoria: categorias.porId },
    opcionesPorNombre: { marca: marcas.porNombre, categoria: categorias.porNombre },
    puntos: leer<PuntoVenta>(vigentes, 'punto'),
  }
}

export async function resolverSugerenciaIngrediente(
  catalogos: Awaited<ReturnType<typeof proyectarCatalogos>>,
  tipo: TipoOpcion,
  texto?: string,
): Promise<{ id?: string; nombre: string } | undefined> {
  const normalizado = claveOpcion(tipo, texto)
  if (!normalizado) return undefined
  const opcion = await opcionPorTexto(catalogos, tipo, normalizado)
  if (opcion) return opcion.activa ? opcion : undefined
  return { nombre: limpiar(texto) }
}

async function opcionPorTexto(
  catalogos: Awaited<ReturnType<typeof proyectarCatalogos>>, tipo: TipoOpcion, normalizado: string,
) {
  return catalogos.opcionesPorId.get(await idOpcion(tipo, normalizado))
    ?? catalogos.opcionesPorNombre[tipo].get(normalizado)
}

export class Error_Opcion_Ingrediente extends Error {
  constructor(readonly tipo: TipoOpcion, nombre?: string) {
    const opcion = nombre ? `«${nombre}»` : tipo === 'marca' ? 'La marca elegida' : 'La categoría elegida'
    super(`${opcion} dejó de estar disponible. Elegí otra opción o quitá la selección.`)
  }
}

export async function validarAsignacionesIngrediente(base: Base, item: ItemCatalogo, editando: boolean) {
  if (item.tipo !== 'ingrediente') return item
  const registros = await base.registros.find().exec()
  const doc = registros.find(({ id }) => id === `catalogo:${item.id}`)
  if (doc && !editando) return item // Reintento de un alta que ya escribió la ficha.
  const anterior = doc ? JSON.parse(doc.contenido) as ItemCatalogo : undefined
  const catalogos = await proyectarCatalogos(registros)
  const resuelta = catalogos.fichas.find(({ id }) => id === item.id)
  const validado = { ...item }
  for (const [tipo, referencia] of [['marca', 'marcaId'], ['categoria', 'categoriaId']] as const) {
    const id = item[referencia]
    const texto = claveOpcion(tipo, item[tipo])
    const igual = anterior && (id
      ? id === resuelta?.[referencia]
      : !anterior[referencia] && texto === claveOpcion(tipo, anterior[tipo]))
    if (igual) {
      validado[referencia] = anterior[referencia]
      if (tipo === 'marca') validado.marca = anterior.marca
      else validado.categoria = anterior.categoria
      continue
    }
    const opcion = id ? catalogos.opcionesPorId.get(id) : texto ? await opcionPorTexto(catalogos, tipo, texto) : undefined
    if ((id || opcion) && !opcion?.activa) {
      throw new Error_Opcion_Ingrediente(tipo, opcion?.nombre ?? item[tipo])
    }
  }
  return validado
}

export function nombresIngrediente(ficha: ItemCatalogo, opciones: ReadonlyMap<string, OpcionIngrediente>) {
  const nombre = (id?: string) => id ? opciones.get(id)?.nombre : undefined
  return {
    marca: nombre(ficha.marcaId) ?? ficha.marca?.trim(),
    categoria: nombre(ficha.categoriaId) ?? (ficha.categoria?.trim() || 'Sin categoría'),
  }
}

export async function leerCatalogos(base: Base) {
  return proyectarCatalogos(await base.registros.find().exec())
}

async function insertar<T extends object>(base: Base, usuario: string, id: string, dato: T): Promise<T> {
  try {
    await base.registros.insert({ id, contenido: JSON.stringify(dato), creado_por: usuario, ...version(usuario) })
    return dato
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'CONFLICT') throw error
    const existente = await base.registros.findOne(id).exec()
    if (!existente) throw error
    return JSON.parse(existente.contenido) as T
  }
}

export async function altaOpcionIngrediente(base: Base, usuario: string, tipo: TipoOpcion, nombre: string) {
  return navigator.locks.request(`recetario-opciones:${base.db.name}:${tipo}`, async () => {
    const normalizado = claveOpcion(tipo, nombre)
    if (!normalizado) throw new Error('Ingresá un nombre para la opción del catálogo.')
    const id = await idOpcion(tipo, normalizado)
    const { porId, porNombre } = opcionesPersistidas(await base.registros.find().exec(), tipo)
    return porId.get(id) ?? porNombre.get(normalizado)
      ?? insertar(base, usuario, `${tipo}:${id}`, { id, nombre: limpiar(nombre), activa: true })
  })
}

export class Error_Edicion_Opcion extends Error {}

export async function editarOpcionIngrediente(base: Base, usuario: string, tipo: TipoOpcion, id: string, nombre: string) {
  return navigator.locks.request(`recetario-opciones:${base.db.name}:${tipo}`, async () => {
    const normalizado = claveOpcion(tipo, nombre)
    if (!normalizado) throw new Error_Edicion_Opcion('Ingresá un nombre para la opción del catálogo.')
    const catalogos = await leerCatalogos(base)
    const opciones = catalogos.opcionesPorTipo[tipo]
    const anterior = opciones.get(id)
    if (!anterior || anterior.bajaDefinitiva) throw new Error_Edicion_Opcion('La opción ya no está disponible.')
    const identidad = await idOpcion(tipo, normalizado)
    if ([...opciones.values()].some((otra) => otra.id !== id
      && (claveOpcion(tipo, otra.nombre) === normalizado || otra.id === identidad))) {
      throw new Error_Edicion_Opcion('Ese nombre corresponde a otra opción del catálogo. Elegí un nombre distinto.')
    }
    // Una opción derivada se materializa bajo su ID original, sin tocar las fichas.
    await insertar(base, usuario, `${tipo}:${id}`, anterior)
    const doc = (await base.registros.findOne(`${tipo}:${id}`).exec())!
    const guardado = await doc.incrementalModify((registro: Registro) => ({
      ...registro, ...version(usuario, registro.editado),
      contenido: JSON.stringify({ ...JSON.parse(registro.contenido), nombre: limpiar(nombre) }),
    }))
    return JSON.parse(guardado.contenido) as OpcionIngrediente
  })
}

export function enlaceMaps(texto: string) {
  let url: URL
  try {
    url = new URL(texto)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return undefined
  const host = url.hostname
  const esRutaMaps = /^\/maps(?:\/|$)/.test(url.pathname)
  const valido = host === 'maps.google.com' || host === 'maps.google.com.uy'
    || (host === 'maps.app.goo.gl' && url.pathname.length > 1)
    || (['google.com', 'www.google.com', 'google.com.uy', 'www.google.com.uy', 'goo.gl'].includes(host) && esRutaMaps)
  return valido ? url : undefined
}

function claveEnlace(texto?: string) {
  const url = texto && enlaceMaps(texto)
  if (!url) return texto?.trim()
  url.hash = ''
  for (const parametro of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'gclid', 'fbclid', 'g_st', 'g_ep', 'entry']) {
    url.searchParams.delete(parametro)
  }
  url.searchParams.sort()
  return url.href
}

function descriptores(punto: PuntoVenta) {
  return [clave(punto.localidad), clave(punto.notas)].filter(Boolean)
}

export class Error_Punto_Venta extends Error {}

function normalizarPunto({ id, nombre, localidad, notas, mapsUrl }: PuntoVenta): PuntoVenta {
  if (!id.trim()) throw new Error_Punto_Venta('El lugar necesita un identificador.')
  return {
    id, nombre: limpiar(nombre), localidad: limpiar(localidad) || undefined,
    notas: notas?.trim() || undefined, mapsUrl: mapsUrl?.trim() || undefined,
  }
}

function mismaIdentidad(a: PuntoVenta, b: PuntoVenta) {
  return clave(a.nombre) === clave(b.nombre) && clave(a.localidad) === clave(b.localidad)
    && clave(a.notas) === clave(b.notas) && claveEnlace(a.mapsUrl) === claveEnlace(b.mapsUrl)
}

function comprobarReintento(actual: PuntoVenta, solicitado: PuntoVenta) {
  if (actual.id !== solicitado.id || !mismaIdentidad(actual, solicitado)) {
    throw new Error_Punto_Venta('El identificador ya corresponde a un lugar con otros datos. Cancelá el alta y elegí un lugar existente o iniciá una nueva.')
  }
  return actual
}

function validarPunto(nuevo: PuntoVenta, puntos: PuntoVenta[]) {
  if (!nuevo.nombre) throw new Error_Punto_Venta('Ingresá un nombre para el lugar.')
  if (nuevo.mapsUrl && !enlaceMaps(nuevo.mapsUrl)) {
    throw new Error_Punto_Venta('Ingresá un enlace HTTPS de Google Maps.')
  }
  const detalles = descriptores(nuevo)
  const colision = puntos.some((otro) => otro.id !== nuevo.id && clave(otro.nombre) === clave(nuevo.nombre)
    && (!nuevo.mapsUrl || claveEnlace(otro.mapsUrl) === claveEnlace(nuevo.mapsUrl)
      || !detalles.some((detalle) => !descriptores(otro).includes(detalle))))
  if (colision) {
    throw new Error_Punto_Venta('Indicá una localidad u observación y un enlace de Google Maps distintos para la sucursal, o elegí el lugar existente.')
  }
}

export async function altaPuntoVenta(base: Base, usuario: string, punto: PuntoVenta): Promise<PuntoVenta> {
  return navigator.locks.request(`recetario-puntos:${base.db.name}`, async () => {
    const nuevo = normalizarPunto(punto)
    const id = `punto:${nuevo.id}`
    const existente = await base.registros.findOne(id).exec()
    if (existente) return comprobarReintento(JSON.parse(existente.contenido) as PuntoVenta, nuevo)
    validarPunto(nuevo, leer<PuntoVenta>(await base.registros.find().exec(), 'punto'))
    return comprobarReintento(await insertar(base, usuario, id, nuevo), nuevo)
  })
}

export async function editarPuntoVenta(base: Base, usuario: string, punto: PuntoVenta): Promise<PuntoVenta> {
  return navigator.locks.request(`recetario-puntos:${base.db.name}`, async () => {
    const nuevo = normalizarPunto(punto)
    const doc = await base.registros.findOne(`punto:${nuevo.id}`).exec()
    if (!doc || JSON.parse(doc.contenido).bajaDefinitiva) throw new Error_Punto_Venta('El lugar ya no está disponible.')
    const puntos = leer<PuntoVenta>(await base.registros.find().exec(), 'punto')
    await doc.incrementalModify((registro: Registro) => {
      const actual = JSON.parse(registro.contenido) as PuntoVenta
      if (!mismaIdentidad(actual, nuevo)) validarPunto(nuevo, puntos)
      return {
        ...registro, ...version(usuario, registro.editado),
        contenido: JSON.stringify({ ...actual, ...nuevo }),
      }
    })
    return nuevo
  })
}
