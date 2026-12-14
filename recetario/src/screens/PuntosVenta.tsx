import { useEffect, useState } from 'react'
import { BarraInferior } from '../components/BarraInferior'
import { botonPunto, FormPuntoVenta } from '../components/FormPuntoVenta'
import { useDatos } from '../data/almacen'
import { enlaceMaps } from '../data/catalogos'
import type { PuntoVenta } from '../lib/tipos'
import { BajaRegistro } from '../components/BajaRegistro'

export function PuntosVenta() {
  const { puntos } = useDatos()
  const [editor, setEditor] = useState<PuntoVenta | 'nuevo' | null>(null)
  const [aviso, setAviso] = useState('')
  const [verArchivados, setVerArchivados] = useState(false)
  const [bajas, setBajas] = useState(0)
  useEffect(() => {
    if (bajas) document.querySelector<HTMLElement>('h1')?.focus()
  }, [bajas])
  function guardado(punto: PuntoVenta) {
    setEditor(null)
    setAviso(`Se guardó ${punto.nombre}.`)
  }

  return (
    <main className="flex min-h-dvh flex-col gap-4 px-5 pb-28 pt-6">
      <h1 tabIndex={-1} className="m-0 font-display text-4xl font-semibold">Puntos de venta</h1>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={verArchivados} onChange={e => setVerArchivados(e.target.checked)} /> Mostrar archivados</label>
      <p className="m-0 text-tinta-media">Consultá y editá los lugares que usás en tus compras.</p>
      {editor === 'nuevo' ? (
        <FormPuntoVenta alGuardar={guardado} alCancelar={() => setEditor(null)} />
      ) : (
        <button type="button" className={`${botonPunto} self-start`} disabled={Boolean(editor)} onClick={() => {
          setAviso('')
          setEditor('nuevo')
        }}>Agregar lugar</button>
      )}
      {aviso && <p className="m-0 text-sm text-pistacho-osc" role="status">{aviso}</p>}
      {puntos.length === 0 && <p className="m-0 text-tinta-media">Aún no hay lugares guardados.</p>}
      <ul className="m-0 grid list-none gap-2 p-0">
        {puntos.filter(p => verArchivados || !p.archivado).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-UY')
          || (a.localidad ?? '').localeCompare(b.localidad ?? '', 'es-UY')).map((punto) => (
          <li key={punto.id} className="min-w-0">
            {typeof editor === 'object' && editor?.id === punto.id ? (
              <FormPuntoVenta inicial={editor} alGuardar={guardado} alCancelar={() => setEditor(null)} />
            ) : (
              <article className="flex items-start gap-3 rounded-2xl border border-borde bg-tarjeta p-4">
                <div className="grid min-w-0 flex-1 gap-1 break-words">
                  <h2 className="m-0 text-lg font-semibold">{punto.nombre}</h2>
                  <BajaRegistro id={`punto:${punto.id}`} nombre={punto.nombre} archivado={punto.archivado} alCompletar={(enfocar) => {
                    setAviso(`Se confirmó la baja de ${punto.nombre}.`)
                    if (enfocar) setBajas(n => n + 1)
                  }} />
                  {punto.localidad && <p className="m-0 text-sm text-tinta-media">{punto.localidad}</p>}
                  {punto.notas && <p className="m-0 whitespace-pre-wrap text-sm text-tinta-media">{punto.notas}</p>}
                  {punto.mapsUrl && enlaceMaps(punto.mapsUrl) && (
                    <a href={punto.mapsUrl} target="_blank" rel="noreferrer" className="min-h-11 w-fit py-2 text-sm font-semibold text-frutilla underline">
                      Ver en Google Maps <span className="solo-lector">({punto.nombre}{punto.localidad && ` · ${punto.localidad}`})</span>
                    </a>
                  )}
                </div>
                <button type="button" disabled={Boolean(editor)} className="min-h-11 shrink-0 rounded-xl border border-borde-fuerte px-3 text-sm font-semibold disabled:opacity-50" onClick={() => {
                  setAviso('')
                  setEditor(punto)
                }}>
                  Editar <span className="solo-lector">{punto.nombre}{punto.localidad && ` · ${punto.localidad}`}</span>
                </button>
              </article>
            )}
          </li>
        ))}
      </ul>
      <BarraInferior activa="puntos" />
    </main>
  )
}
