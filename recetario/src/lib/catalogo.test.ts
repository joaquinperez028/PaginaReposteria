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

  it('conserva la presentación y los precios de una ficha histórica sin neto', () => {
    const anterior = { ...item, contenidoNeto: undefined }
    const nuevo = { cantidad: 0.8, unidad: 'kg' } as const
    const corregido = corregirEnvase(anterior, nuevo)
    expect(corregido.contenidoNeto).toEqual(nuevo)
    expect(corregido.presentacion).toEqual(anterior.presentacion)
    expect(corregido.precios).toEqual(anterior.precios)
  })

  it('conserva la falta de asociación tras informar el mismo tamaño, reabrir y corregir el neto', () => {
    const anterior = { ...item, contenidoNeto: undefined }
    const informado = corregirEnvase(anterior, medioKilo)
    const reabierto: ItemCatalogo = JSON.parse(JSON.stringify(informado))
    const corregido = corregirEnvase(reabierto, ochocientosGramos)
    expect(corregido.contenidoNeto).toEqual(ochocientosGramos)
    expect(corregido.presentacion).toEqual(anterior.presentacion)
    expect(corregido.precios).toEqual(anterior.precios)
    expect(corregido.precios.map((precio) => precioBase(corregido, precio))).toEqual([200, 200, 180])
  })

  it('conserva el neto al dejarlo vacío y usa ese neto anterior en la siguiente corrección', () => {
    const diferente = { ...item, presentacion: { cantidad: 1, unidad: 'kg' } as const }
    const guardadoVacio = corregirEnvase(diferente, undefined)
    expect(guardadoVacio).toEqual(diferente)
    const corregido = corregirEnvase(guardadoVacio, ochocientosGramos)
    expect(corregido.presentacion).toEqual(diferente.presentacion)
    expect(corregido.precios[0]).toEqual(diferente.precios[0])
    expect(corregido.precios[2]).toEqual(diferente.precios[2])
    expect(corregido.precios[1].presentacion).toEqual(ochocientosGramos)
  })

  it('actualiza un precio explícito en litros equivalente al neto anterior en mililitros', () => {
    const neto = { cantidad: 900, unidad: 'ml' } as const
    const aceite = { ...item, contenidoNeto: neto, presentacion: neto, precios: [
      { precio: 99, fecha, presentacion: { cantidad: 0.9, unidad: 'l' } as const },
      { precio: 120, fecha, presentacion: { cantidad: 1, unidad: 'l' } as const },
    ] }
    const nuevo = { cantidad: 750, unidad: 'ml' } as const
    expect(corregirEnvase(aceite, nuevo).precios).toEqual([
      { ...aceite.precios[0], presentacion: nuevo }, aceite.precios[1],
    ])
  })

  const provisional: ItemCatalogo = {
    ...item, contenidoNeto: undefined, presentacion: { cantidad: 1, unidad: 'u' },
    presentacionProvisional: true, precios: [], puntoPreferidoId: undefined,
  }

  it('completa una presentación provisional dentro de su familia sin dependencias y quita la marca', () => {
    const porPeso: ItemCatalogo = { ...provisional, presentacion: { cantidad: 1, unidad: 'g' } }
    const corregido = corregirEnvase(porPeso, ochocientosGramos)
    expect(corregido.presentacion).toEqual(ochocientosGramos)
    expect(corregido.contenidoNeto).toEqual(ochocientosGramos)
    expect(corregido.presentacionProvisional).toBeUndefined()
  })

  it('rechaza cambiar de familia una presentación provisional aun sin dependencias', () => {
    expect(() => corregirEnvase(provisional, { cantidad: 800, unidad: 'ml' })).toThrow(/unidades compatibles/)
  })

  it('valida la familia de la presentación habitual aunque el neto previo sea de otra familia', () => {
    const historico: ItemCatalogo = { ...item, presentacion: { cantidad: 1, unidad: 'u' } }
    expect(() => corregirEnvase(historico, ochocientosGramos)).toThrow(/unidades compatibles/)
    const compatible = { cantidad: 2, unidad: 'u' } as const
    expect(corregirEnvase(historico, compatible)).toEqual({
      ...historico, contenidoNeto: compatible, contenidoNetoSinAsociar: true,
    })
  })

  it('rechaza cambiar de familia con precios, con líneas de receta o sin marca de origen', () => {
    expect(() => corregirEnvase({ ...provisional, precios: item.precios }, ochocientosGramos)).toThrow(/unidades compatibles/)
    expect(() => corregirEnvase(provisional, ochocientosGramos, true)).toThrow(/unidades compatibles/)
    expect(() => corregirEnvase({ ...provisional, presentacionProvisional: undefined }, ochocientosGramos))
      .toThrow(/unidades compatibles/)
  })

  it('conserva las unidades de los precios al guardar el mismo contenido neto', () => {
    expect(corregirEnvase(item, { ...medioKilo })).toEqual(item)
  })
})
