// Lectura de códigos de barras en vivo desde la cámara (DECISIONES.md P20).
// Plataforma principal: Chrome en Redmi/HyperOS, que trae el BarcodeDetector nativo (vía Google Play services).
// Si no está (ROM sin servicios de Google, otros navegadores), usa el ponyfill `barcode-detector`,
// que corre ZXing compilado a WebAssembly.
import { useEffect, useRef, useState } from 'react'
import lectorWasm from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { iniciarCicloLectura, leerCodigo, type Detector } from './cicloLectura'
import { conPlazo } from './conPlazo'

export type EstadoCamara =
  | 'iniciando'
  | 'activa'
  | 'sin-permiso'
  | 'sin-camara'
  | 'inseguro' // la página no es HTTPS ni localhost: Chrome no deja usar la cámara
  | 'sin-lector'
  | 'no-soportado'

const FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'] as const

interface ConstructorNativo {
  new (opciones: { formats: string[] }): Detector
  getSupportedFormats(): Promise<string[]>
}

let respaldoPromesa: Promise<Detector> | undefined

function obtenerRespaldo(): Promise<Detector> {
  respaldoPromesa ??= conPlazo((async () => {
    const { BarcodeDetector, prepareZXingModule } = await import('barcode-detector/ponyfill')
    await prepareZXingModule({ fireImmediately: true, overrides: { locateFile: () => lectorWasm } })
    return new BarcodeDetector({ formats: [...FORMATOS] }) as Detector
  })(), 5000).catch((error) => {
    respaldoPromesa = undefined
    throw error
  })
  return respaldoPromesa
}

async function obtenerDetector(): Promise<Detector> {
  const Nativo = (globalThis as unknown as { BarcodeDetector?: ConstructorNativo }).BarcodeDetector
  if (Nativo) {
    try {
      const soportados = await conPlazo(Nativo.getSupportedFormats(), 2000)
      if (FORMATOS.every((formato) => soportados.includes(formato))) return new Nativo({ formats: [...FORMATOS] })
    } catch {
      // seguimos con el respaldo
    }
  }
  return obtenerRespaldo()
}

/** Último recurso: leer el código desde una foto o un archivo. */
export async function leerDeImagen(archivo: File, signal: AbortSignal): Promise<string | undefined> {
  const detector = await conPlazo(obtenerDetector(), 8000, signal)
  let descartarImagen = false
  let imagenPendiente: ImageBitmap | undefined
  const imagen = await conPlazo(createImageBitmap(archivo).then((bitmap) => {
    if (descartarImagen) bitmap.close()
    else imagenPendiente = bitmap
    return bitmap
  }), 5000, signal).catch((error) => {
    descartarImagen = true
    imagenPendiente?.close()
    throw error
  })
  try {
    const codigo = await conPlazo(leerCodigo(detector, imagen).catch(() => undefined), 2500, signal)
    if (codigo) return codigo
    const respaldo = await conPlazo(obtenerRespaldo(), 5000, signal)
    if (respaldo !== detector) return await conPlazo(leerCodigo(respaldo, imagen), 2500, signal)
  } finally {
    imagen.close()
  }
}

/** Vibración y un "bip" corto al detectar. */
export function avisarDeteccion() {
  navigator.vibrate?.(80)
  try {
    const ctx = new AudioContext()
    const osc = ctx.createOscillator()
    const vol = ctx.createGain()
    osc.frequency.value = 1320
    vol.gain.value = 0.08
    osc.connect(vol).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.09)
    osc.onended = () => void ctx.close()
  } catch {
    // sin audio, no pasa nada
  }
}

/**
 * Abre la cámara trasera y llama a `alDetectar` apenas un código entra en cuadro.
 * Mientras `pausado` es true no informa lecturas (ej. mientras se confirma un producto).
 * Un mismo código no se informa dos veces seguidas mientras siga a la vista.
 */
