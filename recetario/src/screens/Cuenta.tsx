import { useEffect, useState, type FormEvent } from 'react'
import { cuenta, ingresar, type Perfil } from '../data/cuentas'
import { AvisoInstalar } from '../components/AvisoInstalar'

const campo = 'min-h-12 w-full rounded-xl border border-borde-fuerte bg-tarjeta px-3 py-2'
const boton = 'min-h-11 rounded-xl border border-borde-fuerte bg-tarjeta px-3 py-2 text-left font-semibold disabled:opacity-50'
type Modo = 'ingresar' | 'aceptar' | 'cambiar'
const titulos: Record<Modo, string> = {
  ingresar: 'Ingresar', aceptar: 'Aceptar invitación', cambiar: 'Restablecer contraseña',
}
const mensaje = (error: unknown) => error instanceof Error ? error.message : 'Volvé a intentar.'

export function Acceso({ alIngresar }: { alIngresar: (perfil: Perfil) => void }) {
  const [modo, setModo] = useState<Modo>('ingresar')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    setOcupado(true)
    setError('')
    const form = new FormData(evento.currentTarget)
    const usuario = String(form.get('usuario'))
    const clave = String(form.get('clave'))
    try {
      if (modo !== 'ingresar') {
        await cuenta(modo, { usuario, clave, codigo: form.get('codigo') }, false)
        setModo('ingresar')
      }
      alIngresar(await ingresar(usuario, clave))
    } catch (error) {
      setError(mensaje(error))
    } finally {
      setOcupado(false)
    }
  }
  return (
    <main className="flex flex-col gap-5 px-5 py-8">
      <AvisoInstalar />
      <h1 className="m-0 font-display text-4xl font-semibold">Recetario</h1>
      <form onSubmit={enviar} className="rounded-[18px] border border-borde bg-tarjeta p-4">
        <h2 className="mb-4 font-display text-2xl font-semibold">{titulos[modo]}</h2>
        <fieldset disabled={ocupado} className="grid gap-3">
          <label className="grid gap-1">Usuario
            <input className={campo} name="usuario" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={24} />
          </label>
          <label className="grid gap-1">Contraseña
            <input className={campo} name="clave" type="password" autoComplete={modo === 'ingresar' ? 'current-password' : 'new-password'} minLength={8} maxLength={72} required />
          </label>
          {modo !== 'ingresar' && (
            <label className="grid gap-1">Código
              <input className={campo} name="codigo" autoCapitalize="none" spellCheck={false} required />
            </label>
          )}
          {error && <p className="m-0 text-sm text-aviso" role="alert">{error}</p>}
          <button className="min-h-12 rounded-xl bg-frutilla font-semibold text-tarjeta" type="submit">
            {ocupado ? 'Un momento…' : titulos[modo]}
          </button>
        </fieldset>
      </form>
      <div className="grid gap-1">
        {(Object.keys(titulos) as Modo[]).filter((opcion) => modo !== opcion).map((opcion) => (
          <button className="min-h-11 text-left font-semibold text-frutilla" key={opcion} disabled={ocupado}
            onClick={() => { setModo(opcion); setError('') }}>{titulos[opcion]}</button>
        ))}
      </div>
    </main>
  )
}

export function Espacio({ perfil, cerrar }: { perfil: Perfil | null; cerrar: () => void }) {
  const [miembros, setMiembros] = useState<Perfil[]>()
  const [error, setError] = useState('')
  const [codigo, setCodigo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [baja, setBaja] = useState<Perfil>()
  const admin = perfil?.lugar === 1
  useEffect(() => {
    if (!admin) return
    let vigente = true
    void cuenta<Perfil[]>('miembros').then((lista) => { if (vigente) setMiembros(lista) })
      .catch((error) => { if (vigente) setError(mensaje(error)) })
    return () => { vigente = false }
  }, [admin])

  async function administrar(accion: 'invitar' | 'restablecer' | 'quitar' | 'miembros', destinatario?: string) {
    setError('')
    setCodigo('')
    setOcupado(true)
    try {
      if (accion === 'miembros') setMiembros(await cuenta<Perfil[]>('miembros'))
      else if (accion === 'quitar') {
        const resultado = await cuenta<{ cuentaEliminada: boolean }>(accion, { destinatario })
        setBaja(undefined)
        setMiembros((lista) => lista?.filter((miembro) => miembro.id !== destinatario))
        if (!resultado.cuentaEliminada) setError('Acceso revocado. Quedó pendiente eliminar la cuenta del servidor.')
      } else {
        const resultado = await cuenta<{ codigo: string }>(accion, { destinatario })
        setCodigo(resultado.codigo)
      }
    } catch (error) {
      setError(mensaje(error))
    } finally {
      setOcupado(false)
    }
  }
  return (
    <main className="flex flex-col gap-4 px-5 py-6">
      <a href="#/" className="font-semibold text-frutilla">‹ Recetas</a>
      <h1 className="m-0 font-display text-4xl font-semibold">Espacio compartido</h1>
      {perfil ? <p className="m-0 text-tinta-media">{perfil.usuario} · {admin ? 'Administrador' : 'Miembro'}</p>
        : <p className="m-0 text-tinta-media">Esta versión usa los datos de ejemplo de este dispositivo. El espacio compartido requiere configurar Supabase.</p>}
      {admin && (
        <section className="grid gap-3 rounded-[18px] border border-borde bg-tarjeta p-4">
          <h2 className="font-display text-xl font-semibold">Miembros{miembros && ` (${miembros.length}/2)`}</h2>
          <button className={boton} disabled={ocupado} onClick={() => void administrar('miembros')}>
            {miembros ? 'Actualizar miembros' : 'Cargar miembros'}
          </button>
          {miembros?.map((miembro) => (
            <div key={miembro.id} className="grid gap-2 border-b border-borde pb-3">
              <span className="font-medium">{miembro.usuario}{miembro.lugar === 1 ? ' · Administrador' : ''}</span>
              <button className={boton} disabled={ocupado} onClick={() => void administrar('restablecer', miembro.id)}>Emitir código de restablecimiento para {miembro.usuario}</button>
              {miembro.lugar === 2 && <button className={boton} disabled={ocupado} onClick={() => setBaja(miembro)}>Quitar a {miembro.usuario}</button>}
            </div>
          ))}
          {miembros?.length === 1 && <button className={boton} disabled={ocupado} onClick={() => void administrar('invitar')}>Emitir código de invitación</button>}
          {baja && (
            <div className="grid gap-2">
              <p className="m-0">¿Revocar el acceso de {baja.usuario} al espacio?</p>
              <button className={boton} disabled={ocupado} onClick={() => void administrar('quitar', baja.id)}>Confirmar baja</button>
              <button className={boton} disabled={ocupado} onClick={() => setBaja(undefined)}>Cancelar</button>
            </div>
          )}
          {codigo && (
            <label className="grid gap-1">Código de un solo uso (30 minutos)
              <input className={campo} readOnly value={codigo} onFocus={(evento) => evento.target.select()} />
            </label>
          )}
          {error && <p className="m-0 text-sm text-aviso" role="alert">{error}</p>}
        </section>
      )}
      {perfil && <button className={boton} onClick={cerrar}>Cerrar sesión en este dispositivo</button>}
    </main>
  )
}
