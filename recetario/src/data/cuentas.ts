import { createClient } from '@supabase/supabase-js'
import { correoInterno, normalizarUsuario, usuarioValido } from '../../supabase/functions/_shared/usuario'

const url = import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, '')
const clavePublica = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
const authKey = `recetario-auth-${url}`
const perfilKey = `recetario-perfil-${url}`
export const supabase = url && clavePublica ? createClient(url, clavePublica, {
  auth: { storageKey: authKey },
  global: {
    headers: { 'X-Client-Info': 'recetario-gestion/1' },
    fetch: (entrada, opciones) => {
      const tiempo = AbortSignal.timeout(12_000)
      const original = opciones?.signal
      return fetch(entrada, { ...opciones, signal: original ? AbortSignal.any([original, tiempo]) : tiempo })
    },
  },
}) : null

export interface Perfil {
  id: string
  usuario: string
  lugar: 1 | 2
}

export class ErrorCuenta extends Error {
  constructor(mensaje: string, public status: number) {
    super(mensaje)
  }
}

export function perfilLocal(): Perfil | null {
  if (!supabase) return null
  try {
    return JSON.parse(localStorage.getItem(perfilKey) ?? 'null') as Perfil | null
  } catch {
    return null
  }
}

export function guardarPerfil(perfil: Perfil) {
  localStorage.setItem(perfilKey, JSON.stringify(perfil))
}

export async function cerrarSesion() {
  localStorage.removeItem(perfilKey)
  try {
    if (navigator.onLine) await supabase?.auth.signOut({ scope: 'local' })
  } finally {
    localStorage.removeItem(authKey)
  }
}

export async function cuenta<T>(accion: string, datos: object = {}, conSesion = true): Promise<T> {
  if (!supabase || !clavePublica || !navigator.onLine) throw new ErrorCuenta('Esta acción requiere conexión.', 0)
  let accessToken: string | undefined
  if (conSesion) {
    const { data, error } = await supabase.auth.getSession()
    if (error) throw new ErrorCuenta('No se pudo comprobar la sesión.', error.status ?? 0)
    accessToken = data.session?.access_token
    if (!accessToken) throw new ErrorCuenta('Volvé a ingresar para sincronizar.', 401)
  }
  try {
    const res = await fetch(`${url}/functions/v1/cuentas`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', apikey: clavePublica,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({ ...datos, accion }),
      signal: AbortSignal.timeout(12_000),
    })
    const respuesta = await res.json()
    if (!res.ok) throw new ErrorCuenta(respuesta.error ?? 'No se pudo completar la operación.', res.status)
    return respuesta as T
  } catch (error) {
    if (error instanceof ErrorCuenta) throw error
    throw new ErrorCuenta('Supabase no está disponible. Probá de nuevo en unos minutos.', 0)
  }
}

export async function ingresar(nombre: string, password: string) {
  const usuario = normalizarUsuario(nombre)
  if (!supabase || !navigator.onLine) throw new ErrorCuenta('Conectate a internet para ingresar.', 0)
  if (!usuarioValido(usuario)) throw new ErrorCuenta('Usá de 3 a 24 letras sin tilde, números o guiones bajos.', 400)
  const { error } = await supabase.auth.signInWithPassword({ email: correoInterno(usuario), password })
  if (error) {
    if (error.code === 'invalid_credentials') throw new ErrorCuenta('Usuario o contraseña incorrectos.', 401)
    throw new ErrorCuenta('El acceso no está disponible. Volvé a intentar en unos minutos.', error.status ?? 0)
  }
  const perfil = await cuenta<Perfil>('perfil')
  guardarPerfil(perfil)
  return perfil
}
