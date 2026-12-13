import type { Unidad } from '../lib/costeo'
import type { ItemCatalogo } from '../lib/tipos'

export interface FilaFotoLote {
  /** UUID de la ficha, asignado al crear la fila y conservado en cada reintento. */
  id: string
  nombre: string
  marca?: { id?: string; nombre: string }
  importe: number
  cantidad: number
  unidad: Unidad
  /** Fecha local de compra (AAAA-MM-DD). */
  fecha: string
  puntoId?: string
}

export type ResultadoFilaFotoLote =
  | { id: string; estado: 'guardada' }
  | { id: string; estado: 'fallida'; mensaje: string }

export class Error_Fila_Foto extends Error {}

export function fichaDeFila(fila: FilaFotoLote): ItemCatalogo {
  const { id, unidad, cantidad, importe, puntoId } = fila
  const nombre = fila.nombre.trim()
  if (!nombre) throw new Error_Fila_Foto('Ingresá el nombre del ingrediente.')
  if (!Number.isFinite(cantidad) || cantidad <= 0) throw new Error_Fila_Foto('Ingresá una cantidad mayor a cero.')
  if (!Number.isFinite(importe) || importe < 0) throw new Error_Fila_Foto('Ingresá un importe mayor o igual a cero.')
  const fecha = new Date(`${fila.fecha}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fila.fecha) || !Number.isFinite(fecha.getTime()) ||
      fecha.toISOString().slice(0, 10) !== fila.fecha) {
    throw new Error_Fila_Foto('Ingresá una fecha de compra válida.')
  }
  const presentacion = { cantidad, unidad }
  return {
    id, tipo: 'ingrediente', nombre, presentacion,
    marca: fila.marca?.nombre.trim() || undefined,
    marcaId: fila.marca?.id,
    categoria: 'Sin categoría', merma: 0, usos: [], tono: '#EDE2CB',
    precios: [{ precio: importe, presentacion, fecha: `${fila.fecha}T00:00:00`, fuente: 'manual', puntoId }],
    puntoPreferidoId: puntoId,
  }
}
