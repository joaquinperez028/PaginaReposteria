import { useRef, useState } from 'react'
import { useDatos } from '../data/almacen'
import { calcularReceta, precioBase, presentacionDe, type LineaCalculada } from '../lib/receta'
import { baseDe, precioPorMetodo, redondearVendible } from '../lib/costeo'
import { costo, duracion, numero } from '../lib/formato'
import './fichaReceta.css'

export function FichaReceta({ id }: { id?: string }) {
  const { recetas, catalogo, equipos, config } = useDatos()
  const [conCostos, setConCostos] = useState(false)
  const imagen = useRef<HTMLImageElement>(null)
  const [fotoDisponible, setFotoDisponible] = useState(true)
  const receta = recetas.find(r => r.id === id)
  if (!receta) return <a className="block p-5" href="#/">Volver a recetas</a>

  const calc = calcularReceta(receta, catalogo, equipos)
  const r = receta.rendimiento
  const total = r.tipo === 'peso' ? `${numero(r.totalGramos)} g` :
    r.tipo === 'volumen' ? `${numero(r.totalMl)} ml` : `${numero(r.cantidad)} u`
  const porcion = r.tipo === 'peso' ? `${numero(r.porcionGramos)} g` :
    r.tipo === 'volumen' ? `${numero(r.porcionMl)} ml` : '1 u'
  const sugerido = redondearVendible(precioPorMetodo(calc.costoPorcion, { tipo: 'foodCost', valor: config.foodCostObjetivo }))
  const equipoUsado = [...new Set(calc.energia.map(e => e.equipo.nombre))].join(', ')
  const metadata = [
    ['Clasificación', receta.categoria], ['Porciones', numero(calc.porciones)],
    ['Tamaño de porción', porcion], ['Rendimiento total', total],
    ['Preparación', receta.preparacionMin === undefined ? undefined : duracion(receta.preparacionMin)],
    ['Cocción', receta.coccionMin === undefined ? undefined : duracion(receta.coccionMin)],
  ]
  const totales = [
    ['Ingredientes', costo(calc.subtotalIngredientes)],
    ...(calc.insumos.length ? [['Envases e insumos', costo(calc.subtotalInsumos)]] : []),
    ...(calc.energia.length ? [['Energía', costo(calc.subtotalEnergia)]] : []),
    ['Costo total', costo(calc.total)], ['Costo por porción', costo(calc.costoPorcion)],
    ['Precio sugerido por porción', costo(sugerido)],
    ...(receta.precioVenta ? [['Precio de venta guardado por porción', costo(receta.precioVenta.precio)]] : []),
  ]
  const detalles = [
    ['Observaciones', receta.notas], ['Presentación o emplatado', receta.emplatado],
    ['Equipo y utensilios', [receta.utensilios, equipoUsado].filter(Boolean).join('\n')],
    ['Información nutricional', receta.nutricion],
  ]

  async function imprimir() {
    await document.fonts.ready
    await imagen.current?.decode().catch(() => undefined)
    window.print()
  }

  return <main className="vista-ficha">
    <header className="controles-ficha grid gap-3 px-4 py-4">
      <a href={`#/receta/${receta.id}`} className="w-fit font-semibold text-frutilla no-underline">‹ Volver a la receta</a>
      <h2 className="m-0 font-display text-2xl font-semibold">Vista previa A4</h2>
      <fieldset className="m-0 grid grid-cols-2 gap-2 border-0 p-0">
        <legend className="solo-lector">Costos en la ficha</legend>
        {[false, true].map(mostrar => <label key={String(mostrar)} className="flex min-h-11 items-center gap-2 rounded-xl border border-borde-fuerte bg-tarjeta px-3 text-sm font-semibold">
          <input type="radio" name="costos" checked={mostrar === conCostos} onChange={() => setConCostos(mostrar)} />
          {mostrar ? 'Con costos' : 'Sin costos'}
        </label>)}
      </fieldset>
      <button type="button" className="min-h-12 rounded-xl bg-frutilla font-semibold text-tarjeta" onClick={() => void imprimir()}>
        Imprimir / Guardar PDF
      </button>
    </header>

    <article className="ficha-receta" aria-label="Ficha técnica de receta">
      <header className="ficha-cabecera">
        <p>Ficha técnica{receta.numeroFicha && ` · N.º ${receta.numeroFicha}`}</p>
        <h1>{receta.nombre}</h1>
        <dl>{metadata.map(([nombre, valor]) => valor && <div key={nombre}><dt>{nombre}</dt><dd>{valor}</dd></div>)}</dl>
      </header>

      <section className="ficha-seccion">
        <h2>Ingredientes</h2>
        {calc.ingredientes.length ? <Tabla lineas={calc.ingredientes} conCostos={conCostos} /> : <p>Sin ingredientes cargados.</p>}
        {calc.pendientes.map(linea => <p key={linea.id}>Pendiente: {linea.pendiente?.nombre ?? 'Ingrediente no disponible'} · {numero(linea.cantidad)} {linea.unidad}. Reemplazá o quitá la línea en la receta.</p>)}
      </section>
      {!!calc.insumos.length && <section className="ficha-seccion">
        <h2>Envases e insumos</h2>
        <Tabla lineas={calc.insumos} conCostos={conCostos} />
      </section>}
      {conCostos && <section className="ficha-seccion ficha-totales">
        <h2>Costeo en UYU</h2>
        {calc.sinPrecio.length > 0 && <p>Costeo parcial. Hay productos sin precio cargado.</p>}
        {calc.pendientes.length ? <p>Costeo incompleto: faltan ingredientes. No hay un precio final confiable.</p>
          : <dl>{totales.map(([nombre, valor]) => <div key={nombre}><dt>{nombre}</dt><dd>{valor}</dd></div>)}</dl>}
      </section>}

      <section className="ficha-seccion ficha-metodo">
        <h2>Método de preparación</h2>
        {receta.foto && fotoDisponible && <figure><img ref={imagen} src={receta.foto} alt={receta.nombre} onError={() => setFotoDisponible(false)} /></figure>}
        {receta.pasos.length ? <ol>{receta.pasos.map((paso) => <li key={paso.id}>
          {paso.texto}
          {paso.minutos > 0 && <small> · {duracion(paso.minutos)}</small>}
        </li>)}</ol> : <p>Sin pasos cargados.</p>}
      </section>
      {detalles.map(([titulo, texto]) => texto && <section key={titulo} className="ficha-seccion">
        <h2>{titulo}</h2><p>{texto}</p>
      </section>)}
    </article>
  </main>
}

function Tabla({ lineas, conCostos }: { lineas: LineaCalculada[]; conCostos: boolean }) {
  return <table>
    <thead><tr>
      <th scope="col">Producto</th>
      <th scope="col">Cantidad</th>
      <th scope="col">Unidad</th>
      {conCostos && <><th scope="col">Costo de compra<small>por unidad base</small></th><th scope="col">Costo<br />usado</th></>}
    </tr></thead>
    <tbody>{lineas.map(({ linea, item, precio, costo: usado }) => {
      const base = baseDe(presentacionDe(item, precio).unidad)
      return <tr key={linea.id}>
        <td>{item.nombre}{linea.nota && <small>{linea.nota}</small>}</td>
        <td>{numero(linea.cantidad)}</td>
        <td>{linea.unidad === 'l' ? 'L' : linea.unidad}</td>
        {conCostos && <><td>{precio ? `${costo(precioBase(item, precio))}/${base === 'l' ? 'L' : base}` : '—'}</td><td>{precio ? costo(usado) : '—'}</td></>}
      </tr>
    })}</tbody>
  </table>
}

