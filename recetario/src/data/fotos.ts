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