export function useLectorCodigos(alDetectar: (codigo: string) => void, pausado: boolean, habilitado: boolean) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const pistaRef = useRef<MediaStreamTrack | null>(null)
  const callback = useRef(alDetectar)
  const pausa = useRef(pausado)
  const [estado, setEstado] = useState<EstadoCamara>('iniciando')
  const [linterna, setLinterna] = useState({ disponible: false, encendida: false })
  // Los Redmi tienen varias cámaras traseras (principal, gran angular, macro). Se puede elegir y se recuerda.
  const [camaraId, setCamaraId] = useState<string | undefined>(leerCamara)
  const [traseras, setTraseras] = useState<MediaDeviceInfo[]>([])

  useEffect(() => {
    callback.current = alDetectar
    pausa.current = pausado
  })

  useEffect(() => {
    if (!habilitado) return
    let cancelado = false
    let detenerLectura: (() => void) | undefined
    let stream: MediaStream | undefined
    let video: HTMLVideoElement | null = null
    let temporizador: number | undefined

    function cerrarCamara() {
      cancelado = true
      window.clearTimeout(temporizador)
      detenerLectura?.()
      if (stream && video?.srcObject === stream) video.srcObject = null
      stream?.getTracks().forEach((pista) => pista.stop())
      stream = undefined
      pistaRef.current = null
    }

    function fallar(estado: EstadoCamara) {
      if (cancelado) return
      cerrarCamara()
      setLinterna({ disponible: false, encendida: false })
      setEstado(estado)
    }

    void (async () => {
      if (!window.isSecureContext) {
        setEstado('inseguro')
        return
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setEstado('no-soportado')
        return
      }
      const resolucion = { width: { ideal: 1280 }, height: { ideal: 720 } }
      temporizador = window.setTimeout(() => fallar('sin-camara'), 10000)
      try {
        const recibido = await navigator.mediaDevices
          .getUserMedia({
            audio: false,
            video: camaraId ? { deviceId: { exact: camaraId }, ...resolucion } : { facingMode: { ideal: 'environment' }, ...resolucion },
          })
          .catch((e: DOMException) => {
            // La cámara guardada ya no existe: volvemos a la trasera por defecto.
            if (!cancelado && camaraId && e.name === 'OverconstrainedError') {
              guardarCamara(undefined)
              return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, ...resolucion } })
            }
            throw e
          })
        if (cancelado) {
          recibido.getTracks().forEach((pista) => pista.stop())
          return
        }
        stream = recibido
        video = videoRef.current
        if (!video) {
          fallar('sin-camara')
          return
        }
        video.srcObject = stream
        await video.play()
      } catch (e) {
        fallar((e as DOMException).name === 'NotAllowedError' ? 'sin-permiso' : 'sin-camara')
        return
      }
      if (cancelado) return
      window.clearTimeout(temporizador)

      const pista = stream.getVideoTracks()[0]
      if (!pista) {
        fallar('sin-camara')
        return
      }
      pistaRef.current = pista
      const capacidades = (pista.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] }
      setLinterna({ disponible: Boolean(capacidades.torch), encendida: false })
      // Enfoque continuo: necesario para leer códigos de cerca en Android.
      if (capacidades.focusMode?.includes('continuous')) {
        void pista.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined)
      }
      // Con el permiso ya dado, los nombres de las cámaras están disponibles.
      void navigator.mediaDevices.enumerateDevices().then((dispositivos) => {
        if (cancelado) return
        const videos = dispositivos.filter((d) => d.kind === 'videoinput')
        const atras = videos.filter((d) => /back|rear|trasera|environment/i.test(d.label))
        setTraseras(atras.length > 0 ? atras : videos)
      }).catch(() => undefined)

      let detector: Detector
      try {
        detector = await conPlazo(obtenerDetector(), 8000)
      } catch {
        fallar('sin-lector')
        return
      }

      if (cancelado) return
      setEstado('activa')
      detenerLectura = iniciarCicloLectura(video, detector, obtenerRespaldo,
        () => pausa.current, (codigo) => callback.current(codigo), () => fallar('sin-lector'))
    })()

    return cerrarCamara
  }, [camaraId, habilitado])

  /** Pasa a la siguiente cámara trasera. */
  function cambiarCamara() {
    if (traseras.length < 2) return
    const actual = pistaRef.current?.getSettings().deviceId ?? camaraId
    const i = traseras.findIndex((d) => d.deviceId === actual)
    const siguiente = traseras[(i + 1) % traseras.length].deviceId
    guardarCamara(siguiente)
    setEstado('iniciando')
    setCamaraId(siguiente)
  }

  async function alternarLinterna() {
    const pista = pistaRef.current
    if (!pista) return
    const encendida = !linterna.encendida
    try {
      await pista.applyConstraints({ advanced: [{ torch: encendida } as MediaTrackConstraintSet] })
      if (pistaRef.current === pista) setLinterna({ disponible: true, encendida })
    } catch {
      if (pistaRef.current === pista) setLinterna({ disponible: false, encendida: false })
    }
  }

  return { videoRef, estado, linterna, alternarLinterna, cambiarCamara, variasCamaras: traseras.length > 1 }
}

const CLAVE_CAMARA = 'camara-escaner'

function leerCamara(): string | undefined {
  try {
    return localStorage.getItem(CLAVE_CAMARA) ?? undefined
  } catch {
    return undefined
  }
}

function guardarCamara(id: string | undefined) {
  try {
    if (id) localStorage.setItem(CLAVE_CAMARA, id)
    else localStorage.removeItem(CLAVE_CAMARA)
  } catch {
    // sin almacenamiento: se usa la cámara por defecto
  }
}
