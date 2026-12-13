import { useRef, useState } from 'react'
import { useDatos } from '../data/almacen'
import { consultarGestion, Error_Gestion } from '../data/gestion'

export function BajaRegistro({ id, nombre, archivado, alCompletar }: {
  id: string; nombre: string; archivado?: boolean; alCompletar?: (enfocar: boolean) => void
}) {
  const { base, darBaja } = useDatos()
  const [confirmacion, setConfirmacion] = useState<'archivar' | 'eliminar'>()
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const enCurso = useRef(false)
  const boton = useRef<HTMLButtonElement>(null)

  async function ejecutar(confirmar: boolean) {
    if (enCurso.current) return
    enCurso.current = true
    setOcupado(true)
    setError('')
    try {
      if (!confirmar) {
        const consulta = await consultarGestion(base, id)
        setConfirmacion(consulta.referencias.length || consulta.comprasPropias ? 'archivar' : 'eliminar')
      } else {
        const focoAnterior = document.activeElement
        const rutaAnterior = window.location.hash
        await darBaja(id)
        setConfirmacion(undefined)
        if (window.location.hash === rutaAnterior) {
          alCompletar?.(document.activeElement === focoAnterior || document.activeElement === document.body)
        }
      }
    } catch (causa) {
      setError(causa instanceof Error_Gestion ? causa.message : 'No se pudo completar la operación. Tus datos siguen guardados.')
    } finally {
      enCurso.current = false
      setOcupado(false)
    }
  }

  if (archivado) return <p className="m-0 text-sm text-tinta-media">Archivado · se conserva para las referencias históricas.</p>
  return <div className="grid gap-2">
    <button ref={boton} type="button" aria-disabled={ocupado} aria-expanded={Boolean(confirmacion)}
      className="min-h-11 w-fit rounded-xl border border-borde-fuerte px-3 text-sm font-semibold text-frutilla"
      onClick={() => void ejecutar(false)}>Dar de baja <span className="solo-lector">{nombre}</span></button>
    {confirmacion && <div className="grid gap-2 rounded-xl bg-aviso-fondo p-3 text-sm text-aviso">
      <p className="m-0">{confirmacion === 'archivar'
        ? `${nombre} tiene referencias o compras guardadas. Se archivará y seguirá disponible en su historial; no aparecerá en nuevas selecciones.`
        : `${nombre} se eliminará definitivamente, sin papelera ni opción de restaurar. Si el servidor encuentra referencias, lo archivará para conservarlas.`}</p>
      <p className="m-0">En el espacio compartido necesitás conexión para confirmar.</p>
      {id.startsWith('catalogo:') && <p className="m-0">Las recetas pendientes de otro dispositivo que lleguen después de una eliminación necesitarán reemplazar o quitar el ingrediente.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-disabled={ocupado} className="min-h-11 rounded-xl bg-cacao px-3 font-semibold text-fondo"
          onClick={() => void ejecutar(true)}>{ocupado ? 'Confirmando…' : confirmacion === 'archivar' ? 'Confirmar archivo' : 'Eliminar definitivamente'}</button>
        <button type="button" aria-disabled={ocupado} className="min-h-11 px-3 underline" onClick={() => {
          if (enCurso.current) return
          setConfirmacion(undefined)
          boton.current?.focus()
        }}>Cancelar baja</button>
      </div>
    </div>}
    {error && <p role="alert" className="m-0 text-sm text-aviso">{error}</p>}
  </div>
}
