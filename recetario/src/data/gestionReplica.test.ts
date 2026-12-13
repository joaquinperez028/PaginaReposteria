import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { abrirBase, version, type Registro } from './base'
import { replicar } from './replicacion'

it('acepta el estado canónico pendiente y sincroniza otro registro sin resucitar una baja', async () => {
  const base = await abrirBase(`replica-gestion-${crypto.randomUUID()}`, false)
  type Fila = Registro & { _deleted: boolean; _modified: string }
  const registro = (id: string, contenido: object) => ({ id, contenido: JSON.stringify(contenido), creado_por: 'prueba', ...version('prueba'), _deleted: false })
  let reloj = 0
  const maestro = new Map<string, Fila>()
  const guardar = (dato: ReturnType<typeof registro>) => {
    const contenido = JSON.parse(dato.contenido)
    if (dato.id.startsWith('receta:')) contenido.lineas = contenido.lineas.map((linea: { itemId: string }) => ({
      ...linea, pendiente: { motivo: 'ingredienteEliminado', nombre: 'Ingrediente eliminado' },
    }))
    maestro.set(dato.id, { ...dato, contenido: JSON.stringify(contenido), _modified: new Date(++reloj * 1000).toISOString() })
  }
  const baja = registro('catalogo:baja', { id: 'baja', nombre: 'Ingrediente eliminado', bajaDefinitiva: true })
  guardar(baja)
  const cliente = createClient('http://prueba.invalid', 'clave-sintetica', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (entrada, opciones) => {
      const url = new URL(String(entrada))
      const metodo = opciones?.method ?? 'GET'
      const responder = (dato: unknown, status = 200) => new Response(JSON.stringify(dato), { status, headers: { 'Content-Type': 'application/json' } })
      if (metodo === 'POST') {
        const dato = JSON.parse(String(opciones?.body)) as ReturnType<typeof registro>
        if (maestro.has(dato.id)) return responder({ code: '23505' }, 409)
        guardar(dato)
        return new Response(null, { status: 201 })
      }
      if (metodo === 'PATCH') {
        const dato = JSON.parse(String(opciones?.body)) as ReturnType<typeof registro>
        const actual = maestro.get(dato.id)
        const coincide = actual && [...url.searchParams].filter(([campo]) => campo !== 'select')
          .every(([campo, valor]) => String(actual[campo as keyof Fila]) === valor.slice(3))
        if (!coincide) return responder([])
        guardar(dato)
        return responder([maestro.get(dato.id)])
      }
      let filas = [...maestro.values()]
      const id = url.searchParams.get('id')
      if (id?.startsWith('eq.')) filas = filas.filter(f => f.id === id.slice(3))
      if (id?.startsWith('in.')) filas = filas.filter(f => id.slice(4, -1).split(',').includes(f.id))
      // El último lote debe agotarse para que RxDB termine el pull.
      const checkpoint = url.searchParams.get('or')?.match(/_modified.*?gt\.([^,]+)/)?.[1]
      if (checkpoint) filas = filas.filter(f => f._modified > checkpoint)
      return responder(filas.sort((a, b) => a._modified.localeCompare(b._modified)))
    } },
  })
  let cancelar: (() => Promise<unknown>) | undefined
  try {
    await base.registros.insert({ ...registro('catalogo:baja', { id: 'baja', nombre: 'Edición vieja', precios: [] }), editado: Number.MAX_SAFE_INTEGER - 1 })
    await base.registros.insert(registro('receta:tardia', { id: 'tardia', lineas: [{ id: 'l', itemId: 'baja', cantidad: 4, unidad: 'g' }] }))
    await base.registros.insert(registro('punto:independiente', { id: 'independiente', nombre: 'Independiente' }))
    const replica = replicar(base, cliente, 'prueba', false)
    cancelar = () => replica.cancel()
    await replica.awaitInSync()
    expect(JSON.parse((await base.registros.findOne('catalogo:baja').exec())!.contenido)).toMatchObject({ bajaDefinitiva: true })
    expect(JSON.parse((await base.registros.findOne('receta:tardia').exec())!.contenido).lineas[0].pendiente)
      .toEqual({ motivo: 'ingredienteEliminado', nombre: 'Ingrediente eliminado' })
    expect(maestro.has('punto:independiente')).toBe(true)
    const copias = await base.conflictos.find().exec()
    expect(copias.some(c => c.registroId === 'catalogo:baja' && JSON.parse(JSON.parse(c.local).contenido).nombre === 'Edición vieja')).toBe(true)
  } finally {
    await cancelar?.()
    await base.db.remove()
  }
}, 12000)
