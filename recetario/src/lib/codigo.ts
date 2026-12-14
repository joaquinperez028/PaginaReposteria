export function codigoNormalizado(entrada: string, formato?: string): string | undefined {
  let codigo = entrada.replace(/[\s-]/g, '')
  if (formato === 'upc_e' && codigo.length === 8) {
    if (!/^[01]\d{7}$/.test(codigo)) return
    const [sistema, a, b, c, d, e, f, control] = codigo
    const fabricante = Number(f) <= 2 ? `${a}${b}${f}00` : f === '3' ? `${a}${b}${c}00` : f === '4' ? `${a}${b}${c}${d}0` : `${a}${b}${c}${d}${e}`
    const producto = Number(f) <= 2 ? `00${c}${d}${e}` : f === '3' ? `000${d}${e}` : f === '4' ? `0000${e}` : `0000${f}`
    codigo = sistema + fabricante + producto + control
  }
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(codigo)) return
  const suma = [...codigo].reverse().reduce((total, digito, i) => total + Number(digito) * (i % 2 ? 3 : 1), 0)
  if (suma % 10 !== 0) return
  return codigo.length === 12 ? '0' + codigo : codigo
}

/** Prefijos de circulación restringida. El significado depende del comercio. */
export function codigoInterno(codigo: string): boolean {
  return /^(?:2\d\d|04\d|02\d)\d{10}$/.test(codigo) || /^(?:0|2)\d{7}$/.test(codigo)
}

export function claveCodigo(codigo?: string): string | undefined {
  if (!codigo) return
  const normal = codigoNormalizado(codigo) ?? codigoNormalizado(codigo, 'upc_e')
  return normal ? normal.padStart(14, '0') : codigo
}

