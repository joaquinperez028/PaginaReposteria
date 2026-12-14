export function normalizarUsuario(valor: unknown) {
  return typeof valor === 'string' ? valor.trim().toLowerCase() : ''
}

export function usuarioValido(usuario: string) {
  return /^[a-z0-9_]{3,24}$/.test(usuario)
}

export function correoInterno(usuario: string) {
  return `${usuario}@recetario.example.com`
}
