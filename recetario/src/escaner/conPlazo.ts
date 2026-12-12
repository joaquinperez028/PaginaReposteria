export async function conPlazo<T>(promesa: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  let temporizador: ReturnType<typeof setTimeout> | undefined
  let cancelar: (() => void) | undefined
  try {
    return await Promise.race([
      promesa,
      new Promise<never>((_, reject) => {
        cancelar = () => reject(signal?.reason)
        if (signal?.aborted) cancelar()
        else signal?.addEventListener('abort', cancelar, { once: true })
        temporizador = setTimeout(() => reject(new Error('Tiempo de espera agotado')), ms)
      }),
    ])
  } finally {
    clearTimeout(temporizador)
    if (cancelar) signal?.removeEventListener('abort', cancelar)
  }
}
