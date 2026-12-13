import type { RxCollection, RxJsonSchema } from 'rxdb'
import { version, type Base, type Registro } from './base'
import type { SupabaseClient } from '@supabase/supabase-js'
import { asegurarFotoSubida } from './fotos'
import { claveCodigo } from '../lib/codigo'

export interface ConflictoGestion {
  id: string
  registroId: string
  local: string
  remoto: string
  historial: string
  motivo: string
  creado: number
  estado: 'pendiente' | 'aplicado' | 'recuperado' | 'descartado'
  nuevoId?: string
}

export const esquemaConflictos: RxJsonSchema<ConflictoGestion> = {
  version: 0, primaryKey: 'id', type: 'object', properties: {
    id: { type: 'string', maxLength: 64 }, registroId: { type: 'string', maxLength: 100 },
    local: { type: 'string' }, remoto: { type: 'string' }, historial: { type: 'string' }, motivo: { type: 'string' },
    creado: { type: 'number' }, estado: { type: 'string', enum: ['pendiente', 'aplicado', 'recuperado', 'descartado'] }, nuevoId: { type: 'string' },
  }, required: ['id', 'registroId', 'local', 'remoto', 'historial', 'motivo', 'creado', 'estado'],
}

export function mismosDatos(a: Registro, b: Registro) {
  function ordenar(dato: unknown): unknown {
    if (Array.isArray(dato)) return dato.map(ordenar)
    if (dato && typeof dato === 'object') return Object.fromEntries(Object.entries(dato).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, ordenar(v)]))
    return dato
  }
  const limpiar = (r: Registro) => {
    const { archivado: _archivo, bajaDefinitiva: _baja, ...dato } = JSON.parse(r.contenido)
    if (/^(marca|categoria):/.test(r.id)) delete dato.activa
    return JSON.stringify(ordenar(dato))
  }
  return limpiar(a) === limpiar(b)
}

export async function guardarConflicto(coleccion: RxCollection<ConflictoGestion>, local: Registro, remoto: Registro | null, motivo: string) {
  const textoLocal = JSON.stringify(local), textoRemoto = JSON.stringify(remoto)
  const clave = (r: (Registro & { _deleted?: boolean }) | null) => r ? JSON.stringify({ id: r.id, contenido: r.contenido, revision: r.revision,
    editado: r.editado, creado_por: r.creado_por, editado_por: r.editado_por, _deleted: Boolean(r._deleted) }) : 'null'
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clave(local)))
  const id = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
  const actualizar = async () => {
    const existente = await coleccion.findOne(id).exec()
    if (!existente) return false
    await existente.incrementalModify((actual: ConflictoGestion) => actual.estado !== 'pendiente' || actual.remoto === textoRemoto ? actual
      : { ...actual, remoto: textoRemoto, historial: JSON.stringify([...JSON.parse(actual.historial), actual.remoto]) })
    return true
  }
  if (await actualizar()) return id
  try {
    await coleccion.insert({ id, registroId: local.id, local: textoLocal, remoto: textoRemoto,
      historial: '[]', motivo, creado: Date.now(), estado: 'pendiente' })
  } catch (error) { if (!await actualizar()) throw error }
  return id
}

export class Error_Conflicto extends Error {}

export async function leerRemoto(cliente: SupabaseClient, id: string): Promise<Registro | null> {
  const { data, error } = await cliente.from('recetario_registros')
    .select('id,contenido,editado,revision,creado_por,editado_por').eq('id', id).maybeSingle().retry(false)
  if (error) throw new Error_Conflicto('No se pudo comprobar la versión del servidor. El borrador sigue guardado.')
  return data ? { id: data.id, contenido: data.contenido, editado: data.editado,
    revision: data.revision, creado_por: data.creado_por, editado_por: data.editado_por } : null
}

