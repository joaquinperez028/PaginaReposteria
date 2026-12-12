import { afterEach, expect, test, vi } from 'vitest'
import { conPlazo } from './conPlazo'

afterEach(() => vi.useRealTimers())

test('una inicialización que sigue pendiente vence y libera el temporizador', async () => {
  vi.useFakeTimers()
  const resultado = expect(conPlazo(new Promise(() => {}), 5000)).rejects.toThrow('Tiempo de espera agotado')
  await vi.advanceTimersByTimeAsync(5000)
  await resultado
  expect(vi.getTimerCount()).toBe(0)
})

test('cancelar corta la espera aunque la operación original siga pendiente', async () => {
  vi.useFakeTimers()
  const control = new AbortController()
  const resultado = expect(conPlazo(new Promise(() => {}), 5000, control.signal))
    .rejects.toMatchObject({ name: 'AbortError' })
  control.abort()
  await resultado
  expect(vi.getTimerCount()).toBe(0)
})
