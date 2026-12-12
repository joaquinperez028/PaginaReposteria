import { claveCodigo } from './codigo'
import { baseDe, enUnidadCompra, type Presentacion } from './costeo'
import type { ItemCatalogo } from './tipos'

function textoBuscable(texto: string) {
  return texto.toLocaleLowerCase('es-UY').normalize('NFD').replace(/\p{Diacritic}/gu, '')
}

export function coincideProducto(item: ItemCatalogo, consulta: string): boolean {
  const texto = textoBuscable(consulta.trim())
  if (!texto) return true
  if (item.codigo && claveCodigo(item.codigo) === claveCodigo(texto)) return true
  if (item.codigoInterno?.includes(texto)) return true
  return [item.nombre, item.marca, item.variante, item.codigo].some((valor) => valor && textoBuscable(valor).includes(texto))
}

function mismoTamano(primero: Presentacion, segundo: Presentacion): boolean {
  const base = baseDe(primero.unidad)
  if (base !== baseDe(segundo.unidad)) return false
  const a = enUnidadCompra(primero.cantidad, primero.unidad, base)
  const b = enUnidadCompra(segundo.cantidad, segundo.unidad, base)
  return Math.abs(a - b) <= Number.EPSILON * Math.max(a, b)
}

export function corregirEnvase(item: ItemCatalogo, contenidoNeto: Presentacion | undefined): ItemCatalogo {
  const anterior = item.contenidoNeto ?? item.presentacion
  if (!contenidoNeto || (anterior.cantidad === contenidoNeto.cantidad && anterior.unidad === contenidoNeto.unidad)) {
    return { ...item, contenidoNeto }
  }
  if (baseDe(anterior.unidad) !== baseDe(contenidoNeto.unidad)) {
    throw new Error('Usá unidades compatibles con el envase anterior.')
  }
  return {
    ...item,
    contenidoNeto,
    presentacion: mismoTamano(item.presentacion, anterior) ? contenidoNeto : item.presentacion,
    precios: item.precios.map((precio) => precio.presentacion && mismoTamano(precio.presentacion, anterior)
      ? { ...precio, presentacion: contenidoNeto }
      : precio),
  }
}