export async function actualizarComparacion(base: Base, conflictoId: string, remoto: Registro | null) {
  const doc = await base.conflictos.findOne(conflictoId).exec()
  if (!doc) throw new Error_Conflicto('El borrador ya no está disponible.')
  await doc.incrementalModify((actual: ConflictoGestion) => {
    const texto = JSON.stringify(remoto)
    if (texto === actual.remoto) return actual
    return { ...actual, remoto: texto, historial: JSON.stringify([...JSON.parse(actual.historial), actual.remoto]), estado: 'pendiente' }
  })
}

export async function aplicarVersionLocal(base: Base, cliente: SupabaseClient | null, conflictoId: string, usuario: string, revisionEsperada?: string) {
  return navigator.locks.request(`recetario-gestion:${base.db.name}`, async () => {
    const doc = await base.conflictos.findOne(conflictoId).exec()
    if (!doc) throw new Error_Conflicto('El borrador ya no está disponible.')
    const local = JSON.parse(doc.local) as Registro, remoto = JSON.parse(doc.remoto) as Registro | null
    if (revisionEsperada !== undefined && remoto?.revision !== revisionEsperada) throw new Error_Conflicto('Cambió la comparación mientras la revisabas. Volvé a revisar y confirmar la versión actual.')
    if (!remoto || !JSON.parse(remoto.contenido).archivado || JSON.parse(remoto.contenido).bajaDefinitiva) throw new Error_Conflicto('Solo se puede aplicar sobre un registro archivado, nunca sobre un ID eliminado.')
    let canonico: Registro
    if (cliente) {
      if (!navigator.onLine) throw new Error_Conflicto('Conectate para comprobar la revisión antes de aplicar. Las dos versiones siguen guardadas.')
      const fotoId = JSON.parse(local.contenido).fotoId
      if (typeof fotoId === 'string' && /^[a-f0-9-]{36}$/.test(fotoId)) await asegurarFotoSubida(base, cliente, fotoId)
      const { error } = await cliente.rpc('recetario_resolver_archivo', { registro_id: local.id, revision_esperada: remoto.revision, contenido_local: local.contenido })
      if (error) {
        const vigente = await leerRemoto(cliente, local.id)
        await actualizarComparacion(base, conflictoId, vigente)
        throw new Error_Conflicto('No se aplicó la versión. Revisá la comparación actualizada y volvé a confirmar; se conservaron las versiones anteriores.')
      }
      const vigente = await leerRemoto(cliente, local.id)
      if (!vigente) throw new Error_Conflicto('Falta recibir la aplicación confirmada; sincronizá o reintentá. El borrador sigue guardado.')
      canonico = vigente
    } else {
      const vigente = await base.registros.findOne(local.id).exec()
      if (!vigente || vigente.revision !== remoto.revision) {
        await actualizarComparacion(base, conflictoId, vigente?.toJSON() ?? null)
        throw new Error_Conflicto('Cambió el registro. Revisá la comparación actualizada antes de aplicar.')
      }
      canonico = { ...remoto, ...version(usuario, remoto.editado), contenido: JSON.stringify({ ...JSON.parse(local.contenido), archivado: true,
        ...(/^(marca|categoria):/.test(local.id) ? { activa: false } : {}) }) }
    }
    const anterior = await base.registros.findOne(local.id).exec()
    if (anterior && anterior.revision !== remoto.revision && !mismosDatos(anterior, canonico)) await guardarConflicto(base.conflictos, anterior.toJSON(), canonico, 'edicionDuranteResolucion')
    await base.registros.incrementalUpsert(canonico)
    await doc.incrementalPatch({ estado: 'aplicado' })
  })
}

