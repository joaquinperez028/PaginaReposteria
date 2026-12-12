import { useId, useState } from 'react'
import { nuevoId } from '../data/almacen'
import { baseDe, unidadesCompatibles, type Unidad } from '../lib/costeo'
import { prepararFoto } from '../data/fotos'
import { claveCodigo } from '../lib/codigo'
import { textoPresentacion } from '../lib/presentacion'
import type { EtiquetaProducto, ItemCatalogo, PuntoVenta } from '../lib/tipos'
import type { ResultadoProducto } from '../escaner/buscarProducto'
import { CamposCompra, type DatosCompra } from './FormCompra'
import { Miniatura } from './comunes'

export const campoFicha = 'min-h-11 w-full min-w-0 rounded-xl border border-borde-fuerte bg-tarjeta px-3 py-2 text-base text-cacao focus-visible:outline-2 focus-visible:outline-frutilla'

export function Etiqueta({ etiqueta }: { etiqueta?: EtiquetaProducto }) {
  return <div className="flex flex-col gap-2 rounded-xl border border-borde bg-tarjeta p-3 text-sm">
    {etiqueta && <p className="m-0 text-tinta-media">Fuente de etiqueta{' '}
      {etiqueta.enlace ? <a className="text-frutilla underline" href={etiqueta.enlace} target="_blank" rel="noreferrer">{etiqueta.fuente}</a> : etiqueta.fuente}
    </p>}
    <dl className="m-0 flex flex-col gap-2">
      {([['Ingredientes de etiqueta', etiqueta?.ingredientes], ['Alérgenos declarados', etiqueta?.alergenos], ['Nutrición', etiqueta?.nutricion]] as const).map(([nombre, valor]) =>
        <div key={nombre}><dt className="font-semibold">{nombre}</dt><dd className="m-0 whitespace-pre-line text-tinta-media">{valor || 'Dato no disponible'}</dd></div>)}
    </dl>
  </div>
}

