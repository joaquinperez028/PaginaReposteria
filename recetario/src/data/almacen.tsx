import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { MetodoPrecio } from '../lib/costeo'
import type { Configuracion, Equipo, ItemCatalogo, LineaReceta, PrecioEnPunto, PuntoVenta, Receta } from '../lib/tipos'
import { claveCodigo } from '../lib/codigo'
import { corregirEnvase, Error_Envase } from '../lib/catalogo'
import { abrirBase, version, type Base, type Registro } from './base'
import { registrosEjemplo } from './ejemplo'
import { guardarFoto, type FotoLote } from './fotos'
import { coincideAltaFoto, Error_Fila_Foto, fichaDeFila, type FilaFotoLote, type ResultadoFilaFotoLote } from './loteFoto'
import { altaOpcionIngrediente, altaPuntoVenta, editarOpcionIngrediente, editarPuntoVenta, Error_Opcion_Ingrediente, Error_Punto_Venta, proyectarCatalogos, validarAsignacionesIngrediente, type TipoOpcion } from './catalogos'
import { darBajaCompartida, darBajaLocal, Error_Gestion, esBaja, estadoGestion, prepararRecetaPendiente, validarPuntoDisponible } from './gestion'
import { supabase } from './cuentas'
import { aplicarVersionLocal, descartarBorrador, recuperarComoNuevo, type ConflictoGestion } from './conflictos'

const config: Configuracion = { foodCostObjetivo: 0.3, recargoRapido: 0.7, diasPrecioViejo: 30 }
type Accion =
  | { tipo: 'guardarPrecio'; recetaId: string; precio: number; metodo: MetodoPrecio }
  | { tipo: 'agregarLinea'; recetaId: string; linea: LineaReceta }
  | { tipo: 'agregarItem'; item: ItemCatalogo; punto?: PuntoVenta; uso?: { recetaId: string; linea: LineaReceta } }
  | { tipo: 'actualizarPrecio'; itemId: string; precio: PrecioEnPunto; punto?: PuntoVenta; usarEnCosteo?: boolean }
  | { tipo: 'editarItem'; item: ItemCatalogo; editarEnvase: boolean; foto?: string | null }
  | { tipo: 'guardarReceta'; receta: Receta; cantidades: Record<string, number>; foto?: string | null }
  | { tipo: 'resolverLinea'; recetaId: string; lineaId: string; reemplazo?: LineaReceta }

export const USUARIO_LOCAL = 'local'
const bases = new Map<string, Promise<Base>>()

function baseDelUsuario(usuario: string) {
  let apertura = bases.get(usuario)
  if (!apertura) {
    apertura = abrirBase(`recetario-${usuario}`).then(async (base) => {
      if (usuario === USUARIO_LOCAL) {
        const semilla = await base.registros.bulkInsert(registrosEjemplo(usuario))
        if (semilla.error.some((error) => error.status !== 409)) {
          await base.db.close()
          throw new Error('No se cargaron los datos de ejemplo.')
        }
      }
      return base
    }).catch((error) => {
      bases.delete(usuario)
      throw error
    })
    bases.set(usuario, apertura)
  }
  return apertura
}

async function crear(base: Base, usuario: string, id: string, dato: object) {
  await base.registros.insert({ id, contenido: JSON.stringify(dato), creado_por: usuario, ...version(usuario) })
}

async function crearFicha(base: Base, usuario: string, fichaId: string, preparar: () => Promise<ItemCatalogo>) {
  const id = `catalogo:${fichaId}`
  const existente = await base.registros.findOne(id).exec()
  if (existente) {
    if (esBaja(existente)) throw new Error_Gestion('Ese identificador fue eliminado. Volvé a confirmar para crear una ficha nueva.')
    return
  }
  const item = await preparar()
  try { await crear(base, usuario, id, item) }
  catch (error) {
    const guardada = await base.registros.findOne(id).exec()
    if (!guardada) throw error
    if (esBaja(guardada)) throw new Error_Gestion('Ese identificador fue eliminado. Volvé a confirmar para crear una ficha nueva.')
  }
}

