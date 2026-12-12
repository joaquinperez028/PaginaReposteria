import { describe, expect, it } from 'vitest'
import { corregirEnvase } from './catalogo'
import { calcularReceta, precioBase } from './receta'
import type { ItemCatalogo, Receta } from './tipos'

const medioKilo = { cantidad: 500, unidad: 'g' } as const
const ochocientosGramos = { cantidad: 800, unidad: 'g' } as const
const fecha = '2026-12-12'
const item: ItemCatalogo = {
  id: 'harina', tipo: 'ingrediente', nombre: 'Harina', categoria: 'Secos', tono: '#EDE2CB',
  merma: 0, usos: [], contenidoNeto: medioKilo, presentacion: medioKilo, puntoPreferidoId: 'explicito',
  precios: [
    { puntoId: 'habitual', precio: 100, fecha },
    { puntoId: 'explicito', precio: 100, fecha, presentacion: { cantidad: 0.5, unidad: 'kg' }, fuente: 'web' },
    { puntoId: 'otro', precio: 180, fecha, presentacion: { cantidad: 1, unidad: 'kg' } },
  ],
}
const receta: Receta = {
  id: 'torta', tipo: 'receta', nombre: 'Torta', estado: 'idea', categoria: 'Dulce', tono: '#EDE2CB',
  rendimiento: { tipo: 'unidades', cantidad: 1 }, pasos: [],
  lineas: [{ id: 'linea', itemId: item.id, cantidad: 100, unidad: 'g', puntoId: 'explicito' }],
}

describe('corregirEnvase', () => {
  it('recalcula el precio heredado y el explícito equivalente conservando el otro tamaño y la receta', () => {
    const corregido = corregirEnvase(item, ochocientosGramos)
    expect(item.precios.map((precio) => precioBase(item, precio))).toEqual([200, 200, 180])
    expect(corregido).toEqual({
      ...item, contenidoNeto: ochocientosGramos, presentacion: ochocientosGramos,
      precios: [item.precios[0], { ...item.precios[1], presentacion: ochocientosGramos }, item.precios[2]],
    })
    expect(corregido.precios.map((precio) => precioBase(corregido, precio))).toEqual([125, 125, 180])
    expect(calcularReceta(receta, [item], []).total).toBe(20)
    const calculo = calcularReceta(receta, [corregido], [])
    expect(calculo.total).toBe(12.5)
    expect(calculo.ingredientes[0].linea).toEqual(receta.lineas[0])
  })

  it('conserva la habitual y sus precios si el neto corresponde a un envase distinto', () => {
    const diferente = { ...item, presentacion: { cantidad: 1, unidad: 'kg' } as const }
    const corregido = corregirEnvase(diferente, ochocientosGramos)
    expect(corregido.presentacion).toEqual(diferente.presentacion)
    expect(corregido.precios).toEqual([
      diferente.precios[0], { ...diferente.precios[1], presentacion: ochocientosGramos }, diferente.precios[2],
    ])
  })

  it('usa la presentación habitual anterior si el contenido neto no estaba cargado', () => {
    const anterior = { ...item, contenidoNeto: undefined }
    const nuevo = { cantidad: 0.8, unidad: 'kg' } as const
    const corregido = corregirEnvase(anterior, nuevo)
    expect(corregido.contenidoNeto).toEqual(nuevo)
    expect(corregido.presentacion).toEqual(nuevo)
    expect(corregido.precios[1].presentacion).toEqual(nuevo)
  })

  it('conserva las presentaciones al dejar vacío el dato opcional', () => {
    expect(corregirEnvase(item, undefined)).toEqual({ ...item, contenidoNeto: undefined })
  })

  it('conserva las unidades de los precios al guardar el mismo contenido neto', () => {
    expect(corregirEnvase(item, { ...medioKilo })).toEqual(item)
  })
})
