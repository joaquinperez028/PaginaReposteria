import { useRef, useState } from 'react'
import { nuevoId, useDatos } from '../data/almacen'
import { Error_Punto_Venta } from '../data/catalogos'
import type { PuntoVenta } from '../lib/tipos'

const campo = 'min-h-11 w-full rounded-xl border border-borde-fuerte bg-tarjeta px-3 py-2 text-base text-cacao focus-visible:outline-2 focus-visible:outline-frutilla'
export const botonPunto = 'min-h-11 rounded-xl bg-cacao px-4 py-2 text-sm font-semibold text-fondo disabled:opacity-50'

export function FormPuntoVenta({ inicial, nombreInicial = '', textoGuardar = 'Guardar lugar', alGuardar, alCancelar }: {
  inicial?: PuntoVenta
  nombreInicial?: string
  textoGuardar?: string
  alGuardar: (punto: PuntoVenta) => void
  alCancelar: () => void
}) {
  const { guardarPunto } = useDatos()
  const [punto, setPunto] = useState<PuntoVenta>(() => inicial ?? { id: `p-${nuevoId()}`, nombre: nombreInicial })
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const enCurso = useRef(false)

  async function guardar() {
    if (enCurso.current) return
    enCurso.current = true
    setGuardando(true)
    setError('')
    try {
      alGuardar(await guardarPunto(punto, Boolean(inicial)))
    } catch (causa) {
      setError(causa instanceof Error_Punto_Venta
        ? causa.message
        : 'No se pudo guardar el lugar en el dispositivo. Volvé a intentar.')
    } finally {
      enCurso.current = false
      setGuardando(false)
    }
  }

  return (
    <fieldset disabled={guardando} className="m-0 grid min-w-0 gap-3 rounded-2xl border border-borde bg-tarjeta p-4"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault()
          void guardar()
        }
      }}>
      <legend className="px-1 font-semibold">{inicial ? 'Editar lugar' : 'Nuevo lugar'}</legend>
      <label className="grid gap-1 text-sm">Nombre del lugar
        <input className={campo} value={punto.nombre} onChange={(e) => setPunto({ ...punto, nombre: e.target.value })} />
      </label>
      <label className="grid gap-1 text-sm">Localidad (opcional)
        <input className={campo} value={punto.localidad ?? ''} onChange={(e) => setPunto({ ...punto, localidad: e.target.value })} />
      </label>
      <label className="grid gap-1 text-sm">Observación (opcional)
        <textarea className={campo} rows={2} value={punto.notas ?? ''} onChange={(e) => setPunto({ ...punto, notas: e.target.value })} />
      </label>
      <label className="grid gap-1 text-sm">Enlace de Google Maps (opcional)
        <input className={campo} inputMode="url" value={punto.mapsUrl ?? ''} onChange={(e) => setPunto({ ...punto, mapsUrl: e.target.value })} />
      </label>
      <p className="m-0 text-sm text-tinta-media">Para agregar una sucursal con el mismo nombre, usá una localidad u observación y un enlace de Maps distintos.</p>
      {error && <p className="m-0 rounded-xl bg-aviso-fondo px-3 py-2 text-sm text-aviso" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={botonPunto} onClick={() => void guardar()}>{guardando ? 'Guardando…' : textoGuardar}</button>
        <button type="button" className="min-h-11 rounded-xl border border-borde-fuerte px-4 text-sm font-semibold" onClick={alCancelar}>Cancelar lugar</button>
      </div>
    </fieldset>
  )
}