export async function descartarBorrador(base: Base, cliente: SupabaseClient | null, conflictoId: string) {
  return navigator.locks.request(`recetario-gestion:${base.db.name}`, async () => {
    const doc = await base.conflictos.findOne(conflictoId).exec()
    if (!doc) return
    if (doc.estado === 'pendiente') {
      const esperado = JSON.parse(doc.remoto) as Registro | null
      const vigente = cliente ? await leerRemoto(cliente, doc.registroId) : esperado
      if (vigente?.revision !== esperado?.revision) {
        await actualizarComparacion(base, conflictoId, vigente)
        throw new Error_Conflicto('Cambió el servidor. Revisá la comparación actualizada antes de descartar tu borrador.')
      }
      if (vigente) {
        const actual = await base.registros.findOne(doc.registroId).exec()
        const original = JSON.parse(doc.local) as Registro
        if (actual && actual.revision !== original.revision && actual.revision !== vigente.revision && !mismosDatos(actual, vigente)) {
          await guardarConflicto(base.conflictos, actual.toJSON(), vigente, 'edicionPosteriorAlBorrador')
        }
        await base.registros.incrementalUpsert(vigente)
      }
    }
    // Marcador mínimo para que un reintento de la misma revisión no restaure el borrador descartado.
    await doc.incrementalPatch({ estado: 'descartado', local: 'null', remoto: 'null', historial: '[]', motivo: 'descarteExplicito' })
  })
}

export async function recuperarComoNuevo(base: Base, conflictoId: string, usuario: string, nombre: string, codigo?: string) {
  return navigator.locks.request(`recetario-gestion:${base.db.name}`, async () => {
    const doc = await base.conflictos.findOne(conflictoId).exec()
    if (!doc) throw new Error_Conflicto('El borrador ya no está disponible.')
    const local = JSON.parse(doc.local) as Registro, remoto = JSON.parse(doc.remoto) as Registro | null
    if (!remoto || !JSON.parse(remoto.contenido).bajaDefinitiva) throw new Error_Conflicto('Esta recuperación solo corresponde a un ID eliminado definitivamente.')
    if (!nombre.trim()) throw new Error_Conflicto('Ingresá el nombre de la nueva ficha.')
    const nuevoId = doc.nuevoId ?? crypto.randomUUID()
    if (!doc.nuevoId) await doc.incrementalPatch({ nuevoId })
    const prefijo = local.id.split(':')[0], id = `${prefijo}:${nuevoId}`
    const { archivado: _archivo, bajaDefinitiva: _baja, ...dato } = JSON.parse(local.contenido)
    const nuevo = { ...dato, id: nuevoId, nombre: nombre.trim(), ...(prefijo === 'catalogo' && codigo !== undefined ? { codigo: codigo.trim() || undefined } : {}),
      ...(/^(marca|categoria)$/.test(prefijo) ? { activa: true } : {}) }
    const otros = (await base.registros.find().exec()).filter(r => r.id.startsWith(`${prefijo}:`) && r.id !== id && !JSON.parse(r.contenido).bajaDefinitiva)
    if (prefijo === 'catalogo' && nuevo.codigo && otros.some(r => claveCodigo(JSON.parse(r.contenido).codigo) === claveCodigo(nuevo.codigo))) throw new Error_Conflicto('Otra ficha usa ese código. Quitalo o cambialo antes de recuperar como nueva.')
    if (prefijo !== 'catalogo' && otros.some(r => JSON.parse(r.contenido).nombre?.trim().toLocaleLowerCase('es-UY') === nuevo.nombre.toLocaleLowerCase('es-UY'))) throw new Error_Conflicto('Ya hay una opción o lugar con ese nombre. Elegí otro para la nueva ficha.')
    const contenido = JSON.stringify(nuevo)
    const existente = await base.registros.findOne(id).exec()
    if (existente && existente.contenido !== contenido) throw new Error_Conflicto('La nueva ficha ya tiene otros cambios. Revisala antes de reintentar.')
    if (!existente) await base.registros.insert({ id, contenido, creado_por: usuario, ...version(usuario) })
    await doc.incrementalPatch({ estado: 'recuperado' })
    return id
  })
}
