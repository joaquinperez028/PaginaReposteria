import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { MetodoPrecio } from '../lib/costeo'
import type { Configuracion, Equipo, ItemCatalogo, LineaReceta, PrecioEnPunto, PuntoVenta, Receta } from '../lib/tipos'
import { claveCodigo } from '../lib/codigo'
import { corregirEnvase, Error_Envase } from '../lib/catalogo'
import { abrirBase, version, type Base, type Registro } from './base'
import { registrosEjemplo } from './ejemplo'
import {
  altaOpcionIngrediente, altaPuntoVenta, editarPuntoVenta, Error_Opcion_Ingrediente, Error_Punto_Venta,
  proyectarCatalogos, validarAsignacionesIngrediente, type TipoOpcion,
} from './catalogos'

const config: Configuracion = { foodCostObjetivo: 0.3, recargoRapido: 0.7, diasPrecioViejo: 30 }
type Accion =
  | { tipo: 'guardarPrecio'; recetaId: string; precio: number; metodo: MetodoPrecio }
  | { tipo: 'agregarLinea'; recetaId: string; linea: LineaReceta }
  | { tipo: 'agregarItem'; item: ItemCatalogo; punto?: PuntoVenta; uso?: { recetaId: string; linea: LineaReceta } }
  | { tipo: 'actualizarPrecio'; itemId: string; precio: PrecioEnPunto; punto?: PuntoVenta; usarEnCosteo?: boolean }
  | { tipo: 'editarItem'; item: ItemCatalogo; editarEnvase: boolean; foto?: string | null }
  | { tipo: 'guardarReceta'; receta: Receta; cantidades: Record<string, number>; foto?: string | null }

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

async function aplicar(base: Base, usuario: string, accion: Accion) {
  if (accion.tipo === 'agregarItem' || accion.tipo === 'editarItem') {
    const item = await validarAsignacionesIngrediente(base, accion.item, accion.tipo === 'editarItem')
    accion = { ...accion, item }
  }
  async function crear(id: string, dato: object) {
    await base.registros.insert({ id, contenido: JSON.stringify(dato), creado_por: usuario, ...version(usuario) })
  }
  async function cambiar<T>(id: string, editar: (dato: T) => T) {
    const doc = await base.registros.findOne(id).exec()
    if (!doc) throw new Error('El registro ya no está disponible.')
    await doc.incrementalModify((actual: Registro) => ({
      ...actual, ...version(usuario, actual.editado),
      contenido: JSON.stringify(editar(JSON.parse(actual.contenido) as T)),
    }))
  }
  async function guardarFoto(datos: string) {
    const id = nuevoId()
    await base.fotos.insert({ id, datos, subida: false })
    return id
  }
  async function agregarLinea(recetaId: string, linea: LineaReceta) {
    await cambiar<Receta>(`receta:${recetaId}`, (receta) =>
      receta.lineas.some((actual) => actual.id === linea.id) ? receta : { ...receta, lineas: [...receta.lineas, linea] })
  }
  if ('punto' in accion && accion.punto) {
    await altaPuntoVenta(base, usuario, accion.punto)
  }
  switch (accion.tipo) {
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
      if (!await base.registros.findOne(id).exec()) {
        const fotoId = foto ? await guardarFoto(foto) : undefined
        try { await crear(id, { ...item, fotoId }) }
        catch (error) { if (!await base.registros.findOne(id).exec()) throw error }
      }
      if (accion.uso) await agregarLinea(accion.uso.recetaId, accion.uso.linea)
      break
    }
    case 'editarItem': {
      const {
        foto: _foto, fotoId: _fotoId, precios: _precios, puntoPreferidoId: _puntoId,
        presentacion: _presentacion, presentacionProvisional, contenidoNeto, contenidoNetoSinAsociar: _sinAsociar,
        ...campos
      } = accion.item
      const fotoId = accion.foto ? await guardarFoto(accion.foto) : undefined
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
      const fotoId = accion.foto ? await guardarFoto(accion.foto) : undefined
      const fotoActualizada = accion.foto === undefined ? {} : { fotoId, foto: undefined }
      if (!await base.registros.findOne(id).exec()) {
        await crear(id, { ...campos, lineas, precioVenta, ...fotoActualizada })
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
  catalogos: Awaited<ReturnType<typeof proyectarCatalogos>>
  altaOpcion: (tipo: TipoOpcion, nombre: string) => ReturnType<typeof altaOpcionIngrediente>
  recetas: Receta[]
  catalogo: ItemCatalogo[]
  puntos: PuntoVenta[]
  equipos: Equipo[]
  config: Configuracion
  guardarPunto: (punto: PuntoVenta, editar: boolean) => Promise<PuntoVenta>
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
    return registros.filter((doc) => doc.id.startsWith(`${tipo}:`)).map((doc) => JSON.parse(doc.contenido) as T)
  }
  const datos: Datos = {
    base, config, catalogos,
    altaOpcion: (tipo, nombre) => altaOpcionIngrediente(base, usuario, tipo, nombre),
    recetas: leer<Receta>('receta').map((receta) => ({ ...receta, foto: receta.fotoId ? fotos[receta.fotoId] : receta.foto })),
    catalogo: leer<ItemCatalogo>('catalogo').map((item) => ({ ...item, foto: item.fotoId ? fotos[item.fotoId] : item.foto })),
    puntos: leer<PuntoVenta>('punto'),
    equipos: leer<Equipo>('equipo'),
    guardarPunto: (punto, editar) => editar
      ? editarPuntoVenta(base, usuario, punto)
      : altaPuntoVenta(base, usuario, punto),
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
        setError(causa instanceof Error_Envase || causa instanceof Error_Punto_Venta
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
