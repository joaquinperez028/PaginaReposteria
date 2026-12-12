import { useState } from 'react'
import { nuevoId, useDatos } from '../data/almacen'
import { prepararFoto } from '../data/fotos'
import type { Receta, Rendimiento } from '../lib/tipos'
import { campoFicha } from './FormProducto'
import { HojaInferior } from './comunes'

export function FormReceta({ inicial, alCerrar }: { inicial?: Receta; alCerrar: () => void }) {
  const { catalogo, equipos, despachar } = useDatos()
  const r = inicial?.rendimiento
  const [tipo, setTipo] = useState<Rendimiento['tipo']>(r?.tipo ?? 'unidades')
  const [pasos, setPasos] = useState(inicial?.pasos ?? [])
  const [foto, setFoto] = useState(inicial?.foto)
  const [fotoEditada, setFotoEditada] = useState(false)
  const [id] = useState(nuevoId)
  const [procesando, setProcesando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const unidad = tipo === 'peso' ? 'g' : 'ml'

  return <HojaInferior titulo={inicial ? 'Editar ficha de receta' : 'Nueva receta'} alCerrar={() => { if (!guardando) alCerrar() }}>
    <form className="grid gap-3" onSubmit={async (e) => {
      e.preventDefault()
      if (procesando || guardando) return
      const datos = new FormData(e.currentTarget)
      const leer = (campo: string) => String(datos.get(campo) ?? '').trim()
      const num = (campo: string) => Number(leer(campo).replace(',', '.'))
      const total = num('total')
      const porcion = num('porcion')
      const nombre = leer('nombre')
      if (!nombre || !(Number.isFinite(total) && total > 0) ||
          (tipo === 'unidades' ? !Number.isInteger(total) : !(Number.isFinite(porcion) && porcion > 0 && porcion <= total))) {
        setError('Revisá el nombre, el rendimiento y el tamaño de la porción.')
        return
      }
      const rendimiento: Rendimiento = tipo === 'peso' ? { tipo, totalGramos: total, porcionGramos: porcion } :
        tipo === 'volumen' ? { tipo, totalMl: total, porcionMl: porcion } : { tipo, cantidad: total }
      const actualizado: Receta = {
        id, tipo: 'receta', estado: 'idea', lineas: [], tono: '#E8B36A',
        ...inicial,
        nombre,
        rendimiento,
        foto,
        pasos: pasos.filter(p => p.texto.trim()),
        categoria: leer('clasificacion'),
        numeroFicha: leer('numeroFicha') || undefined,
        preparacionMin: leer('preparacion') ? num('preparacion') : undefined,
        coccionMin: leer('coccion') ? num('coccion') : undefined,
        notas: leer('notas') || undefined,
        emplatado: leer('emplatado') || undefined,
        utensilios: leer('utensilios') || undefined,
        nutricion: leer('nutricion') || undefined,
      }
      const cantidades = Object.fromEntries(actualizado.lineas.flatMap((linea) => {
        const cantidad = num(`cantidad-${linea.id}`)
        return cantidad > 0 && cantidad !== linea.cantidad ? [[linea.id, cantidad]] : []
      }))
      setGuardando(true)
      try {
        if (await despachar({ tipo: 'guardarReceta', receta: actualizado, cantidades, foto: fotoEditada ? foto ?? null : undefined })) {
          alCerrar()
          if (!inicial) window.location.hash = `#/receta/${actualizado.id}`
        }
      } finally {
        setGuardando(false)
      }
    }}>
      <label className="grid gap-1 text-sm">Nombre<input className={campoFicha} name="nombre" required defaultValue={inicial?.nombre} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-sm">Clasificación<input className={campoFicha} name="clasificacion" defaultValue={inicial?.categoria} /></label>
        <label className="grid gap-1 text-sm">N.º de ficha<input className={campoFicha} name="numeroFicha" defaultValue={inicial?.numeroFicha} /></label>
      </div>
      {!!inicial?.lineas.length && <details>
        <summary className="cursor-pointer py-2 font-semibold">Cantidades de ingredientes e insumos</summary>
        <div className="grid gap-2">
          {inicial.lineas.map(linea => <label key={linea.id} className="grid grid-cols-[1fr_6rem] items-center gap-3 text-sm">
            <span>{catalogo.find(item => item.id === linea.itemId)?.nombre ?? linea.itemId} ({linea.unidad})</span>
            <input className={campoFicha} name={`cantidad-${linea.id}`} type="number" step="any" min="0.001" max="1000000" defaultValue={linea.cantidad} required />
          </label>)}
        </div>
      </details>}
      <label className="grid gap-1 text-sm">Tipo de rendimiento
        <select className={campoFicha} value={tipo} onChange={(e) => setTipo(e.target.value as Rendimiento['tipo'])}>
          <option value="unidades">Por unidades</option>
          <option value="peso">Por peso</option>
          <option value="volumen">Por volumen</option>
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2" key={tipo}>
        <label className="grid gap-1 text-sm">{tipo === 'unidades' ? 'Porciones (unidades)' : `Rendimiento total (${unidad})`}
          <input className={campoFicha} name="total" inputMode="decimal" required defaultValue={r?.tipo === tipo
            ? r.tipo === 'peso' ? r.totalGramos : r.tipo === 'volumen' ? r.totalMl : r.cantidad
            : undefined} />
        </label>
        {tipo !== 'unidades' && <label className="grid gap-1 text-sm">Tamaño de porción ({unidad})
          <input className={campoFicha} name="porcion" inputMode="decimal" required defaultValue={r?.tipo === tipo
            ? r.tipo === 'peso' ? r.porcionGramos : r.porcionMl : undefined} />
        </label>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-sm">Preparación (min)<input className={campoFicha} type="number" min="0" name="preparacion" defaultValue={inicial?.preparacionMin} /></label>
        <label className="grid gap-1 text-sm">Cocción (min)<input className={campoFicha} type="number" min="0" name="coccion" defaultValue={inicial?.coccionMin} /></label>
      </div>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="mb-2 font-semibold">Método de preparación</legend>
        {pasos.map((paso, i) => {
          const cambiar = (cambio: Partial<typeof paso>) => setPasos(actuales => actuales.map(p => p.id === paso.id ? { ...p, ...cambio } : p))
          return <div key={paso.id} className="grid gap-2 rounded-xl border border-borde p-3">
            <label className="grid gap-1 text-sm">Paso {i + 1}
              <textarea className={campoFicha} value={paso.texto} rows={2} onChange={(e) => cambiar({ texto: e.target.value })} />
            </label>
            <div className="grid grid-cols-[5rem_1fr] gap-2">
              <label className="grid gap-1 text-sm">Minutos<input className={campoFicha} type="number" min="0" value={paso.minutos} onChange={(e) => cambiar({ minutos: Number(e.target.value) })} /></label>
              <label className="grid gap-1 text-sm">Equipo
                <select className={campoFicha} value={paso.equipoId ?? ''} onChange={(e) => cambiar({ equipoId: e.target.value || undefined })}>
                  <option value="">Sin equipo</option>
                  {equipos.map(eq => <option key={eq.id} value={eq.id}>{eq.nombre}</option>)}
                </select>
              </label>
            </div>
            <button type="button" aria-label={`Quitar paso ${i + 1}`} className="w-fit text-sm text-frutilla underline" onClick={() => setPasos(actuales => actuales.filter(p => p.id !== paso.id))}>Quitar paso</button>
          </div>
        })}
        <button type="button" onClick={() => setPasos(actuales => [...actuales, { id: nuevoId(), texto: '', minutos: 0 }])}
          className="min-h-11 rounded-xl border border-borde-fuerte font-semibold">Agregar paso</button>
      </fieldset>
      {([
        ['notas', 'Observaciones', inicial?.notas], ['emplatado', 'Presentación o emplatado', inicial?.emplatado],
        ['utensilios', 'Equipo y utensilios', inicial?.utensilios], ['nutricion', 'Información nutricional declarada o manual', inicial?.nutricion],
      ] as const).map(([campo, titulo, valor]) =>
        <label key={campo} className="grid gap-1 text-sm">{titulo}<textarea className={campoFicha} name={campo} rows={2} defaultValue={valor} /></label>
      )}
      <label className="grid gap-1 text-sm">Foto de la receta
        <input type="file" accept="image/*" disabled={procesando || guardando} onChange={async (e) => {
          const archivo = e.target.files?.[0]
          if (!archivo) return
          setProcesando(true)
          try { setFoto(await prepararFoto(archivo)); setFotoEditada(true); setError('') }
          catch { setError('No se pudo leer la foto.') }
          finally { setProcesando(false) }
        }} />
      </label>
      {(foto || (inicial?.fotoId && !fotoEditada)) && <div className="flex items-center gap-2">
        {foto && <img src={foto} alt="Foto de la receta" className="size-16 rounded-lg object-cover" />}
        <button type="button" disabled={guardando} className="text-sm text-frutilla underline" onClick={() => { setFoto(undefined); setFotoEditada(true) }}>Quitar foto</button>
      </div>}
      {error && <p role="alert" className="m-0 text-sm text-aviso">{error}</p>}
      <button type="submit" disabled={procesando || guardando} className="min-h-12 rounded-xl bg-frutilla font-semibold text-tarjeta disabled:opacity-45">
        {procesando ? 'Preparando foto…' : guardando ? 'Guardando…' : 'Guardar receta'}
      </button>
    </form>
  </HojaInferior>
}

