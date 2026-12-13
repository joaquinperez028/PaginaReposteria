import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { campoFicha } from '../components/FormProducto'
import { SelectorFoto } from '../components/SelectorFoto'
import { nuevoId, useDatos } from '../data/almacen'
import { prepararFotoLote, type FotoLote } from '../data/fotos'
import type { FilaFotoLote, ResultadoFilaFotoLote } from '../data/loteFoto'
import type { Unidad } from '../lib/costeo'

type BorradorFila = {
  id: string
  nombre: string
  marca?: { id: string; nombre: string } | 'nueva'
  marcaNueva: string
  importe: string
  cantidad: string
  unidad: Unidad
  resultado?: ResultadoFilaFotoLote
}

const unidades: Unidad[] = ['g', 'kg', 'ml', 'l', 'u']
const panel = 'm-0 grid min-w-0 gap-3 rounded-2xl border border-borde bg-tarjeta p-4'
const etiqueta = 'grid min-w-0 gap-1 text-sm'
const boton = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-borde-fuerte px-3 py-2 text-center text-sm font-semibold'
const enlace = 'inline-flex min-h-11 items-center font-semibold text-frutilla underline'

function nuevaFila(): BorradorFila {
  return { id: nuevoId(), nombre: '', marcaNueva: '', importe: '', cantidad: '', unidad: 'g' }
}

function numero(texto: string) {
  return texto.trim() ? Number(texto.replace(',', '.')) : NaN
}

