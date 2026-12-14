import { codigoNormalizado } from '../lib/codigo'

export interface Detector {
  detect(fuente: ImageBitmapSource): Promise<{ rawValue: string; format: string }[]>
}

const cuadroAgotado = Symbol('cuadro agotado')

async function detectarCodigo(detector: Detector, fuente: ImageBitmapSource) {
  let temporizador: ReturnType<typeof setTimeout> | undefined
  try {
    const lecturas = await Promise.race([
      detector.detect(fuente),
      new Promise<typeof cuadroAgotado>((resolve) => {
        temporizador = setTimeout(() => resolve(cuadroAgotado), 2000)
      }),
    ])
    if (lecturas === cuadroAgotado) return cuadroAgotado
    for (const lectura of lecturas) {
      const codigo = codigoNormalizado(lectura.rawValue, lectura.format)
      if (codigo) return codigo
    }
  } finally {
    clearTimeout(temporizador)
  }
}

export async function leerCodigo(detector: Detector, fuente: ImageBitmapSource) {
  const resultado = await detectarCodigo(detector, fuente)
  return resultado === cuadroAgotado ? undefined : resultado
}

export function iniciarCicloLectura(
  video: HTMLVideoElement,
  detector: Detector,
  obtenerRespaldo: () => Promise<Detector>,
  pausado: () => boolean,
  alDetectar: (codigo: string) => void,
  alFallar: () => void,
) {
  let detenido = false
  let temporizador: ReturnType<typeof setTimeout> | undefined
  let ultimo = ''
  let sinCodigoDesde: number | undefined
  let rechazos = 0

  async function ciclo() {
    if (detenido) return
    if (!pausado() && video.readyState >= 2) {
      let codigo: Awaited<ReturnType<typeof detectarCodigo>>
      try {
        codigo = await detectarCodigo(detector, video)
        rechazos = 0
      } catch {
        rechazos++
        if (rechazos < 3) {
          if (!detenido) temporizador = setTimeout(ciclo, 120)
          return
        }
        codigo = cuadroAgotado
      }
      if (detenido) return
      if (codigo === cuadroAgotado) {
        try {
          const respaldo = await obtenerRespaldo()
          if (respaldo === detector) throw new Error('El lector no respondió')
          detector = respaldo
          rechazos = 0
        } catch {
          if (!detenido) alFallar()
          return
        }
      } else if (!pausado()) {
        if (codigo) {
          sinCodigoDesde = undefined
          if (codigo !== ultimo) {
            ultimo = codigo
            alDetectar(codigo)
          }
        } else {
          const ahora = performance.now()
          sinCodigoDesde ??= ahora
          if (ahora - sinCodigoDesde >= 700) ultimo = ''
        }
      }
    }
    if (!detenido) temporizador = setTimeout(ciclo, 120)
  }

  void ciclo()
  return () => {
    detenido = true
    clearTimeout(temporizador)
  }
}