export async function idAltaProducto(base: Base, codigo: string | undefined, idAlternativo: string) {
  if (!codigo) return idAlternativo
  const id = `gtin-${claveCodigo(codigo)}`
  const anterior = await base.registros.findOne(`catalogo:${id}`).exec()
  return anterior && esBaja(anterior) ? idAlternativo : id
}

export async function guardarLoteFoto(base: Base, usuario: string, foto: FotoLote, filas: readonly FilaFotoLote[]) {
  return navigator.locks.request(`recetario-gestion:${base.db.name}`, { mode: 'shared' },
    () => guardarFilasLoteFoto(base, usuario, foto, filas))
}

async function guardarFilasLoteFoto(base: Base, usuario: string, foto: FotoLote, filas: readonly FilaFotoLote[]) {
  const resultados: ResultadoFilaFotoLote[] = []
  let persistenciaFoto: Promise<string> | undefined

  async function confirmarExistente(doc: Registro, ficha: ItemCatalogo) {
    const guardada = await base.fotos.findOne(foto.id).exec()
    if (!coincideAltaFoto(JSON.parse(doc.contenido) as ItemCatalogo, ficha) || guardada?.datos !== foto.datos) {
      throw new Error_Fila_Foto('Ya existe una ficha distinta para esta fila. Revisá la ficha guardada o creá una fila nueva.')
    }
  }

  for (const fila of filas) {
    try {
      const ficha = { ...fichaDeFila(fila), fotoId: foto.id }
      const id = `catalogo:${fila.id}`
      const existente = await base.registros.findOne(id).exec()
      if (existente) {
        await confirmarExistente(existente, ficha)
      } else {
        const validada = await validarAsignacionesIngrediente(base, ficha, false)
        for (const precio of validada.precios) await validarPuntoDisponible(base, precio.puntoId)
        persistenciaFoto ??= guardarFoto(base, foto.datos, foto.id)
        await persistenciaFoto
        try {
          await crear(base, usuario, id, validada)
        } catch (error) {
          const guardada = await base.registros.findOne(id).exec()
          if (!guardada) throw error
          await confirmarExistente(guardada, validada)
        }
      }
      resultados.push({ id: fila.id, estado: 'guardada' })
    } catch (error) {
      resultados.push({ id: fila.id, estado: 'fallida', mensaje: error instanceof Error_Fila_Foto || error instanceof Error_Opcion_Ingrediente
        ? error.message
        : error instanceof Error_Gestion ? error.message
        : 'No se pudo guardar en el dispositivo. Volvé a intentar.' })
    }
  }
  return resultados
}

export async function aplicar(base: Base, usuario: string, accion: Accion) {
  return navigator.locks.request(`recetario-gestion:${base.db.name}`, () => aplicarAccion(base, usuario, accion))
}

