import { useEffect, useRef, useState } from 'react'
import { BarraInferior } from '../components/BarraInferior'
import { campoFicha } from '../components/FormProducto'
import { useDatos } from '../data/almacen'
import { Error_Edicion_Opcion, type OpcionIngrediente, type TipoOpcion } from '../data/catalogos'
import { BajaRegistro } from '../components/BajaRegistro'

function FilaOpcion({ tipo, opcion, alBaja }: { tipo: TipoOpcion; opcion: OpcionIngrediente; alBaja: (enfocar: boolean) => void }) {
  const { editarOpcion } = useDatos()
  const [editando, setEditando] = useState(false)
  const [nombre, setNombre] = useState(opcion.nombre)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const enCurso = useRef(false)
  const botonEditar = useRef<HTMLButtonElement>(null)

  async function guardar() {
    if (enCurso.current) return
    enCurso.current = true
    setGuardando(true)
    setError('')
    setAviso('')
    try {
      const guardada = await editarOpcion(tipo, opcion.id, nombre)
      setNombre(guardada.nombre)
      setAviso(`Se guardó ${guardada.nombre}.`)
    } catch (causa) {
      setError(causa instanceof Error_Edicion_Opcion
        ? causa.message : 'No se pudo guardar en el dispositivo. Volvé a intentar.')
    } finally {
      enCurso.current = false
      setGuardando(false)
    }
  }

  return <li className="grid min-w-0 gap-3 rounded-2xl border border-borde bg-tarjeta p-4">
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1 break-words">
        <h3 className="m-0 text-lg font-semibold">{opcion.nombre}</h3>
        {!opcion.activa && <p className="m-0 text-sm text-tinta-media">Inactiva</p>}
      </div>
      <button ref={botonEditar} type="button" aria-expanded={editando}
        className="min-h-11 shrink-0 rounded-xl border border-borde-fuerte px-3 text-sm font-semibold"
        onClick={() => {
          if (enCurso.current) return
          if (editando) {
            setEditando(false)
          } else {
            setNombre(opcion.nombre)
            setError('')
            setAviso('')
            setEditando(true)
          }
        }}>{editando ? 'Cerrar edición' : 'Editar'}<span className="solo-lector"> {tipo === 'marca' ? 'marca' : 'categoría'} {opcion.nombre}</span></button>
    </div>
    {editando && <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void guardar() }}>
      <label className="grid gap-1 text-sm">Nombre de {tipo === 'marca' ? 'la marca' : 'la categoría'}
        <input autoFocus className={campoFicha} value={nombre} readOnly={guardando}
          onChange={(e) => { setNombre(e.target.value); setAviso('') }} />
      </label>
      {error && <p className="m-0 rounded-xl bg-aviso-fondo px-3 py-2 text-sm text-aviso" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" aria-disabled={guardando}
          className="min-h-11 rounded-xl bg-cacao px-4 py-2 text-sm font-semibold text-fondo aria-disabled:opacity-50">
          {guardando ? 'Guardando…' : 'Guardar nombre'}
        </button>
        <button type="button" aria-disabled={guardando}
          className="min-h-11 rounded-xl border border-borde-fuerte px-4 text-sm font-semibold"
          onClick={() => {
            if (enCurso.current) return
            setEditando(false)
            botonEditar.current?.focus()
          }}>Cancelar edición</button>
      </div>
    </form>}
    {aviso && <p className="m-0 text-sm text-pistacho-osc" role="status">{aviso}</p>}
    <BajaRegistro id={`${tipo}:${opcion.id}`} nombre={opcion.nombre} archivado={opcion.archivado} alCompletar={alBaja} />
  </li>
}

export function OpcionesIngredientes() {
  const { catalogos } = useDatos()
  const [bajas, setBajas] = useState(0)
  const [bajaConfirmada, setBajaConfirmada] = useState(false)
  useEffect(() => {
    if (bajas) document.querySelector<HTMLElement>('h1')?.focus()
  }, [bajas])
  return <main className="flex min-h-dvh flex-col gap-4 px-5 pb-28 pt-6">
    <a href="#/ingredientes" className="min-h-11 w-fit py-2 font-semibold text-frutilla">‹ Ingredientes</a>
    <h1 tabIndex={-1} className="m-0 font-display text-4xl font-semibold">Marcas y categorías</h1>
    {bajaConfirmada && <p role="status" className="m-0 text-sm text-pistacho-osc">Baja confirmada.</p>}
    <p className="m-0 text-tinta-media">Consultá y cambiá los nombres que usás en tus ingredientes. El cambio se verá en todos los ingredientes asociados.</p>
    {(['marca', 'categoria'] as const).map((tipo) => {
      const opciones = [...catalogos.opcionesPorTipo[tipo].values()]
        .filter(opcion => !opcion.bajaDefinitiva)
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-UY') || a.id.localeCompare(b.id))
      return <section key={tipo} className="grid gap-3" aria-labelledby={`titulo-${tipo}`}>
        <h2 id={`titulo-${tipo}`} className="m-0 font-display text-2xl font-semibold">{tipo === 'marca' ? 'Marcas' : 'Categorías'}</h2>
        {opciones.length ? <ul className="m-0 grid list-none gap-2 p-0">
          {opciones.map((opcion) => <FilaOpcion key={opcion.id} tipo={tipo} opcion={opcion} alBaja={enfocar => {
            setBajaConfirmada(true)
            if (enfocar) setBajas(n => n + 1)
          }} />)}
        </ul> : <p className="m-0 text-tinta-media">Todavía no hay {tipo === 'marca' ? 'marcas' : 'categorías'}. Podés agregarlas al cargar un ingrediente.</p>}
      </section>
    })}
    <BarraInferior activa="ingredientes" />
  </main>
}
