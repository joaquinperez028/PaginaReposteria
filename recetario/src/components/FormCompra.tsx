// "¿Cuánto compraste, cuánto pagaste y dónde?" — se usa al cargar un producto y al actualizar un precio.
import { useEffect, useState } from 'react'
import { useDatos } from '../data/almacen'
import { baseDe, precioPorUnidadBase, type Presentacion, type Unidad } from '../lib/costeo'
import { costo } from '../lib/formato'
import type { PrecioEnPunto, PuntoVenta } from '../lib/tipos'
import { FormPuntoVenta } from './FormPuntoVenta'

const UNIDADES: { u: Unidad; texto: string }[] = [
  { u: 'g', texto: 'g' },
  { u: 'kg', texto: 'kg' },
  { u: 'ml', texto: 'ml' },
  { u: 'l', texto: 'l' },
  { u: 'u', texto: 'unid.' },
]

const NOMBRE_BASE = { kg: 'kilo', l: 'litro', u: 'unidad' } as const

export interface DatosCompra {
  presentacion: Presentacion
  /** undefined si no se cargó precio */
  precio?: PrecioEnPunto
  /** punto nuevo creado en el formulario */
  puntoNuevo?: PuntoVenta
}

const numero = (t: string) => Number(t.replace(',', '.'))

/**
 * Campos de compra. `unidadesPermitidas` limita las unidades cuando el producto ya existe
 * (un producto que se compra por peso no puede pasar a litros sin romper las recetas).
 */