async function aplicarAccion(base: Base, usuario: string, accion: Accion) {
  if (accion.tipo === 'agregarItem' || accion.tipo === 'editarItem') {
    const item = await validarAsignacionesIngrediente(base, accion.item, accion.tipo === 'editarItem')
    accion = { ...accion, item }
  }
  async function cambiar<T>(id: string, editar: (dato: T) => T) {
    const doc = await base.registros.findOne(id).exec()
    if (!doc || esBaja(doc)) throw new Error_Gestion('El registro fue eliminado y no se puede restaurar.')
    await doc.incrementalModify((actual: Registro) => ({
      ...actual, ...version(usuario, actual.editado),
      contenido: JSON.stringify(editar(JSON.parse(actual.contenido) as T)),
    }))
  }
  async function agregarLinea(recetaId: string, linea: LineaReceta) {
    const item = await base.registros.findOne(`catalogo:${linea.itemId}`).exec()
    if (!item || esBaja(item) || estadoGestion(item).archivado) throw new Error_Gestion('El ingrediente elegido dejó de estar disponible. Elegí otro; la receta sigue guardada.')
    await cambiar<Receta>(`receta:${recetaId}`, (receta) =>
      receta.lineas.some((actual) => actual.id === linea.id) ? receta : { ...receta, lineas: [...receta.lineas, linea] })
  }
  if ('punto' in accion && accion.punto) {
    await altaPuntoVenta(base, usuario, accion.punto)
  }
  if (accion.tipo === 'agregarItem') {
    for (const precio of accion.item.precios) await validarPuntoDisponible(base, precio.puntoId)
  }
  if (accion.tipo === 'actualizarPrecio') {
    const actual = await base.registros.findOne(`catalogo:${accion.itemId}`).exec()
    const item = actual && !esBaja(actual) ? JSON.parse(actual.contenido) as ItemCatalogo : undefined
    await validarPuntoDisponible(base, accion.precio.puntoId, item?.precios.map(p => p.puntoId))
  }
  switch (accion.tipo) {
    case 'resolverLinea': {
      const reemplazo = accion.reemplazo
      if (reemplazo) {
        const item = await base.registros.findOne(`catalogo:${reemplazo.itemId}`).exec()
        if (!item || esBaja(item) || estadoGestion(item).archivado) throw new Error_Gestion('El reemplazo dejó de estar disponible. Elegí otro.')
      }
      await cambiar<Receta>(`receta:${accion.recetaId}`, receta => ({ ...receta,
        lineas: receta.lineas.flatMap(linea => linea.id !== accion.lineaId ? [linea] : reemplazo
          ? [{ ...reemplazo, id: linea.id, nota: reemplazo.nota ?? linea.nota }] : []),
      }))
      break
    }
    case 'actualizarPrecio':
      await cambiar<ItemCatalogo>(`catalogo:${accion.itemId}`, (item) => ({
        ...item,
        precios: [...item.precios.filter((p) => p.puntoId !== accion.precio.puntoId), accion.precio],
        puntoPreferidoId: accion.usarEnCosteo || !item.puntoPreferidoId ? accion.precio.puntoId : item.puntoPreferidoId,
      }))
      break
    case 'agregarItem': {
      const { foto, ...item } = accion.item
      const clave = claveCodigo(item.codigo)
      const id = `catalogo:${item.id}`
      if (clave) {
        const otro = (await base.registros.find().exec()).find(doc => doc.id !== id && doc.id.startsWith('catalogo:') &&
          claveCodigo((JSON.parse(doc.contenido) as ItemCatalogo).codigo) === clave)
        if (otro) throw new Error('Ese código ya está en el catálogo.')
      }
      await crearFicha(base, usuario, item.id, async () => ({
        ...item, fotoId: foto ? await guardarFoto(base, foto) : undefined,
      }))
      if (accion.uso) await agregarLinea(accion.uso.recetaId, accion.uso.linea)
      break
    }
    case 'editarItem': {
      const {
        foto: _foto, fotoId: _fotoId, precios: _precios, puntoPreferidoId: _puntoId, archivado: _archivado,
        presentacion: _presentacion, presentacionProvisional, contenidoNeto, contenidoNetoSinAsociar: _sinAsociar,
        ...campos
      } = accion.item
      const fotoId = accion.foto ? await guardarFoto(base, accion.foto) : undefined
      const tieneLineas = Boolean(accion.editarEnvase && presentacionProvisional && contenidoNeto) &&
        (await base.registros.find().exec()).some((doc) => doc.id.startsWith('receta:') &&
          (JSON.parse(doc.contenido) as Receta).lineas.some((linea) => linea.itemId === campos.id))
      await cambiar<ItemCatalogo>(`catalogo:${campos.id}`, (actual) => ({
        ...(accion.editarEnvase ? corregirEnvase(actual, contenidoNeto, tieneLineas) : actual), ...campos,
        ...(accion.foto !== undefined ? { fotoId, foto: undefined } : {}),
      }))
      break
    }
    case 'guardarPrecio':
      await cambiar<Receta>(`receta:${accion.recetaId}`, (receta) => ({
        ...receta, precioVenta: { precio: accion.precio, metodo: accion.metodo },
      }))
      break
    case 'agregarLinea':
      await agregarLinea(accion.recetaId, accion.linea)
      break
    case 'guardarReceta': {
      const { foto: _foto, fotoId: _fotoId, lineas, precioVenta, ...campos } = accion.receta
      const id = `receta:${campos.id}`
      const fotoId = accion.foto ? await guardarFoto(base, accion.foto) : undefined
      const fotoActualizada = accion.foto === undefined ? {} : { fotoId, foto: undefined }
      if (!await base.registros.findOne(id).exec()) {
        await crear(base, usuario, id, { ...campos, lineas, precioVenta, ...fotoActualizada })
      } else {
        await cambiar<Receta>(id, (receta) => ({
          ...receta, ...campos, ...fotoActualizada,
          lineas: receta.lineas.map((linea) => Object.hasOwn(accion.cantidades, linea.id)
            ? { ...linea, cantidad: accion.cantidades[linea.id] } : linea),
        }))
      }
      break
    }
  }
}

