import type { SupabaseClient } from '@supabase/supabase-js'
import type { ItemCatalogo, Receta } from '../lib/tipos'
import { version, type Base, type Registro } from './base'
import { proyectarCatalogos } from './catalogos'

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

export async function darBajaServidor(cliente: SupabaseClient, id: string, conservar: boolean): Promise<'archivado' | 'eliminado'> {
  if (!navigator.onLine) throw new Error_Gestion('Conectate a internet para eliminar o archivar. La operación debe confirmarse en el servidor.')
  const { data, error } = await cliente.rpc('recetario_baja', { registro_id: id, conservar })
  if (error) throw new Error_Gestion('No se pudo confirmar la baja en el servidor. Revisá la conexión y que la actualización de gestión esté instalada; no se eliminó en este dispositivo.')
  if (data !== 'archivado' && data !== 'eliminado') throw new Error_Gestion('El servidor no confirmó el resultado de la operación.')
  return data
}

export async function darBajaCompartida(base: Base, cliente: SupabaseClient, id: string): Promise<'archivado' | 'eliminado'> {
  return navigator.locks.request(`recetario-gestion:${base.db.name}`, async () => {
    const consulta = await consultarGestion(base, id)
    const resultado = await darBajaServidor(cliente, id, consulta.referencias.length > 0 || consulta.comprasPropias > 0)
    const { data, error } = await cliente.from('recetario_registros')
      .select('id,contenido,editado,revision,creado_por,editado_por').eq('id', id).single().retry(false)
    if (error || !data || data.id !== id) {
      throw new Error_Gestion('El servidor confirmó la operación, pero falta recibir su estado. Sincronizá o volvé a confirmar; no se sobrescribieron los datos locales.')
    }
    // No fabricar una versión local: el servidor puede conocer compras aún no recibidas.
    const canonico: Registro = { id: data.id, contenido: data.contenido, editado: data.editado,
      revision: data.revision, creado_por: data.creado_por, editado_por: data.editado_por }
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
