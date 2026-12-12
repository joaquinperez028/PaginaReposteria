import { claveCodigo } from './codigo'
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

