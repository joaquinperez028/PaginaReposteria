import type { EstadoFuente, ResultadoProducto } from '../servidor/buscarProducto'

export type { ResultadoProducto }

export type ConsultaProducto = {
  estado: 'encontrado' | 'no-encontrado' | 'sin-conexion' | 'indisponible'
  resultados: ResultadoProducto[]
}

export async function buscarProductoEnFuentes(codigo: string, signal: AbortSignal): Promise<ConsultaProducto> {
  if (!navigator.onLine) return { estado: 'sin-conexion', resultados: [] }
  try {
    const res = await fetch(`/api/producto?fuente=off&diagnostico=1&codigo=${encodeURIComponent(codigo)}`, { signal })
    if (!res.ok) throw new Error('Consulta no disponible')
    const { resultados, fuentes } = await res.json() as { resultados: ResultadoProducto[]; fuentes: EstadoFuente[] }
    if (resultados.length) return { estado: 'encontrado', resultados }
    if (fuentes.some((f) => f.estado === 'no-esta')) return { estado: 'no-encontrado', resultados }
  } catch {
    if (!navigator.onLine) return { estado: 'sin-conexion', resultados: [] }
  }
  return { estado: 'indisponible', resultados: [] }
}
