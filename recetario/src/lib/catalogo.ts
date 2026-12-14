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

export class Error_Envase extends Error {}

export function corregirEnvase(
  item: ItemCatalogo,
  contenidoNeto: Presentacion | undefined,
  tieneLineas = false,
): ItemCatalogo {
  if (!contenidoNeto) return item
  const familia = baseDe(item.presentacion.unidad)
  if (familia !== baseDe(contenidoNeto.unidad)) {
    throw new Error_Envase('Usá unidades compatibles con la presentación de esta ficha. Para otra familia de unidades, cargá un producto nuevo.')
  }
  if (item.presentacionProvisional && !item.precios.length && !tieneLineas) {
    return {
      ...item, contenidoNeto, presentacion: contenidoNeto,
      presentacionProvisional: undefined, contenidoNetoSinAsociar: undefined,
    }
  }
  const anterior = item.contenidoNeto
  if (!anterior || baseDe(anterior.unidad) !== familia || item.contenidoNetoSinAsociar) {
    return { ...item, contenidoNeto, contenidoNetoSinAsociar: true }
  }
  if (anterior.cantidad === contenidoNeto.cantidad && anterior.unidad === contenidoNeto.unidad) return item
  return {
    ...item,
    contenidoNeto,
    presentacion: mismoTamano(item.presentacion, anterior) ? contenidoNeto : item.presentacion,
    precios: item.precios.map((precio) => precio.presentacion && mismoTamano(precio.presentacion, anterior)
      ? { ...precio, presentacion: contenidoNeto }
      : precio),
  }
}

