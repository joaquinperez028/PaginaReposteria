import { useCallback, useEffect, useState } from 'react'
import { ProveedorDatos, USUARIO_LOCAL } from './data/almacen'
import { cerrarSesion, perfilLocal, supabase, type Perfil } from './data/cuentas'
import { Acceso, Espacio } from './screens/Cuenta'
import { EstadoSync } from './components/EstadoSync'
import { ListaRecetas } from './screens/ListaRecetas'
import { DetalleReceta } from './screens/DetalleReceta'
import { Escaner } from './screens/Escaner'
import { FichaIngrediente } from './screens/FichaIngrediente'
import { ListaIngredientes } from './screens/ListaIngredientes'
import { PuntosVenta } from './screens/PuntosVenta'
import { FichaReceta } from './screens/FichaReceta'
import { AltaFotoLote } from './screens/AltaFotoLote'
import { OpcionesIngredientes } from './screens/OpcionesIngredientes'
import { ConflictosGestion } from './screens/ConflictosGestion'

/** Rutas con hash (#/receta/torta): funcionan sin servidor y sin conexión. */
function useRuta() {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const cambio = () => {
      setHash(window.location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', cambio)
    return () => window.removeEventListener('hashchange', cambio)
  }, [])
  const [camino, consulta = ''] = hash.replace(/^#/, '').split('?')
  return { partes: camino.split('/').filter(Boolean), params: new URLSearchParams(consulta) }
}

function Pantalla({ perfil, cerrar }: { perfil: Perfil | null; cerrar: () => void }) {
  const { partes, params } = useRuta()
  const [seccion, id, vista] = partes
  switch (seccion) {
    case 'conflictos':
      return <ConflictosGestion />
    case 'receta':
      return vista === 'ficha' ? <FichaReceta key={id} id={id} /> : <DetalleReceta key={id} id={id} />
    case 'escanear':
      return <Escaner key={params.toString()} recetaId={params.get('receta') ?? undefined} demo={params.get('demo') ?? undefined} manual={params.has('manual')} />
    case 'ingrediente':
      return <FichaIngrediente key={id} id={id} />
    case 'ingredientes':
      return id === 'foto-lote' ? <AltaFotoLote /> : id === 'opciones' ? <OpcionesIngredientes /> : <ListaIngredientes />
    case 'puntos':
      return <PuntosVenta />
    case 'ajustes':
      return <Espacio perfil={perfil} cerrar={cerrar} />
    default:
      return <ListaRecetas />
  }
}

export function App() {
  const [perfil, setPerfil] = useState(perfilLocal)
  const [revocado, setRevocado] = useState(false)
  const [cerrando, setCerrando] = useState(false)
  const cerrar = useCallback(() => {
    setCerrando(true)
    setPerfil(null)
    void cerrarSesion().catch(() => {}).finally(() => setCerrando(false))
  }, [])
  const revocar = useCallback(() => {
    setRevocado(true)
    cerrar()
  }, [cerrar])
  const usuario = perfil?.id ?? USUARIO_LOCAL
  return (
    <div className="mx-auto min-h-dvh max-w-[480px] bg-fondo text-cacao">
      {supabase && !perfil ? (
        <>
          {revocado && <p role="alert" className="m-0 bg-aviso-fondo px-5 py-2 text-aviso">Tu cuenta ya no tiene acceso a este espacio.</p>}
          {cerrando ? <p className="p-5" role="status">Cerrando sesión…</p> : <Acceso alIngresar={(nuevo) => {
            setRevocado(false)
            setPerfil(nuevo)
            if (window.location.hash === '#/ajustes') window.location.hash = '#/'
          }} />}
        </>
      ) : (
        <ProveedorDatos key={usuario} usuario={usuario}>
          <EstadoSync perfil={perfil} alRevocar={revocar} />
          <Pantalla perfil={perfil} cerrar={cerrar} />
        </ProveedorDatos>
      )}
    </div>
  )
}
