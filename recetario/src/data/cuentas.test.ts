import { expect, it, vi } from 'vitest'

it('envía un único protocolo de gestión en la cabecera efectiva del SDK', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'http://127.0.0.1:54321')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'clave-sintetica')
  const cabeceras: Headers[] = []
  vi.stubGlobal('fetch', async (_entrada: RequestInfo | URL, opciones?: RequestInit) => {
    cabeceras.push(new Headers(opciones?.headers))
    return new Response('[]', { headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const { supabase } = await import('./cuentas')
    await supabase!.from('recetario_registros').select('id')
    expect(cabeceras).toHaveLength(1)
    expect(cabeceras[0]!.get('x-client-info')).toBe('recetario-gestion/1')
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.resetModules()
  }
})
