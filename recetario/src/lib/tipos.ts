import type { MetodoPrecio, Presentacion, Unidad } from './costeo'

export type Estado = 'idea' | 'probada' | 'lista'

export interface PuntoVenta {
  id: string
  nombre: string
  localidad?: string
  mapsUrl?: string
  notas?: string
  archivado?: boolean
}

export interface PrecioEnPunto {
  puntoId?: string
  puntoNombre?: string
  /** Lo que se pagó por la presentación (ej. $99 por 900 ml). */
  precio: number
  /** Si en este punto se vende en otro tamaño que el habitual del producto. */
  presentacion?: Presentacion
  fecha: string // ISO
  fuente?: 'manual' | 'web' // 'web' = tomado de la tienda online del supermercado
}

export interface EtiquetaProducto {
  fuente: string
  enlace?: string
  ingredientes?: string
  alergenos?: string
  nutricion?: string
}

export interface ItemCatalogo {
  id: string
  archivado?: boolean
  tipo: 'ingrediente' | 'insumo'
  nombre: string
  marca?: string
  marcaId?: string
  variante?: string
  codigo?: string
  codigoInterno?: string
  categoria: string
  categoriaId?: string
  contenidoNeto?: Presentacion
  /** El neto se informó sin establecer qué presentación o precios le corresponden. */
  contenidoNetoSinAsociar?: true
  etiqueta?: EtiquetaProducto
  creditoFoto?: string
  fotoId?: string
  /** Presentación habitual de compra: 1 kg, 500 g, 900 ml, 30 u… */
  presentacion: Presentacion
  /** La presentación solo indica una unidad de uso elegida al crear la ficha. */
  presentacionProvisional?: true
  merma: number // 0–1
  coccionMin?: number
  usos: string[]
  precios: PrecioEnPunto[]
  puntoPreferidoId?: string
  /** Color del recuadro mientras no hay foto. */
  tono: string
  foto?: string
}

export interface Equipo {
  id: string
  nombre: string
  energia: 'gas' | 'electricidad'
  costoHora: number
}

export interface LineaReceta {
  id: string
  itemId: string
  cantidad: number
  unidad: Unidad
  merma?: number // si difiere de la del catálogo
  puntoId?: string // si difiere del preferido
  puntoNombre?: string
  nota?: string
  pendiente?: { motivo: 'ingredienteEliminado'; nombre: string }
}

export interface Paso {
  id: string
  texto: string
  minutos: number
  equipoId?: string
}

export type Rendimiento =
  | { tipo: 'peso'; totalGramos: number; porcionGramos: number }
  | { tipo: 'volumen'; totalMl: number; porcionMl: number }
  | { tipo: 'unidades'; cantidad: number }

export interface Receta {
  id: string
  tipo: 'receta' // futuro: 'evento', 'inventario'
  nombre: string
  categoria: string
  estado: Estado
  rendimiento: Rendimiento
  lineas: LineaReceta[]
  pasos: Paso[]
  precioVenta?: { precio: number; metodo: MetodoPrecio }
  notas?: string
  numeroFicha?: string
  preparacionMin?: number
  coccionMin?: number
  emplatado?: string
  utensilios?: string
  nutricion?: string
  tono: string
  foto?: string
  fotoId?: string
}

export interface Configuracion {
  foodCostObjetivo: number
  recargoRapido: number
  diasPrecioViejo: number
}
