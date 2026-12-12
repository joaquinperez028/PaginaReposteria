import { afterEach, expect, test, vi } from 'vitest'
import { GET } from '../../api/producto'
import { buscarProductoEnFuentes } from './buscarProducto'

afterEach(() => vi.unstubAllGlobals())

test.each([404, 503])('una respuesta %s de OFF permite usar otra fuente con procedencia', async (estadoOff) => {
  const codigo = '0000000000017'
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('/api/producto?')) return GET(new Request(new URL(url, 'https://recetario.test')))
    if (url.startsWith('https://world.openfoodfacts.org/')) return new Response(null, { status: estadoOff })
    if (url.startsWith('https://www.eldorado.com.uy/')) {
      return Response.json([{ productName: 'Producto simulado 500 g', items: [{ ean: codigo }] }])
    }
    return new Response(null, { status: 404 })
  })

  const consulta = await buscarProductoEnFuentes(codigo, new AbortController().signal)
  expect(consulta.estado).toBe('encontrado')
  expect(consulta.resultados).toEqual([expect.objectContaining({
    nombre: 'Producto simulado 500 g', fuente: 'eldorado', fuenteNombre: 'El Dorado', pais: 'UY',
  })])
})

test('una ficha parcial de OFF queda disponible después de las coincidencias con nombre', async () => {
  const codigo = '0000000000017'
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('/api/producto?')) return GET(new Request(new URL(url, 'https://recetario.test')))
    if (url.startsWith('https://world.openfoodfacts.org/')) {
      return Response.json({ product: { image_front_small_url: 'https://imagen.test/ejemplo.jpg' } })
    }
    if (url.startsWith('https://api.upcitemdb.com/')) return Response.json({ items: [{ title: 'Ficha con nombre' }] })
    return new Response(null, { status: 404 })
  })

  const consulta = await buscarProductoEnFuentes(codigo, new AbortController().signal)
  expect(consulta.resultados.map((item) => item.fuente)).toEqual(['upcitemdb', 'openfoodfacts'])
  expect(consulta.resultados[1]?.etiqueta?.fuente).toBe('Open Food Facts')
})
