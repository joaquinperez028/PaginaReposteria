import { baseDe } from './costeo'
import { pesos } from './formato'
import { textoPresentacion } from './presentacion'
import { precioBase, presentacionDe } from './receta'
import type { ItemCatalogo, PrecioEnPunto } from './tipos'

export function precioVisible(item: ItemCatalogo, precio: PrecioEnPunto) {
  const presentacion = presentacionDe(item, precio)
  const base = baseDe(presentacion.unidad)
  const unidad = { kg: 'kg', l: 'L', u: 'unidad' }[base]
  return {
    tipo: precio.fuente === 'web' ? 'Precio de referencia' : 'Precio pagado',
    monto: `${pesos(precio.precio)} por ${textoPresentacion(presentacion)}`,
    unidad,
    referencia: base !== 'u' || presentacion.cantidad !== 1
      ? `${pesos(precioBase(item, precio))}/${unidad}`
      : undefined,
  }
}
