import type { SupabaseClient } from '@supabase/supabase-js'
import { replicateSupabase } from 'rxdb/plugins/replication-supabase'
import { map } from 'rxjs'
import type { Base, Registro } from './base'
import { comoDataUrl } from './fotos'
import type { ItemCatalogo, Receta } from '../lib/tipos'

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
      if (registro._deleted || !id || await base.fotos.findOne(id).exec()) return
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
      return !newDocumentState._deleted && id ? [id] : []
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
    return enviar(filas)
  }
  return replica
}