interface Datos {
  base: Base
  conflictos: ConflictoGestion[]
  fotos: Readonly<Record<string, string>>
  resolverConflicto: (id: string, accion: 'aplicar' | 'descartar' | 'recuperar', nombre?: string, codigo?: string, revisionEsperada?: string) => Promise<unknown>
  catalogos: Awaited<ReturnType<typeof proyectarCatalogos>>
  altaOpcion: (tipo: TipoOpcion, nombre: string) => ReturnType<typeof altaOpcionIngrediente>
  editarOpcion: (tipo: TipoOpcion, id: string, nombre: string) => ReturnType<typeof editarOpcionIngrediente>
  darBaja: (id: string) => Promise<'archivado' | 'eliminado'>
  recetas: Receta[]
  catalogo: ItemCatalogo[]
  puntos: PuntoVenta[]
  equipos: Equipo[]
  config: Configuracion
  guardarPunto: (punto: PuntoVenta, editar: boolean) => Promise<PuntoVenta>
  guardarLoteFoto: (foto: FotoLote, filas: readonly FilaFotoLote[]) => Promise<ResultadoFilaFotoLote[]>
  despachar: (accion: Accion, alRechazarOpcion?: (error: Error_Opcion_Ingrediente) => void) => Promise<boolean>
}

const Contexto = createContext<Datos | null>(null)

