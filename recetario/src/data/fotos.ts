import type { Base } from './base'
import type { SupabaseClient } from '@supabase/supabase-js'

export async function asegurarFotoSubida(base: Base, cliente: SupabaseClient, id: string) {
  const archivos = cliente.storage.from('recetario-fotos')
  const foto = await base.fotos.findOne(id).exec()
  if (foto?.subida) return
  if (!foto) {
    const existente = await archivos.exists(`${id}.jpg`)
    if (existente.error || !existente.data) throw new Error('Falta la foto guardada de esta versión. El borrador se conserva.')
    return
  }
  const blob = await (await fetch(foto.datos)).blob()
  const { error } = await archivos.upload(`${id}.jpg`, blob, { contentType: 'image/jpeg', upsert: false })
  if (error) {
    const existente = await archivos.exists(`${id}.jpg`)
    if (existente.error || !existente.data) throw error
  }
  await foto.incrementalPatch({ subida: true })
}

export type FotoLote = Readonly<{ id: string; datos: string }>

/** Preparar o descartar un borrador no escribe en la base. */
export async function prepararFotoLote(origen: Blob | string): Promise<FotoLote> {
  return { id: crypto.randomUUID(), datos: await prepararFoto(origen) }
}

export async function guardarFoto(base: Base, datos: string, id: string = crypto.randomUUID()) {
  const existente = await base.fotos.findOne(id).exec()
  if (existente) {
    if (existente.datos !== datos) throw new Error('La foto guardada es distinta.')
    return id
  }
  try {
    await base.fotos.insert({ id, datos, subida: false })
  } catch (error) {
    const guardada = await base.fotos.findOne(id).exec()
    if (guardada?.datos !== datos) throw error
  }
  return id
}

export function comoDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const reader = new FileReader()
    reader.onerror = () => rechazar(reader.error)
    reader.onload = () => resolver(String(reader.result))
    reader.readAsDataURL(blob)
  })
}

export async function prepararFoto(origen: Blob | string) {
  const archivo = typeof origen === 'string'
    ? await fetch(origen, { signal: AbortSignal.timeout(7000) }).then((respuesta) => {
        if (!respuesta.ok) throw new Error('No se pudo obtener la foto.')
        return respuesta.blob()
      })
    : origen
  const imagen = await createImageBitmap(archivo)
  try {
    const escala = Math.min(1, 1200 / Math.max(imagen.width, imagen.height))
    const lienzo = document.createElement('canvas')
    lienzo.width = Math.max(1, Math.round(imagen.width * escala))
    lienzo.height = Math.max(1, Math.round(imagen.height * escala))
    const contexto = lienzo.getContext('2d')
    if (!contexto) throw new Error('No se pudo preparar la imagen.')
    contexto.fillStyle = '#fff'
    contexto.fillRect(0, 0, lienzo.width, lienzo.height)
    contexto.drawImage(imagen, 0, 0, lienzo.width, lienzo.height)
    for (const calidad of [0.82, 0.65, 0.5, 0.35, 0.2]) {
      const foto = await new Promise<Blob | null>((resolver) => lienzo.toBlob(resolver, 'image/jpeg', calidad))
      if (foto?.type === 'image/jpeg' && foto.size <= 250_000) return comoDataUrl(foto)
    }
    throw new Error('No se pudo reducir la foto. Elegí una imagen más chica.')
  } finally {
    imagen.close()
  }
}
