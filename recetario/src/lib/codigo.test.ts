import { expect, test } from 'vitest'
import { codigoNormalizado, codigoInterno } from './codigo'
import { calcularReceta } from './receta'
import { catalogoEjemplo, equiposEjemplo, recetasEjemplo } from '../data/ejemplo'

test('valida EAN-13, EAN-8, UPC-A y UPC-E sin perder ceros', () => {
  expect(codigoNormalizado('7730241003654')).toBe('7730241003654')
  expect(codigoNormalizado('77306210')).toBe('77306210')
  expect(codigoNormalizado('012345000058')).toBe('0012345000058')
  expect(codigoNormalizado('01234558', 'upc_e')).toBe('0012345000058')
  expect(codigoNormalizado('7730241003655')).toBeUndefined()
  expect(codigoNormalizado('01234559', 'upc_e')).toBeUndefined()
  expect(codigoInterno('2100000000009')).toBe(true)
})

test('la línea de zanahoria y el costo por porción usan el mismo cálculo', () => {
  const receta = recetasEjemplo.find((r) => r.id === 'torta-zanahoria')!
  const calc = calcularReceta(receta, catalogoEjemplo, equiposEjemplo)
  expect(calc.ingredientes.find((l) => l.item.id === 'zanahoria')?.costo).toBeCloseTo(22.5)
  expect(calc.costoPorcion).toBeCloseTo(calc.total / calc.porciones)
})