export function ProveedorDatos({ usuario, children }: { usuario: string; children: ReactNode }) {
  const [base, setBase] = useState<Base>()
  const [lectura, setLectura] = useState<{
    registros: readonly Registro[]
    catalogos: Datos['catalogos']
  }>()
  const [fotos, setFotos] = useState<Record<string, string>>({})
  const [conflictos, setConflictos] = useState<ConflictoGestion[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    let vigente = true
    let revision = 0
    const subs: Array<{ unsubscribe: () => void }> = []
    void baseDelUsuario(usuario).then((base) => {
      if (!vigente) return
      setBase(base)
      subs.push(base.registros.find().$.subscribe((registros) => {
        const actual = ++revision
        void proyectarCatalogos(registros).then((catalogos) => {
          if (vigente && actual === revision) setLectura({ registros, catalogos })
        }).catch(() => {
          if (vigente && actual === revision) setError('No se pudo leer el catálogo del dispositivo.')
        })
      }))
      subs.push(base.fotos.find().$.subscribe((docs) =>
        setFotos(Object.fromEntries(docs.map((doc) => [doc.id, doc.datos])))))
      subs.push(base.conflictos.find().$.subscribe(docs => setConflictos(docs.filter(doc => doc.estado !== 'descartado').map(doc => doc.toJSON()))))
    }).catch(() => {
      if (vigente) setError('No pudimos abrir el almacenamiento del dispositivo. Volvé a cargar Recetario.')
    })
    return () => {
      vigente = false
      subs.forEach((sub) => sub.unsubscribe())
    }
  }, [usuario])

  if (!base || !lectura) return <p className="p-5" role="status">{error || 'Abriendo el recetario…'}</p>
  const { registros, catalogos } = lectura
  function leer<T>(tipo: string): T[] {
    return registros.filter((doc) => doc.id.startsWith(`${tipo}:`) && !esBaja(doc)).map((doc) => JSON.parse(doc.contenido) as T)
  }
  const bajas = new Map(registros.filter(r => r.id.startsWith('catalogo:') && esBaja(r))
    .map(r => [r.id.slice('catalogo:'.length), String(JSON.parse(r.contenido).nombre ?? 'Ingrediente eliminado')]))
  const datos: Datos = {
    base, config, catalogos, conflictos, fotos,
    resolverConflicto: (id, accion, nombre = '', codigo, revisionEsperada) => {
      const cliente = usuario === USUARIO_LOCAL ? null : supabase
      if (accion === 'aplicar') return aplicarVersionLocal(base, cliente, id, usuario, revisionEsperada)
      if (accion === 'descartar') return descartarBorrador(base, cliente, id)
      return recuperarComoNuevo(base, id, usuario, nombre, codigo)
    },
    altaOpcion: (tipo, nombre) => altaOpcionIngrediente(base, usuario, tipo, nombre),
    editarOpcion: (tipo, id, nombre) => editarOpcionIngrediente(base, usuario, tipo, id, nombre),
    async darBaja(id) {
      if (!supabase || usuario === USUARIO_LOCAL) return darBajaLocal(base, usuario, id)
      return darBajaCompartida(base, supabase, id)
    },
    recetas: leer<Receta>('receta').map((receta) => ({ ...prepararRecetaPendiente(receta, bajas), foto: receta.fotoId ? fotos[receta.fotoId] : receta.foto })),
    catalogo: leer<ItemCatalogo>('catalogo').map((item) => ({ ...item, foto: item.fotoId ? fotos[item.fotoId] : item.foto })),
    puntos: leer<PuntoVenta>('punto'),
    equipos: leer<Equipo>('equipo'),
    guardarPunto: (punto, editar) => editar
      ? editarPuntoVenta(base, usuario, punto)
      : altaPuntoVenta(base, usuario, punto),
    guardarLoteFoto: (foto, filas) => guardarLoteFoto(base, usuario, foto, filas),
    async despachar(accion, alRechazarOpcion) {
      try {
        await aplicar(base, usuario, accion)
        setError('')
        return true
      } catch (causa) {
        if (causa instanceof Error_Opcion_Ingrediente && alRechazarOpcion) {
          setError('')
          alRechazarOpcion(causa)
          return false
        }
        const mensaje = causa instanceof Error ? causa.message : ''
        setError(causa instanceof Error_Gestion || causa instanceof Error_Envase || causa instanceof Error_Punto_Venta
          || causa instanceof Error_Opcion_Ingrediente || mensaje === 'Ese código ya está en el catálogo.'
          ? mensaje
          : 'No se pudo guardar en el dispositivo. Volvé a intentar.')
        return false
      }
    },
  }
  return (
    <Contexto.Provider value={datos}>
      {error && <p className="fixed inset-x-2 top-2 z-[100] mx-auto max-w-[460px] rounded-xl bg-aviso-fondo px-4 py-2 text-sm text-aviso print:hidden" role="alert">{error}</p>}
      {children}
    </Contexto.Provider>
  )
}

export function useDatos() {
  const v = useContext(Contexto)
  if (!v) throw new Error('useDatos fuera de ProveedorDatos')
  return v
}

export const nuevoId = () => crypto.randomUUID()