export function CamposCompra({
  inicial,
  precioObligatorio = false,
  unidadesPermitidas,
  onCambio,
}: {
  inicial?: { presentacion?: Presentacion; precio?: number; puntoId?: string; puntoNombre?: string; fecha?: string }
  precioObligatorio?: boolean
  unidadesPermitidas?: Unidad[]
  onCambio: (datos: DatosCompra | null) => void
}) {
  const { puntos } = useDatos()
  const [cantidad, setCantidad] = useState(inicial?.presentacion ? String(inicial.presentacion.cantidad) : '')
  const [unidad, setUnidad] = useState<Unidad>(inicial?.presentacion?.unidad ?? unidadesPermitidas?.[0] ?? 'g')
  const [precio, setPrecio] = useState(inicial?.precio === undefined ? '' : String(inicial.precio))
  const [puntoId, setPuntoId] = useState(inicial?.puntoId ?? '')
  const [agregandoPunto, setAgregandoPunto] = useState(Boolean(!inicial?.puntoId && inicial?.puntoNombre))
  const [puntoGuardado, setPuntoGuardado] = useState<PuntoVenta>()
  const [fecha, setFecha] = useState(inicial?.fecha?.slice(0, 10) ?? new Date().toLocaleDateString('sv-SE'))

  const positivo = (texto: string) => Number.isFinite(numero(texto)) && numero(texto) > 0
  const importeValido = (texto: string) => Boolean(texto.trim()) && Number.isFinite(numero(texto)) && numero(texto) >= 0
  const cantidadOk = positivo(cantidad)
  const precioOk = importeValido(precio)
  const presentacion: Presentacion | undefined = cantidadOk ? { cantidad: numero(cantidad), unidad } : undefined
  const porBase = presentacion && precioOk ? precioPorUnidadBase(numero(precio), presentacion) : undefined

  // Calcula el resultado y avisa al formulario padre en cada cambio.
  useEffect(() => {
    if (agregandoPunto || !cantidadOk || ((precioObligatorio || precio.trim()) && !precioOk) || (precioOk && !fecha)) {
      onCambio(null)
      return
    }
    const pres = { cantidad: numero(cantidad), unidad }
    onCambio({
      presentacion: pres,
      precio: precioOk ? {
        puntoId: puntoId || undefined, precio: numero(precio), presentacion: pres, fecha: `${fecha}T00:00:00`, fuente: 'manual',
      } : undefined,
    })
  }, [agregandoPunto, cantidad, cantidadOk, fecha, onCambio, precio, precioObligatorio, precioOk, puntoId, unidad])

  const campo = 'h-[52px] w-full min-w-0 rounded-[14px] border-[1.5px] border-borde-fuerte bg-tarjeta px-3.5 text-cacao outline-none focus:border-frutilla'
  const disponibles = UNIDADES.filter((x) => !unidadesPermitidas || unidadesPermitidas.includes(x.u))
  const lugares = puntoGuardado && !puntos.some(({ id }) => id === puntoGuardado.id) ? [...puntos, puntoGuardado] : puntos

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="mb-1.5 text-[13px] font-medium text-tinta-media">Lo que comprás (el paquete o la cantidad)</legend>
        <div className="flex gap-2">
          <label className="w-28 shrink-0">
            <span className="solo-lector">Cantidad comprada</span>
            <input
              inputMode="decimal"
              value={cantidad}
              placeholder="500"
              onChange={(e) => setCantidad(e.target.value)}
              className={`numeros text-xl ${campo}`}
            />
          </label>
          <div role="radiogroup" aria-label="Unidad de compra" className="flex flex-1 gap-1">
            {disponibles.map(({ u, texto }) => (
              <button
                type="button"
                role="radio"
                aria-checked={unidad === u}
                key={u}
                onClick={() => setUnidad(u)}
                className={`h-[52px] flex-1 rounded-xl text-[15px] font-semibold ${
                  unidad === u ? 'bg-cacao text-fondo' : 'border-[1.5px] border-borde-fuerte bg-tarjeta text-cacao'
                }`}
              >
                {texto}
              </button>
            ))}
          </div>
        </div>
      </fieldset>

      <div className="flex gap-2">
        <label className="flex w-36 shrink-0 flex-col gap-1.5 text-[13px] font-medium text-tinta-media">
          Precio pagado (UYU)
          <span className={`flex items-center gap-1 ${campo}`}>
            <span className="numeros text-lg text-tinta-suave">$</span>
            <input
              inputMode="decimal"
              value={precio}
              placeholder={precioObligatorio ? '' : 'opcional'}
              onChange={(e) => setPrecio(e.target.value)}
              className="numeros w-full min-w-0 bg-transparent text-xl outline-none placeholder:text-base placeholder:text-tinta-suave"
            />
          </span>
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-[13px] font-medium text-tinta-media">
          Comercio (opcional)
          <select
            value={puntoId}
            disabled={agregandoPunto}
            onChange={(e) => setPuntoId(e.target.value)}
            className={`text-base ${campo}`}
          >
            <option value="">Sin comercio</option>
            {puntoId && !lugares.some(({ id }) => id === puntoId) &&
              <option value={puntoId}>Comercio histórico</option>}
            {lugares.filter(p => !p.archivado || p.id === puntoId).map((p) => (
              <option key={p.id} value={p.id}>
                {[p.nombre, p.localidad, p.notas].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex flex-col gap-1.5 text-[13px] font-medium text-tinta-media">
        Fecha de compra
        <input type="date" className={campo} value={fecha} onChange={(e) => setFecha(e.target.value)} />
      </label>

      {agregandoPunto ? (
        <FormPuntoVenta
          nombreInicial={inicial?.puntoNombre}
          textoGuardar="Guardar lugar para próximas compras"
          alGuardar={(punto) => {
            setPuntoGuardado(punto)
            setPuntoId(punto.id)
            setAgregandoPunto(false)
          }}
          alCancelar={() => setAgregandoPunto(false)}
        />
      ) : (
        <button type="button" className="min-h-11 self-start rounded-xl border border-borde-fuerte px-3 text-sm font-semibold"
          onClick={() => setAgregandoPunto(true)}>Agregar lugar</button>
      )}

      {porBase !== undefined && presentacion && (
        <p className="numeros m-0 rounded-xl bg-pistacho-claro px-3 py-2 text-sm text-pistacho-osc">
          = {costo(porBase)} por {NOMBRE_BASE[baseDe(presentacion.unidad)]}
        </p>
      )}
    </div>
  )
}
