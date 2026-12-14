import type { SupabaseClient } from '@supabase/supabase-js'
import type { ItemCatalogo, Receta } from '../lib/tipos'
import { version, type Base, type Registro } from './base'
import { proyectarCatalogos } from './catalogos'
import { guardarConflicto, leerRemoto, mismosDatos } from './conflictos'

export interface EstadoGestion { bajaDefinitiva?: boolean; archivado?: boolean }
export const estadoGestion = (registro: Pick<Registro, 'contenido'>): EstadoGestion => JSON.parse(registro.contenido)
export const esBaja = (registro: Pick<Registro, 'contenido'>) => estadoGestion(registro).bajaDefinitiva === true

export async function consultarGestion(base: Base, id: string) {
  const registros = await base.registros.find().exec()
  const catalogos = await proyectarCatalogos(registros)
  const [tipo, entidadId] = id.split(':')
  const referencias: { registroId: string; campo: string }[] = []
  let comprasPropias = 0
  for (const registro of registros) {
    if (esBaja(registro)) continue
    const dato = JSON.parse(registro.contenido)
    const agregar = (campo: string) => referencias.push({ registroId: registro.id, campo })
    if (registro.id.startsWith('receta:')) {
      const receta = dato as Receta
      receta.lineas.forEach((linea, i) => {
        if (tipo === 'catalogo' && linea.itemId === entidadId) agregar(`lineas[${i}].itemId`)
        if (tipo === 'punto' && linea.puntoId === entidadId) agregar(`lineas[${i}].puntoId`)
      })
    }
    if (!registro.id.startsWith('catalogo:')) continue
    const item = dato as ItemCatalogo
    if (tipo === 'catalogo' && item.id === entidadId) comprasPropias = item.precios.length
    if (tipo === 'punto') {
      if (item.puntoPreferidoId === entidadId) agregar('puntoPreferidoId')
      item.precios.forEach((precio, i) => { if (precio.puntoId === entidadId) agregar(`precios[${i}].puntoId`) })
    }
    if ((tipo === 'marca' || tipo === 'categoria') && item.tipo === 'ingrediente') {
      const ficha = catalogos.fichas.find(f => f.id === item.id)!
      if (ficha[tipo === 'marca' ? 'marcaId' : 'categoriaId'] === entidadId) agregar(`${tipo}Id`)
    }
  }
  return { referencias, comprasPropias }
}

export class Error_Gestion extends Error {}

export async function darBajaLocal(base: Base, usuario: string, id: string): Promise<'archivado' | 'eliminado'> {
  return navigator.locks.request(`recetario-gestion:${base.db.name}`, async () => {
    if (!/^(catalogo|punto|marca|categoria):[^:]+$/.test(id)) throw new Error_Gestion('La baja no está disponible para este registro.')
    const consulta = await consultarGestion(base, id)
    const [tipo, entidadId] = id.split(':')
    let doc = await base.registros.findOne(id).exec()
    if (!doc && (tipo === 'marca' || tipo === 'categoria')) {
      const opcion = (await proyectarCatalogos(await base.registros.find().exec())).opcionesPorTipo[tipo].get(entidadId)
      if (opcion) doc = await base.registros.insert({ id, contenido: JSON.stringify(opcion), creado_por: usuario, ...version(usuario) })
    }
    if (!doc) throw new Error_Gestion('El registro ya no está disponible.')
    if (esBaja(doc)) return 'eliminado'
    if (estadoGestion(doc).archivado) return 'archivado'
    const archivar = consulta.referencias.length > 0 || consulta.comprasPropias > 0
    await doc.incrementalModify((actual: Registro) => {
      const dato = JSON.parse(actual.contenido)
      return { ...actual, ...version(usuario, actual.editado), contenido: JSON.stringify(archivar
        ? { ...dato, archivado: true, ...((tipo === 'marca' || tipo === 'categoria') ? { activa: false } : {}) }
        : { id: entidadId, nombre: dato.nombre, bajaDefinitiva: true }) }
    })
    return archivar ? 'archivado' : 'eliminado'
  })
}

