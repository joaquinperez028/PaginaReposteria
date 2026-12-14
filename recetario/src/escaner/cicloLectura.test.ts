import { afterEach, expect, test, vi } from 'vitest'
import { iniciarCicloLectura, type Detector } from './cicloLectura'

const video = Object.assign(new EventTarget(), { readyState: 2 }) as HTMLVideoElement
const codigos = ['0000000000017', '0000000000024']
const lectura = (rawValue: string) => [{ rawValue, format: 'ean_13' }]

afterEach(() => vi.useRealTimers())

test('retoma 12 lecturas alternadas y conserva la deduplicación tras pausas y errores', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  let cuadro = lectura(codigos[0])
  let pausado = false
  const detectar = vi.fn(async () => cuadro)
  const alDetectar = vi.fn(() => { pausado = true })
  const alFallar = vi.fn()
  const obtenerRespaldo = vi.fn()
  const detener = iniciarCicloLectura(video, { detect: detectar }, obtenerRespaldo, () => pausado, alDetectar, alFallar)

  await vi.advanceTimersByTimeAsync(0)
  for (let i = 0; i < 12; i++) {
    expect(alDetectar).toHaveBeenCalledTimes(i + 1)
    expect(alDetectar).toHaveBeenLastCalledWith(codigos[i % 2])
    const consultas = detectar.mock.calls.length
    await vi.advanceTimersByTimeAsync(360)
    expect(detectar).toHaveBeenCalledTimes(consultas)

    pausado = false
    if (i === 2) detectar.mockRejectedValueOnce(new Error('Cuadro ilegible'))
    await vi.advanceTimersByTimeAsync(240)
    expect(alDetectar).toHaveBeenCalledTimes(i + 1)
    if (i < 11) {
      cuadro = lectura(codigos[(i + 1) % 2])
      await vi.advanceTimersByTimeAsync(120)
    }
  }

  cuadro = []
  await vi.advanceTimersByTimeAsync(840)
  cuadro = lectura(codigos[1])
  await vi.advanceTimersByTimeAsync(120)
  expect(alDetectar).toHaveBeenCalledTimes(13)
  expect(obtenerRespaldo).not.toHaveBeenCalled()
  expect(alFallar).not.toHaveBeenCalled()
  detener()
})

test('un detector que queda pendiente en la cuarta lectura cede al respaldo', async () => {
  vi.useFakeTimers()
  let responderTarde: ((valor: ReturnType<typeof lectura>) => void) | undefined
  const respaldo: Detector = { detect: vi.fn(async () => lectura(codigos[1])) }
  const detector: Detector = {
    detect: vi.fn()
      .mockResolvedValueOnce(lectura(codigos[0]))
      .mockResolvedValueOnce(lectura(codigos[1]))
      .mockResolvedValueOnce(lectura(codigos[0]))
      .mockImplementation(() => new Promise((resolve) => { responderTarde = resolve })),
  }
  const alDetectar = vi.fn()
  const alFallar = vi.fn()
  const detener = iniciarCicloLectura(video, detector, async () => respaldo, () => false, alDetectar, alFallar)
  await vi.advanceTimersByTimeAsync(360)
  expect(alDetectar).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(2120)
  expect(alDetectar.mock.calls).toEqual(codigos.concat(codigos).map((codigo) => [codigo]))
  responderTarde?.(lectura(codigos[0]))
  await vi.advanceTimersByTimeAsync(360)
  expect(detector.detect).toHaveBeenCalledTimes(4)
  expect(alDetectar).toHaveBeenCalledTimes(4)
  expect(alFallar).not.toHaveBeenCalled()
  detener()
  const llamadasRespaldo = vi.mocked(respaldo.detect).mock.calls.length
  await vi.advanceTimersByTimeAsync(360)
  expect(respaldo.detect).toHaveBeenCalledTimes(llamadasRespaldo)
})

test('si el respaldo también se bloquea, informa el fallo y deja de pedir cuadros', async () => {
  vi.useFakeTimers()
  const detector: Detector = { detect: vi.fn<Detector['detect']>(() => new Promise(() => {})) }
  const alDetectar = vi.fn()
  const alFallar = vi.fn()
  const detener = iniciarCicloLectura(video, detector, async () => detector, () => false, alDetectar, alFallar)

  await vi.advanceTimersByTimeAsync(3000)
  expect(detector.detect).toHaveBeenCalledTimes(1)
  expect(alFallar).toHaveBeenCalledTimes(1)
  expect(alDetectar).not.toHaveBeenCalled()
  detener()
})

test('limita los rechazos consecutivos, con un intento de respaldo antes del fallo terminal', async () => {
  vi.useFakeTimers()
  const detector: Detector = { detect: vi.fn().mockRejectedValue(new Error('Fallo del detector')) }
  const respaldo: Detector = { detect: vi.fn().mockRejectedValue(new Error('Fallo del respaldo')) }
  const alFallar = vi.fn()
  const detener = iniciarCicloLectura(video, detector, async () => respaldo, () => false, vi.fn(), alFallar)

  await vi.advanceTimersByTimeAsync(2000)
  expect(detector.detect).toHaveBeenCalledTimes(3)
  expect(respaldo.detect).toHaveBeenCalledTimes(3)
  expect(alFallar).toHaveBeenCalledTimes(1)
  detener()
})