export function FormProducto({ inicial, resultado, codigo, codigoInterno, aviso, textoBoton, alGuardar, alCancelar }: {
  inicial?: ItemCatalogo
  resultado?: ResultadoProducto
  codigo?: string
  codigoInterno?: string
  aviso?: string
  textoBoton: string
  alGuardar: (item: ItemCatalogo, punto?: PuntoVenta, foto?: string | null) => void | Promise<void>
  alCancelar: () => void
}) {
  const netoInicial = inicial?.contenidoNeto ?? resultado?.presentacion
  const ayudaNetoId = useId()
  const unidadesFicha: Unidad[] = inicial ? unidadesCompatibles(baseDe(inicial.presentacion.unidad)) : ['g', 'kg', 'ml', 'l', 'u']
  const netoHistorico = netoInicial && !unidadesFicha.includes(netoInicial.unidad) ? netoInicial : undefined
  const [id] = useState(nuevoId)
  const [compra, setCompra] = useState<DatosCompra | null>(null)
  const [registrarCompra, setRegistrarCompra] = useState(false)
  const [foto, setFoto] = useState(inicial?.foto ?? resultado?.imagen)
  const [fotoEditada, setFotoEditada] = useState(false)
  const [creditoFoto, setCreditoFoto] = useState(inicial?.creditoFoto ?? (resultado?.imagen ? resultado.fuenteNombre : undefined))
  const [procesando, setProcesando] = useState(false)
  const [error, setError] = useState('')
  const etiqueta = inicial?.etiqueta ?? resultado?.etiqueta
  const campos = [
    ['nombre', 'Nombre', inicial?.nombre ?? resultado?.nombre],
    ['marca', 'Marca', inicial?.marca ?? resultado?.marca],
    ['variante', 'Variante', inicial?.variante ?? (resultado?.variante !== resultado?.nombre ? resultado?.variante : undefined)],
    ['categoria', 'Categoría', inicial?.categoria ?? resultado?.categoria],
  ] as const

  return (
    <form className="flex flex-col gap-3.5" onSubmit={async (e) => {
      e.preventDefault()
      if (procesando || (registrarCompra && !compra)) return
      const datos = new FormData(e.currentTarget)
      const leer = (clave: string) => String(datos.get(clave) ?? '').trim()
      const nombre = leer('nombre')
      const neto = Number(leer('neto').replace(',', '.'))
      const merma = Number(leer('merma').replace(',', '.'))
      if (!nombre || (leer('neto') && !(Number.isFinite(neto) && neto > 0)) || !(merma >= 0 && merma < 100)) {
        setError('Revisá el nombre, el contenido neto y la merma.')
        return
      }
      const contenidoNeto = neto > 0 ? { cantidad: neto, unidad: leer('unidadNeta') as Unidad } : inicial?.contenidoNeto
      const compraReal = registrarCompra ? compra : null
      const presentacion = inicial?.presentacion ?? compraReal?.presentacion ?? contenidoNeto ??
        { cantidad: 1, unidad: leer('unidadUso') as Unidad }
      if (contenidoNeto && compraReal && baseDe(contenidoNeto.unidad) !== baseDe(presentacion.unidad)) {
        setError('Usá unidades compatibles para el envase y la compra.')
        return
      }
      let fotoLocal = foto
      if (foto?.startsWith('https://')) {
        setProcesando(true)
        try {
          fotoLocal = await prepararFoto(foto)
        } catch {
          setError('No se pudo guardar la foto. Podés quitarla o elegir otra.')
          return
        } finally {
          setProcesando(false)
        }
      }
      setError('')
      setProcesando(true)
      try {
        await alGuardar({
          id: codigo ? `gtin-${claveCodigo(codigo)}` : id, tipo: 'ingrediente', codigo,
          tono: '#EDE2CB', usos: [],
          precios: compraReal?.precio ? [compraReal.precio] : [], puntoPreferidoId: compraReal?.precio?.puntoId,
          presentacionProvisional: !inicial && !compraReal && !contenidoNeto ? true : undefined,
          ...inicial,
          nombre,
          marca: leer('marca') || undefined,
          variante: leer('variante') || undefined,
          codigoInterno: leer('codigoInterno') || undefined,
          categoria: leer('categoria') || 'Sin categoría',
          presentacion,
          contenidoNeto,
          merma: merma / 100,
          foto: fotoLocal,
          creditoFoto: fotoLocal ? creditoFoto : undefined,
          etiqueta,
        }, compraReal?.puntoNuevo, fotoEditada ? fotoLocal ?? null : undefined)
      } finally {
        setProcesando(false)
      }
    }}>
      {aviso && <p className="m-0 rounded-xl bg-aviso-fondo px-3 py-2 text-sm text-aviso" role="status">{aviso}</p>}
      {campos.map(([clave, etiqueta, valor]) => <label key={clave} className="grid gap-1 text-sm">
        {etiqueta}<input className={campoFicha} name={clave} defaultValue={valor} required={clave === 'nombre'} />
      </label>)}
      {!(codigo || inicial?.codigo) && <label className="grid gap-1 text-sm">
        Código interno (opcional)<input className={campoFicha} name="codigoInterno" defaultValue={inicial?.codigoInterno ?? codigoInterno} />
      </label>}
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1 text-sm">Contenido neto del envase (opcional)</legend>
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <input className={campoFicha} aria-label="Cantidad neta" aria-describedby={inicial ? ayudaNetoId : undefined}
            name="neto" inputMode="decimal" defaultValue={netoHistorico ? undefined : netoInicial?.cantidad} placeholder="Dato no disponible" />
          <select className={campoFicha} aria-label="Unidad del contenido neto" aria-describedby={inicial ? ayudaNetoId : undefined}
            name="unidadNeta" defaultValue={(netoHistorico ? undefined : netoInicial?.unidad) ?? inicial?.presentacion.unidad ?? 'g'}>
            {unidadesFicha.map((u) => <option key={u}>{u}</option>)}
          </select>
        </div>
      </fieldset>
      {inicial && <p id={ayudaNetoId} className="m-0 text-sm text-tinta-media">
        {netoHistorico && <>Contenido neto guardado: {textoPresentacion(netoHistorico)}. </>}
        En esta ficha podés usar {unidadesFicha.join(', ')}. Para otra familia de unidades, cargá un producto nuevo.
        {inicial.contenidoNeto && ' Si dejás la cantidad vacía, se conserva el contenido neto actual.'}
      </p>}
      <label className="grid gap-1 text-sm">Merma (%)
        <input className={campoFicha} name="merma" inputMode="decimal" defaultValue={(inicial?.merma ?? 0) * 100} />
      </label>
      {!inicial && <>
        <label className="flex min-h-9 items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={registrarCompra} onChange={(e) => { setCompra(null); setRegistrarCompra(e.target.checked) }} />
          Registrar una compra
        </label>
        {registrarCompra
          ? <>
              {codigoInterno && <p className="m-0 text-sm text-tinta-media">Ingresá el peso y el precio del ticket.</p>}
              <CamposCompra precioObligatorio inicial={{ presentacion: netoInicial }} onCambio={setCompra} />
            </>
          : <label className="grid gap-1 text-sm">Unidad para la receta si falta el contenido neto
              <select name="unidadUso" className={campoFicha}>
                <option value="u">Unidades (u)</option><option value="g">Peso (g)</option><option value="ml">Volumen (ml)</option>
              </select>
            </label>}
      </>}
      <div className="flex items-center gap-3">
        {foto && <Miniatura nombre="Foto del producto" tono="#EDE2CB" foto={foto} className="size-16 shrink-0 rounded-xl" />}
        <div className="grid min-w-0 flex-1 gap-1 text-sm">
          <label>Foto del producto<input type="file" accept="image/*" disabled={procesando} className="block w-full text-sm" onChange={async (e) => {
            const archivo = e.target.files?.[0]
            if (!archivo) return
            setProcesando(true)
            try { setFoto(await prepararFoto(archivo)); setFotoEditada(true); setCreditoFoto(undefined); setError('') }
            catch { setError('No se pudo leer la foto.') }
            finally { setProcesando(false) }
          }} /></label>
          {(foto || (inicial?.fotoId && !fotoEditada)) && <button type="button" disabled={procesando} onClick={() => { setFoto(undefined); setFotoEditada(true); setCreditoFoto(undefined); setError('') }} className="w-fit text-frutilla underline">Quitar foto</button>}
          {creditoFoto && <span className="text-tinta-suave">Foto: {creditoFoto} · CC BY-SA</span>}
        </div>
      </div>
      {etiqueta && <Etiqueta etiqueta={etiqueta} />}
      {error && <p className="m-0 text-sm text-aviso" role="alert">{error}</p>}
      <div className="flex gap-2.5">
        <button type="button" disabled={procesando} onClick={alCancelar} className="min-h-12 flex-1 rounded-xl border border-borde-fuerte font-semibold">Cancelar</button>
        <button type="submit" disabled={procesando || (registrarCompra && !compra)} className="min-h-12 flex-[2] rounded-xl bg-frutilla font-semibold text-tarjeta disabled:opacity-45">{procesando ? 'Guardando…' : textoBoton}</button>
      </div>
    </form>
  )
}
