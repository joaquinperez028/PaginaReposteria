import { useEffect, useState } from 'react'
import { useDatos } from '../data/almacen'
import { cuenta, ErrorCuenta, supabase, type Perfil } from '../data/cuentas'
import { replicar } from '../data/replicacion'
import { useEnLinea } from './comunes'

export function EstadoSync({ perfil, alRevocar }: { perfil: Perfil | null; alRevocar: () => void }) {
  const { base, conflictos } = useDatos()
  const enLinea = useEnLinea()
  const [activo, setActivo] = useState(true)
  const [errorReplica, setErrorReplica] = useState(false)
  const [errorCuenta, setErrorCuenta] = useState<number | null>(null)
  const usuario = perfil?.id

  useEffect(() => {
    if (!supabase || !usuario) return
    const cliente = supabase
    const cuentaId = usuario
    let vigente = true
    let limpiar: (() => void) | undefined
    // Strict Mode desmonta y vuelve a montar el efecto antes de iniciar la suscripción.
    queueMicrotask(() => {
      if (vigente) limpiar = iniciar()
    })
    function iniciar() {
      let confirmando = false
      let verificando = false
      const replica = replicar(base, cliente, cuentaId)
      const errores = replica.error$.subscribe(() => { if (vigente) setErrorReplica(true) })
      const actividad = replica.active$.subscribe((sincronizando) => {
        if (!vigente) return
        if (sincronizando) setActivo(true)
        else if (!confirmando) {
          confirmando = true
          void replica.awaitInSync().then(() => {
            if (!vigente) return
            setActivo(false)
            setErrorReplica(false)
          }).finally(() => { confirmando = false })
        }
      })
      function retomar() {
        if (document.visibilityState === 'hidden' || !navigator.onLine || verificando) return
        replica.reSync()
        verificando = true
        void cuenta<Perfil>('perfil').then((perfil) => {
          if (!vigente) return
          if (perfil.id !== cuentaId) alRevocar()
          else setErrorCuenta(null)
        }).catch((error) => {
          if (!vigente) return
          const status = error instanceof ErrorCuenta ? error.status : 0
          if (status === 403) alRevocar()
          else setErrorCuenta(status)
        }).finally(() => { verificando = false })
      }
      retomar()
      window.addEventListener('online', retomar)
      window.addEventListener('pageshow', retomar)
      document.addEventListener('visibilitychange', retomar)
      const reloj = window.setInterval(retomar, 30_000)
      return () => {
        window.removeEventListener('online', retomar)
        window.removeEventListener('pageshow', retomar)
        document.removeEventListener('visibilitychange', retomar)
        window.clearInterval(reloj)
        errores.unsubscribe()
        actividad.unsubscribe()
        void replica.cancel()
      }
    }
    return () => {
      vigente = false
      limpiar?.()
    }
  }, [base, usuario, alRevocar])

  let estado = 'Al día'
  if (!usuario) estado = 'Guardado en este dispositivo'
  else if (!enLinea) estado = 'Sin conexión · los cambios quedan en este dispositivo'
  else if (errorCuenta === 401) estado = 'Volvé a ingresar para sincronizar · los cambios siguen guardados'
  else if (errorCuenta !== null || errorReplica) estado = 'Sincronización pausada · los cambios siguen guardados y se reintentarán'
  else if (activo) estado = 'Sincronizando…'
  return (
    <div className="border-b border-borde bg-tarjeta px-4 py-2 text-xs print:hidden">
      {conflictos.length > 0 && <p className="m-0 pb-2" role="status"><a href="#/conflictos" className="font-semibold text-frutilla underline">
        {conflictos.some(c => c.estado === 'pendiente') ? `Borradores en conflicto: ${conflictos.filter(c => c.estado === 'pendiente').length}. Revisar cambios conservados` : 'Consultar versiones conservadas'}
      </a></p>}
      <div className="flex items-center justify-between gap-3">
      <span role="status" className={errorReplica || errorCuenta !== null || !enLinea ? 'text-aviso' : 'text-tinta-media'}>{estado}</span>
      <a href="#/ajustes" className="flex min-h-8 shrink-0 items-center font-semibold text-frutilla">Espacio</a>
      </div>
    </div>
  )
}

