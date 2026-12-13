import type { SupabaseClient } from '@supabase/supabase-js'
import { replicateSupabase } from 'rxdb/plugins/replication-supabase'
import { map } from 'rxjs'
import type { Base, Registro } from './base'
import { comoDataUrl } from './fotos'
import type { ItemCatalogo, Receta } from '../lib/tipos'
import { esBaja } from './gestion'

function fotoDe(registro: Registro) {
  if (!registro.id.startsWith('receta:') && !registro.id.startsWith('catalogo:')) return undefined
  const id = (JSON.parse(registro.contenido) as Receta | ItemCatalogo).fotoId
  return id && /^[a-f0-9-]{36}$/.test(id) ? id : undefined
}

export function replicar(base: Base, cliente: SupabaseClient, usuario: string, live = true) {
  const fotos = cliente.storage.from('recetario-fotos')
  const replica = replicateSupabase<Registro>({
    client: cliente,
    collection: base.registros,
    tableName: 'recetario_registros',
    replicationIdentifier: `recetario-${usuario}`,
    waitForLeadership: false,
    live,
    retryTime: 3000,
    pull: {},
    push: {},
  })
  // Los archivos deben transferirse dentro del ciclo de reintentos de RxDB.
  const pull = replica.pull!
  const recibir = pull.handler
  pull.handler = async (checkpoint, limite) => {
    const resultado = await recibir(checkpoint, limite)
    await Promise.all(resultado.documents.map(async (registro) => {
      const id = fotoDe(registro)
      if (registro._deleted || esBaja(registro) || !id || await base.fotos.findOne(id).exec()) return
      const { data, error } = await fotos.download(`${id}.jpg`)
      if (error) throw error
      await base.fotos.incrementalUpsert({ id, datos: await comoDataUrl(data), subida: true })
    }))
    return resultado
  }
  // Las notificaciones en vivo activan el mismo pull con checkpoint y reintentos.
  pull.stream$ = pull.stream$?.pipe(map(() => 'RESYNC' as const))

  const push = replica.push!
  const enviar = push.handler
  push.handler = async (filas) => {
    const ids = new Set(filas.flatMap(({ newDocumentState }) => {
      const id = fotoDe(newDocumentState)
      return !newDocumentState._deleted && !esBaja(newDocumentState) && id ? [id] : []
    }))
    await Promise.all([...ids].map(async (id) => {
      const foto = await base.fotos.findOne(id).exec()
      if (!foto) throw new Error('Falta la foto guardada en este dispositivo.')
      if (foto.subida) return
      const blob = await (await fetch(foto.datos)).blob()
      const { error } = await fotos.upload(`${id}.jpg`, blob, { contentType: 'image/jpeg', upsert: false })
      if (error) {
        // Un corte puede ocurrir después de subir el archivo y antes de recibir la respuesta.
        const existente = await fotos.exists(`${id}.jpg`)
        if (existente.error || !existente.data) throw error
      }
      await foto.incrementalPatch({ subida: true })
    }))
    const conflictos = await enviar(filas)
    // Los triggers pueden conservar una baja o anotar una línea pendiente.
    // Confirmar el estado canónico evita dar por replicada una escritura rechazada.
    const { data, error } = await cliente.from('recetario_registros').select('*').in('id', filas.map(f => f.newDocumentState.id))
    if (error) throw error
    const porId = new Map(conflictos.map(r => [r.id, r]))
    for (const fila of data ?? []) {
      const { _modified: _modificado, ...remoto } = fila
      const local = filas.find(f => f.newDocumentState.id === remoto.id)!.newDocumentState
      if (local.revision !== remoto.revision || local.contenido !== remoto.contenido || Boolean(local._deleted) !== remoto._deleted) {
        porId.set(remoto.id, remoto)
      }
    }
    return [...porId.values()]
  }
  return replica
}