export async function darBajaServidor(cliente: SupabaseClient, id: string, conservar: boolean, revisiones: Record<string, string | null>): Promise<'archivado' | 'eliminado'> {
  if (!navigator.onLine) throw new Error_Gestion('Conectate a internet para eliminar o archivar. La operación debe confirmarse en el servidor.')
  const { data, error } = await cliente.rpc('recetario_baja_segura', { registro_id: id, conservar, revisiones_esperadas: revisiones })
  if (error?.code === '40001') throw new Error_Gestion('Cambió una revisión antes de confirmar. Revisá los borradores conservados y volvé a comparar.')
  if (error) throw new Error_Gestion('No se pudo confirmar la baja en el servidor. Revisá la conexión y que la actualización de gestión esté instalada; no se eliminó en este dispositivo.')
  if (data !== 'archivado' && data !== 'eliminado') throw new Error_Gestion('El servidor no confirmó el resultado de la operación.')
  return data
}

export async function darBajaCompartida(base: Base, cliente: SupabaseClient, id: string): Promise<'archivado' | 'eliminado'> {
  if (!navigator.onLine) throw new Error_Gestion('Conectate a internet para comprobar las revisiones y confirmar la baja. Los cambios locales siguen guardados.')
  return navigator.locks.request(`recetario-gestion:${base.db.name}`, async () => {
    const consulta = await consultarGestion(base, id)
    const ids = [...new Set([id, ...consulta.referencias.map(r => r.registroId)])]
    const pendientes = await base.conflictos.find({ selector: { estado: 'pendiente' } }).exec()
    if (pendientes.some(c => ids.includes(c.registroId))) throw new Error_Gestion('Hay un borrador en conflicto. Revisalo antes de confirmar la baja.')
    const locales = await base.registros.findByIds(ids).exec()
    const revisiones: Record<string, string | null> = {}
    let diferentes = false
    for (const clave of ids) {
      const remoto = await leerRemoto(cliente, clave), local = locales.get(clave)
      revisiones[clave] = local?.revision ?? remoto?.revision ?? null
      if (local && (!remoto || local.revision !== remoto.revision)) {
        await guardarConflicto(base.conflictos, local.toJSON(), remoto, 'pendientesAntesDeBaja')
        diferentes = true
      }
    }
    if (diferentes) throw new Error_Gestion('La baja no se ejecutó: hay versiones distintas o cambios todavía sin subir. Ambas versiones quedaron en Borradores en conflicto.')
    let resultado: 'archivado' | 'eliminado'
    try { resultado = await darBajaServidor(cliente, id, consulta.referencias.length > 0 || consulta.comprasPropias > 0, revisiones) }
    catch (error) {
      if (error instanceof Error_Gestion && error.message.startsWith('Cambió una revisión')) {
        for (const [clave, local] of locales) await guardarConflicto(base.conflictos, local.toJSON(), await leerRemoto(cliente, clave), 'carreraAntesDeBaja')
      }
      throw error
    }
    let canonico: Registro | null
    try { canonico = await leerRemoto(cliente, id) }
    catch { throw new Error_Gestion('El servidor confirmó la operación, pero falta recibir su estado. Sincronizá o reintentá; los datos locales siguen guardados.') }
    if (!canonico) throw new Error_Gestion('El servidor confirmó la operación, pero falta recibir su estado. Sincronizá o reintentá; los datos locales siguen guardados.')
    const actual = await base.registros.findOne(id).exec()
    if (actual && locales.get(id)?.revision !== actual.revision && !mismosDatos(actual, canonico)) await guardarConflicto(base.conflictos, actual.toJSON(), canonico, 'edicionDuranteBaja')
    await base.registros.incrementalUpsert(canonico)
    return resultado
  })
}

export async function validarPuntoDisponible(base: Base, id?: string, historicos: readonly (string | undefined)[] = []) {
  if (!id || historicos.includes(id)) return
  const doc = await base.registros.findOne(`punto:${id}`).exec()
  // Una referencia aún no recibida puede ser histórica o estar en tránsito offline.
  if (doc && (esBaja(doc) || estadoGestion(doc).archivado)) {
    throw new Error_Gestion('El lugar elegido dejó de estar disponible. Elegí otro o quitá la selección; tus datos siguen en el formulario.')
  }
}

export function prepararRecetaPendiente(receta: Receta, bajas: ReadonlyMap<string, string>): Receta {
  return { ...receta, lineas: receta.lineas.map(linea => {
    const { pendiente: _pendiente, ...datos } = linea
    const nombre = bajas.get(linea.itemId)
    return nombre === undefined ? datos : { ...datos, pendiente: { motivo: 'ingredienteEliminado' as const, nombre } }
  }) }
}
