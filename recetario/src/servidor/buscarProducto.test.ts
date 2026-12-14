import { afterEach, expect, test, vi } from 'vitest'
import { GET } from '../../api/producto'

const codigo = '7730241003654'
const req = (consulta = '') => new Request(`https://recetario.test/api/producto?codigo=${codigo}${consulta}`)
afterEach(() => vi.unstubAllGlobals())

test('la consulta de la app usa solo Open Food Facts y conserva la base de la etiqueta', async () => {
  const fetch = vi.fn(async (_url: string) => Response.json({
    product: {
      product_name_es: 'Producto de prueba',
      quantity: '900 ml',
      brands: 'Marca de prueba',
      ingredients_text_es: 'Agua',
      allergens_tags: [],
      nutrition_data_per: 'serving',
      serving_size: '200 ml',
      nutriments: { sugars_serving: 0, 'energy-kcal_serving': 20 },
    },
  }))
  vi.stubGlobal('fetch', fetch)
  const res = await GET(req('&fuente=off&diagnostico=1'))
  const { resultados: [item], fuentes } = await res.json()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0]?.[0]).toContain('world.openfoodfacts.org')
  expect(fuentes[0].estado).toBe('encontrado')
  expect(item.presentacion).toEqual({ cantidad: 900, unidad: 'ml' })
  expect(item.etiqueta.alergenos).toBeUndefined()
  expect(item.etiqueta.nutricion).toBe('por porción (200 ml)\nEnergía: 20 kcal\nAzúcares: 0 g')
})

test('conserva la respuesta heredada y distingue 404 de 503 para la app', async () => {
  const fetch = vi.fn(async (_url: string) => new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', fetch)
  expect(await (await GET(req())).json()).toEqual({ resultados: [] })
  expect(fetch.mock.calls.length).toBeGreaterThan(1)
  const consulta = () => GET(req('&fuente=off&diagnostico=1')).then(r => r.json())
  expect((await consulta()).fuentes[0].estado).toBe('no-esta')
  fetch.mockImplementation(async () => new Response(null, { status: 503 }))
  expect((await consulta()).fuentes[0].estado).toBe('error')
})

test.each([false, true])('VTEX exige el mismo GTIN del SKU (coincide: %s)', async (coincide) => {
  const gtin = '0000000000017'
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('https://www.eldorado.com.uy/')) {
      return Response.json([
        { productName: 'Producto discordante', items: [{ ean: '0000000000024' }, {}] },
        { productName: 'Producto correcto', items: [{ ean: '0000000000024' }, ...(coincide ? [{
          ean: '000000000017', sellers: [{ commertialOffer: { Price: 42 } }],
        }] : [])] },
      ])
    }
    if (url.startsWith('https://api.upcitemdb.com/')) return Response.json({ items: [{ title: 'Otra fuente' }] })
    return new Response(null, { status: 404 })
  })
  const res = await GET(new Request(`https://recetario.test/api/producto?codigo=${gtin}&diagnostico=1`))
  const { resultados, fuentes } = await res.json()
  expect(resultados).toEqual([
    ...(coincide ? [expect.objectContaining({ fuente: 'eldorado', nombre: 'Producto correcto', precio: 42 })] : []),
    expect.objectContaining({ fuente: 'upcitemdb', nombre: 'Otra fuente' }),
  ])
  expect(fuentes).toContainEqual(expect.objectContaining({
    fuente: 'eldorado', estado: coincide ? 'encontrado' : 'no-esta',
  }))
})