export function AltaFotoLote() {
  const { catalogos, puntos, guardarLoteFoto } = useDatos()
  const [filas, setFilas] = useState(() => [nuevaFila(), nuevaFila()])
  const [foto, setFoto] = useState<FotoLote>()
  const [fecha, setFecha] = useState(() => new Date().toLocaleDateString('sv-SE'))
  const [puntoId, setPuntoId] = useState('')
  const [preparando, setPreparando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [confirmado, setConfirmado] = useState(false)
  const [error, setError] = useState('')
  const ocupacion = useRef(false)
  const estadoGuardado = useRef<HTMLParagraphElement>(null)
  const focoAlConfirmar = useRef<HTMLElement>(null)
  const pendientes = filas.filter((fila) => fila.resultado?.estado !== 'guardada')
  const guardadas = filas.length - pendientes.length

  useLayoutEffect(() => {
    if (guardando) return
    const anterior = focoAlConfirmar.current
    focoAlConfirmar.current = null
    if (anterior && document.activeElement === document.body) {
      if (anterior.isConnected) anterior.focus()
      else estadoGuardado.current?.focus()
    }
  }, [guardando])

  function editarFila(id: string, cambios: Partial<BorradorFila>) {
    setFilas((actuales) => actuales.map((fila) => fila.id === id ? { ...fila, ...cambios } : fila))
  }

  function quitarFila(indice: number) {
    const fila = filas[indice]
    const vecina = filas[indice + 1] ?? filas[indice - 1]
    document.getElementById(`nombre-${vecina.id}`)?.focus()
    setFilas((actuales) => actuales.filter(({ id }) => id !== fila.id))
  }

  async function elegirFoto(archivo: File) {
    if (ocupacion.current || confirmado) return
    ocupacion.current = true
    setPreparando(true)
    setError('')
    try {
      setFoto(await prepararFotoLote(archivo))
    } catch {
      setError('No se pudo preparar la foto. Probá con otra imagen.')
    } finally {
      ocupacion.current = false
      setPreparando(false)
    }
  }

  async function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    if (ocupacion.current || !pendientes.length) return
    if (!foto) {
      setError('Tomá una foto o elegí un archivo para continuar.')
      return
    }
    ocupacion.current = true
    const activo = document.activeElement
    focoAlConfirmar.current = activo instanceof HTMLElement && evento.currentTarget.contains(activo) ? activo : null
    setGuardando(true)
    setConfirmado(true)
    setError('')
    try {
      const datos: FilaFotoLote[] = pendientes.map((fila) => {
        const marca = fila.marca === 'nueva'
          ? { nombre: fila.marcaNueva }
          : fila.marca
        return {
          id: fila.id, nombre: fila.nombre, marca,
          importe: numero(fila.importe), cantidad: numero(fila.cantidad), unidad: fila.unidad,
          fecha, puntoId: puntoId || undefined,
        }
      })
      const resultados = new Map((await guardarLoteFoto(foto, datos)).map((resultado) => [resultado.id, resultado]))
      setFilas((actuales) => actuales.map((fila) => {
        const resultado = resultados.get(fila.id)
        return resultado ? { ...fila, resultado } : fila
      }))
    } catch {
      setError('No se pudo comprobar el guardado. Volvé a intentar.')
    } finally {
      ocupacion.current = false
      setGuardando(false)
    }
  }

  return (
    <main className="flex min-h-dvh flex-col gap-4 px-5 pb-10 pt-6">
      <header>
        <h1 className="m-0 font-display text-4xl font-semibold leading-[1.05] tracking-tight">Varios ingredientes, una foto</h1>
        <p className="mb-0 mt-2 text-tinta-media">Usá la misma foto para crear una ficha por ingrediente.</p>
      </header>
      <form className="grid gap-4" onSubmit={(evento) => void guardar(evento)}>
        <section className={panel} aria-labelledby="foto-compartida">
          <h2 id="foto-compartida" className="m-0 text-lg font-semibold">Foto compartida</h2>
          {foto && <img className="max-h-56 w-full rounded-xl bg-fondo object-contain" src={foto.datos} alt="Vista previa de la foto compartida" />}
          {!confirmado && <SelectorFoto alElegir={(archivo) => void elegirFoto(archivo)} deshabilitado={preparando} />}
          {preparando && <p className="m-0 text-sm text-tinta-media" role="status">Preparando foto…</p>}
          {error && <p className="m-0 text-sm text-aviso" role="alert">{error}</p>}
        </section>
        {pendientes.length > 0 && <fieldset className={panel} disabled={guardando} aria-labelledby="compra-lote">
          <h2 id="compra-lote" className="m-0 text-lg font-semibold">{guardadas ? 'Compra de las filas pendientes' : 'Compra en común'}</h2>
          <label className={etiqueta}>Fecha de compra
            <input type="date" className={campoFicha} value={fecha} onChange={(e) => setFecha(e.target.value)} required />
          </label>
          <label className={etiqueta}>Comercio (opcional)
            <select className={campoFicha} value={puntoId} onChange={(e) => setPuntoId(e.target.value)}>
              <option value="">Sin comercio</option>
              {puntos.filter(p => !p.archivado || p.id === puntoId).map((punto) => <option key={punto.id} value={punto.id}>
                {[punto.nombre, punto.localidad, punto.notas].filter(Boolean).join(' · ')}
              </option>)}
            </select>
          </label>
        </fieldset>}
        <section className="grid gap-3" aria-labelledby="ingredientes-lote">
          <h2 id="ingredientes-lote" className="m-0 text-xl font-semibold">Ingredientes</h2>
          {confirmado && <p ref={estadoGuardado} tabIndex={-1} className="m-0 text-sm text-tinta-media" role="status">
            {guardando ? 'Guardando ingredientes…' : `${guardadas} de ${filas.length} fichas guardadas.`}
          </p>}
          {filas.map((fila, indice) => {
            if (fila.resultado?.estado === 'guardada') {
              return <article key={fila.id} className={panel}>
                <span className="text-sm font-semibold text-pistacho-osc">Ficha guardada</span>
                <a className={`${enlace} break-all`} href={`#/ingrediente/${fila.id}`}>{fila.nombre.trim()}</a>
              </article>
            }
            const errorFila = fila.resultado?.estado === 'fallida' ? fila.resultado.mensaje : undefined
            const marcaElegida = fila.marca === 'nueva' ? undefined : fila.marca
            const marcaYaNoDisponible = marcaElegida && !catalogos.marcas.some(({ id }) => id === marcaElegida.id)
            return <fieldset key={fila.id} className={panel} disabled={guardando}
              aria-labelledby={`encabezado-${fila.id}`} aria-describedby={errorFila ? `error-${fila.id}` : undefined}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={`encabezado-${fila.id}`} className="m-0 text-base font-semibold">Ingrediente {indice + 1}</h3>
                {!confirmado && filas.length > 1 && <button type="button" className={`${boton} text-frutilla`}
                  aria-label={`Quitar ingrediente ${indice + 1}`}
                  onClick={() => quitarFila(indice)}>Quitar</button>}
              </div>
              <label className={etiqueta}>Nombre
                <input id={`nombre-${fila.id}`} className={campoFicha} value={fila.nombre} onChange={(e) => editarFila(fila.id, { nombre: e.target.value })} />
              </label>
              <label className={etiqueta}>Marca (opcional)
                <select className={campoFicha} value={fila.marca === 'nueva' ? 'nueva' : marcaElegida?.id ?? ''} onChange={(e) => {
                  const valor = e.target.value
                  editarFila(fila.id, { marca: valor === 'nueva' ? valor : catalogos.marcas.find(({ id }) => id === valor) })
                }}>
                  <option value="">Sin marca</option>
                  {marcaYaNoDisponible && <option value={marcaElegida.id}>{marcaElegida.nombre} (no disponible)</option>}
                  {catalogos.marcas.map((marca) => <option key={marca.id} value={marca.id}>{marca.nombre}</option>)}
                  <option value="nueva">Escribir otra marca</option>
                </select>
              </label>
              {fila.marca === 'nueva' && <label className={etiqueta}>Nombre de la marca
                <input className={campoFicha} value={fila.marcaNueva} onChange={(e) => editarFila(fila.id, { marcaNueva: e.target.value })} />
              </label>}
              <label className={etiqueta}>Importe (UYU)
                <input className={campoFicha} inputMode="decimal" value={fila.importe} onChange={(e) => editarFila(fila.id, { importe: e.target.value })} />
              </label>
              <div className="grid grid-cols-[1fr_6rem] gap-2">
                <label className={etiqueta}>Cantidad
                  <input className={campoFicha} inputMode="decimal" value={fila.cantidad} onChange={(e) => editarFila(fila.id, { cantidad: e.target.value })} />
                </label>
                <label className={etiqueta}>Unidad
                  <select className={campoFicha} value={fila.unidad}
                    onChange={(e) => editarFila(fila.id, { unidad: unidades[e.target.selectedIndex] })}>
                    {unidades.map((unidad) => <option key={unidad}>{unidad}</option>)}
                  </select>
                </label>
              </div>
              {errorFila && <p id={`error-${fila.id}`} className="m-0 rounded-xl bg-aviso-fondo px-3 py-2 text-sm text-aviso" role="alert">{errorFila}</p>}
            </fieldset>
          })}
          {!confirmado && <button type="button" className={`${boton} justify-self-start text-frutilla`} onClick={() => {
            setFilas((actuales) => [...actuales, nuevaFila()])
          }}>Agregar otro ingrediente</button>}
        </section>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!guardando && <a className={boton} href="#/ingredientes">{confirmado ? 'Volver al catálogo' : 'Cancelar'}</a>}
          {pendientes.length > 0 && <button type="submit" aria-disabled={preparando || guardando}
            className="min-h-11 rounded-xl bg-frutilla px-4 py-2 font-semibold text-tarjeta aria-disabled:opacity-45">
            {guardando ? 'Guardando…' : confirmado ? 'Reintentar pendientes' : 'Guardar ingredientes'}
          </button>}
        </div>
      </form>
    </main>
  )
}
