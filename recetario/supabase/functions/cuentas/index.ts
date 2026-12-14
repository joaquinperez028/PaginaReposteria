import { createClient } from 'npm:@supabase/supabase-js@2'
import { correoInterno, normalizarUsuario, usuarioValido } from '../_shared/usuario.ts'

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const cabeceras = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}

const respuesta = (datos: unknown, status = 200) => Response.json(datos, { status, headers: cabeceras })
const fallo = (error: string, status = 400) => respuesta({ error }, status)
const miembros = () => admin.from('recetario_miembros')
const codigos = () => admin.from('recetario_codigos')

async function hash(codigo: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codigo)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cabeceras })
  if (req.method !== 'POST') return fallo('Método no permitido.', 405)
  try {
    const texto = await req.text()
    if (texto.length > 4096) return fallo('Solicitud demasiado larga.', 413)
    let datos
    try {
      datos = JSON.parse(texto)
    } catch {
      return fallo('Solicitud inválida.')
    }
    if (!datos || typeof datos !== 'object') return fallo('Solicitud inválida.')
    const { accion, clave, codigo, destinatario } = datos
    const usuario = normalizarUsuario(datos.usuario)

    if (accion === 'aceptar' || accion === 'cambiar') {
      if (!usuarioValido(usuario) || typeof clave !== 'string' || clave.length < 8
          || new TextEncoder().encode(clave).length > 72) {
        return fallo('Usá un usuario válido y una contraseña de 8 a 72 bytes.')
      }
      if (typeof codigo !== 'string' || !/^[a-f0-9]{32}$/i.test(codigo.trim())) {
        return fallo('Código inválido o vencido.')
      }
      const digest = await hash(codigo.trim().toLowerCase())
      const clase = accion === 'aceptar' ? 'invitar' : 'restablecer'
      const { data: permiso, error } = await codigos().select('destinatario')
        .eq('digest', digest).eq('clase', clase).gt('vence', new Date().toISOString()).maybeSingle()
      if (error) throw error
      if (!permiso) return fallo('Código inválido o vencido.')

      if (accion === 'aceptar') {
        const resultado = await admin.auth.admin.createUser({
          email: correoInterno(usuario), password: clave, email_confirm: true,
        })
        if (resultado.error || !resultado.data.user) return fallo('No se pudo crear la cuenta con ese usuario.', 409)
        const id = resultado.data.user.id
        const alta = await admin.rpc('recetario_aceptar', { digest_codigo: digest, miembro: id, nombre: usuario })
        if (alta.error) {
          const afiliacion = await miembros().select('id').eq('id', id).maybeSingle()
          if (afiliacion.error) throw afiliacion.error
          if (!afiliacion.data) {
            await admin.auth.admin.deleteUser(id)
            return fallo('El código ya se usó, venció o el espacio está completo.', 409)
          }
        }
      } else {
        const { data: miembro, error } = await miembros().select('id').eq('usuario', usuario)
          .eq('id', permiso.destinatario).maybeSingle()
        if (error) throw error
        if (!miembro) return fallo('Código inválido o vencido.')
        const { data: consumido, error: baja } = await codigos().delete()
          .eq('digest', digest).eq('clase', clase).gt('vence', new Date().toISOString()).select('digest').maybeSingle()
        if (baja) throw baja
        if (!consumido) return fallo('Código inválido o vencido.')
        const cambio = await admin.auth.admin.updateUserById(miembro.id, { password: clave })
        if (cambio.error) return fallo('No se pudo cambiar la contraseña. Pedí un código nuevo.', 503)
      }
      return respuesta({ ok: true })
    }

    const token = req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1]
    if (!token) return fallo('Ingresá para continuar.', 401)
    const identidad = await admin.auth.getUser(token)
    if (identidad.error || !identidad.data.user) {
      if ((identidad.error?.status ?? 401) >= 500) throw identidad.error
      return fallo('La sesión venció. Volvé a ingresar.', 401)
    }
    const { data: miembro, error } = await miembros().select('id, usuario, lugar')
      .eq('id', identidad.data.user.id).maybeSingle()
    if (error) throw error
    if (!miembro) return fallo('Tu cuenta no pertenece al espacio.', 403)
    if (accion === 'perfil') return respuesta(miembro)
    if (miembro.lugar !== 1) return fallo('Esta acción requiere el administrador.', 403)

    if (accion === 'miembros') {
      const { data, error } = await miembros().select('id, usuario, lugar').order('lugar')
      if (error) throw error
      return respuesta(data)
    }
    if (accion === 'quitar' || accion === 'restablecer') {
      if (typeof destinatario !== 'string' || !/^[0-9a-f-]{36}$/i.test(destinatario)) return fallo('Elegí un miembro.')
      const { data: destino, error } = await miembros().select('id').eq('id', destinatario).maybeSingle()
      if (error) throw error
      if (!destino) return fallo('Ese miembro no existe.', 404)
      if (accion === 'quitar') {
        if (destino.id === miembro.id) return fallo('El administrador debe conservar su lugar.')
        const baja = await miembros().delete().eq('id', destino.id).eq('lugar', 2)
        if (baja.error) throw baja.error
        // RLS ya revocó el acceso aunque falle la baja de la cuenta de Auth.
        const cuenta = await admin.auth.admin.deleteUser(destino.id)
        return respuesta({ ok: true, cuentaEliminada: !cuenta.error })
      }
    } else if (accion === 'invitar') {
      const { data, error } = await miembros().select('id').eq('lugar', 2).maybeSingle()
      if (error) throw error
      if (data) return fallo('El espacio ya tiene dos miembros.', 409)
    } else {
      return fallo('Acción desconocida.')
    }

    const nuevo = crypto.randomUUID().replaceAll('-', '')
    const { error: guardado } = await codigos().insert({
      digest: await hash(nuevo), clase: accion, destinatario: accion === 'restablecer' ? destinatario : null,
    })
    if (guardado) throw guardado
    return respuesta({ codigo: nuevo })
  } catch {
    return fallo('Supabase no está disponible. Probá de nuevo en unos minutos.', 503)
  }
})
