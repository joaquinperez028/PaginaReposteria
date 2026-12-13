import { useEffect, useMemo, useState } from 'react'
import { useDatos } from '../data/almacen'
import { nombresIngrediente } from '../data/catalogos'
import { BarraInferior } from '../components/BarraInferior'
import { Miniatura } from '../components/comunes'
import { IconoBuscar, IconoCamara } from '../components/Iconos'
import { diasDesde, precioParaCosteo } from '../lib/receta'
import { precioVisible } from '../lib/precioVisible'
import { coincideProducto } from '../lib/catalogo'

export function ListaIngredientes() {
  const { catalogo, catalogos, config } = useDatos()
  const [q, setQ] = useState('')
  const [marcaId, setMarcaId] = useState('')
  const [verArchivados, setVerArchivados] = useState(false)
  const bajaConfirmada = new URLSearchParams(window.location.hash.split('?')[1]).has('baja')
  useEffect(() => {
    if (bajaConfirmada) document.querySelector<HTMLElement>('h1')?.focus()
  }, [bajaConfirmada])
  const filtroMarca = catalogos.marcas.some(({ id }) => id === marcaId) ? marcaId : ''
  const filas = useMemo(() => {
    const fotos = new Map(catalogo.map(({ id, foto }) => [id, foto]))
    return catalogos.fichas
      .filter(item => verArchivados || !item.archivado)
      .filter((item) => !filtroMarca || (item.tipo === 'ingrediente' && item.marcaId === filtroMarca))
      .map((item) => ({
        ...item,
        foto: fotos.get(item.id),
        ...nombresIngrediente(item, catalogos.opcionesPorId),
      }))
      .filter((i) => coincideProducto(i, q))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  }, [catalogo, catalogos, filtroMarca, q, verArchivados])

  return (
    <div className="flex min-h-dvh flex-col pb-28">
      <header className="flex flex-col gap-3.5 px-5 pb-3 pt-6">
        <h1 tabIndex={-1} className="m-0 font-display text-4xl font-semibold leading-[1.05] tracking-tight">Ingredientes</h1>
        {bajaConfirmada && <p role="status" className="m-0 text-sm text-pistacho-osc">Baja confirmada. Los elementos archivados siguen en su historial.</p>}
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={verArchivados} onChange={e => setVerArchivados(e.target.checked)} /> Mostrar archivados</label>
        <a href="#/ingredientes/opciones" className="min-h-11 w-fit py-2 text-sm font-semibold text-frutilla underline">Gestionar marcas y categorías</a>
        <a className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-frutilla px-3 py-2 text-center font-semibold text-tarjeta no-underline"
          href="#/ingredientes/foto-lote"><IconoCamara tam={19} /> Cargar varios con una foto</a>
        <label className="flex h-12 items-center gap-2.5 rounded-[14px] border border-borde bg-tarjeta px-3.5 text-tinta-suave">
          <IconoBuscar tam={18} />
          <span className="solo-lector">Buscar en el catálogo</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Nombre, marca o código"
            className="min-w-0 flex-1 bg-transparent text-base text-cacao outline-none placeholder:text-tinta-suave"
          />
        </label>
        <label className="grid gap-1 text-sm">
          Filtrar por marca
          <select value={filtroMarca} onChange={(e) => setMarcaId(e.target.value)}
            className="min-h-11 w-full min-w-0 rounded-xl border border-borde-fuerte bg-tarjeta px-3 py-2 text-base text-cacao focus-visible:outline-2 focus-visible:outline-frutilla">
            <option value="">Todas las marcas</option>
            {catalogos.marcas.map(({ id, nombre }) => <option key={id} value={id}>{nombre}</option>)}
          </select>
        </label>
        <a className="flex min-h-11 items-center justify-center rounded-xl border border-borde-fuerte bg-tarjeta font-semibold no-underline" href="#/escanear?manual=1">Cargar producto sin código</a>
      </header>
      <ul className="m-0 flex list-none flex-col gap-2 px-4 pt-1">
        {filas.map((item) => {
          const p = precioParaCosteo(item)
          const precio = p && precioVisible(item, p)
          const viejo = p ? diasDesde(p.fecha) > config.diasPrecioViejo : false
          const descripcion = [item.marca, item.variante?.trim()].filter(Boolean).join(' · ')
          return (
            <li key={item.id}>
              <a href={`#/ingrediente/${item.id}`} className="flex items-center gap-3 rounded-2xl border border-borde bg-tarjeta p-2.5 text-cacao no-underline">
                <Miniatura nombre={item.nombre} tono={item.tono} foto={item.foto} className="size-12 shrink-0 rounded-xl text-xl" />
                <span className="flex min-w-0 flex-1 flex-col break-words">
                  <span className="font-medium">{item.nombre}{item.archivado && ' · Archivado'}</span>
                  {descripcion && <span className="text-sm text-tinta-media">{descripcion}</span>}
                  <span className="text-[13px] text-tinta-suave">{item.tipo === 'insumo' ? 'Insumo' : item.categoria}</span>
                </span>
                <span className={`numeros text-right text-[15px] ${viejo ? 'text-aviso' : ''}`}>
                  {precio ? (
                    <>
                      <span className="block font-sans text-xs text-tinta-media">{precio.tipo}</span>
                      <span className="block font-medium">{precio.monto}</span>
                      {precio.referencia && <span className="block text-xs text-tinta-media">{precio.referencia}</span>}
                    </>
                  ) : (
                    'Sin precio'
                  )}
                </span>
              </a>
            </li>
          )
        })}
      </ul>
      {!filas.length && <p className="px-5 text-sm text-tinta-media" role="status">No hay resultados.</p>}
      <BarraInferior activa="ingredientes" />
    </div>
  )
}
