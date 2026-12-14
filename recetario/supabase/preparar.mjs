// Ejecutar una vez por proyecto, con las variables de servidor indicadas en README.
import { createClient } from '@supabase/supabase-js'
import { registrosEjemplo } from '../src/data/ejemplo.ts'
import { correoInterno, normalizarUsuario, usuarioValido } from './functions/_shared/usuario.ts'

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RECETARIO_ADMIN_USUARIO, RECETARIO_ADMIN_CLAVE } = process.env
const usuario = normalizarUsuario(RECETARIO_ADMIN_USUARIO)
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !usuarioValido(usuario)) {
  throw new Error('Configurá SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY y un RECETARIO_ADMIN_USUARIO válido.')
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
function verificar(resultado) {
  if (resultado.error) throw new Error(resultado.error.message)
  return resultado.data
}

const miembros = () => supabase.from('recetario_miembros')
let perfil = verificar(await miembros().select('id, usuario').eq('lugar', 1).maybeSingle())
if (perfil && perfil.usuario !== usuario) throw new Error('El espacio ya tiene otro administrador.')
if (!perfil) {
  if (!RECETARIO_ADMIN_CLAVE || RECETARIO_ADMIN_CLAVE.length < 8 || Buffer.byteLength(RECETARIO_ADMIN_CLAVE) > 72) {
    throw new Error('Configurá RECETARIO_ADMIN_CLAVE con 8 a 72 bytes.')
  }
  const email = correoInterno(usuario)
  let id
  for (let page = 1; ; page++) {
    const listado = verificar(await supabase.auth.admin.listUsers({ page, perPage: 100 }))
    id = listado.users.find((cuenta) => cuenta.email === email)?.id
    if (id || page >= listado.lastPage) break
  }
  if (!id) {
    const resultado = verificar(await supabase.auth.admin.createUser({
      email, password: RECETARIO_ADMIN_CLAVE, email_confirm: true,
    }))
    id = resultado.user.id
  }
  perfil = verificar(await miembros().insert({ id, usuario, lugar: 1 }).select('id, usuario').single())
}
verificar(await supabase.from('recetario_registros')
  .upsert(registrosEjemplo(perfil.id), { onConflict: 'id', ignoreDuplicates: true }))
console.log(`Espacio preparado. Administrador: ${perfil.usuario}.`)
