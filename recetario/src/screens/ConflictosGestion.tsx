import { useEffect, useRef, useState } from 'react'
import { useDatos } from '../data/almacen'
import { Error_Conflicto, type ConflictoGestion } from '../data/conflictos'
import type { Registro } from '../data/base'
import { pesos } from '../lib/formato'
import { textoPresentacion } from '../lib/presentacion'
import { campoFicha } from '../components/FormProducto'

function VersionGuardada({ titulo, registro }: { titulo: string; registro: Registro | null }) {
  const { fotos, puntos, catalogo } = useDatos()
  if (!registro) return <section><h3 className="m-0 text-lg font-semibold">{titulo}</h3><p>No hay una versión recibida en el servidor.</p></section>
  const dato = JSON.parse(registro.contenido)
  const detalles = [dato.marca, dato.categoria, dato.variante, dato.localidad, dato.notas].filter(Boolean)
  return <section className="grid min-w-0 gap-2 rounded-xl border border-borde p-3" aria-label={titulo}>
    <h3 className="m-0 text-lg font-semibold">{titulo}</h3>
    <p className="m-0 break-words font-semibold">{dato.nombre}</p>
    <p className="m-0 text-sm text-tinta-media">{dato.bajaDefinitiva ? 'Eliminado definitivamente' : dato.archivado ? 'Archivado' : 'Activo'}</p>
    {detalles.length > 0 && <p className="m-0 break-words whitespace-pre-line text-sm">{detalles.join(' · ')}</p>}
    {dato.presentacion && <p className="m-0 text-sm">Presentación: {textoPresentacion(dato.presentacion)}</p>}
    {dato.contenidoNeto && <p className="m-0 text-sm">Contenido neto: {textoPresentacion(dato.contenidoNeto)}</p>}
    {(dato.codigo || dato.codigoInterno) && <p className="m-0 break-words text-sm">Código: {dato.codigo ?? dato.codigoInterno}</p>}
    {dato.usos?.length > 0 && <p className="m-0 text-sm">Usos: {dato.usos.join(', ')}</p>}
    {typeof dato.merma === 'number' && <p className="m-0 text-sm">Merma: {dato.merma * 100}%</p>}
    {dato.fotoId && (fotos[dato.fotoId] ? <img src={fotos[dato.fotoId]} alt={`Foto de ${dato.nombre}`} className="max-h-36 w-full rounded-xl object-contain" />
      : <p className="m-0 text-sm text-tinta-media">La referencia de la foto se conserva. Se verá cuando esté recibida en este dispositivo.</p>)}
    {Array.isArray(dato.precios) && <div className="grid gap-2">
      <h4 className="m-0 text-sm font-semibold">Compras de esta versión ({dato.precios.length})</h4>
      {dato.precios.map((precio: { precio: number; puntoId?: string; puntoNombre?: string; fecha: string; presentacion?: typeof dato.presentacion }, i: number) => <p key={i} className="m-0 break-words border-t border-borde pt-2 text-sm">
        {pesos(precio.precio)} · {precio.puntoNombre ?? puntos.find(p => p.id === precio.puntoId)?.nombre ?? (precio.puntoId ? 'Lugar histórico' : 'Sin comercio')} · {precio.fecha.slice(0, 10)}
        {(precio.presentacion ?? dato.presentacion) && ` · ${textoPresentacion(precio.presentacion ?? dato.presentacion)}`}
      </p>)}
    </div>}
    {Array.isArray(dato.lineas) && <div className="grid gap-2"><h4 className="m-0 text-sm font-semibold">Ingredientes de esta versión</h4>
      {dato.lineas.map((linea: { id: string; itemId: string; cantidad: number; unidad: string; nota?: string; pendiente?: { nombre: string } }) => <p key={linea.id} className="m-0 break-words border-t border-borde pt-2 text-sm">
        {catalogo.find(i => i.id === linea.itemId)?.nombre ?? linea.pendiente?.nombre ?? 'Ingrediente no disponible'} · {linea.cantidad} {linea.unidad}{linea.nota && ` · ${linea.nota}`}
      </p>)}
    </div>}
    {Array.isArray(dato.pasos) && dato.pasos.length > 0 && <div><h4 className="m-0 text-sm font-semibold">Preparación</h4><ol className="pl-5 text-sm">{dato.pasos.map((paso: { id: string; texto: string; minutos: number }) => <li key={paso.id}>{paso.texto} · {paso.minutos} min</li>)}</ol></div>}
  </section>
}

function Borrador({ conflicto, alCompletar }: { conflicto: ConflictoGestion; alCompletar: (enfocar: boolean) => void }) {
  const { resolverConflicto } = useDatos()
  const local = JSON.parse(conflicto.local) as Registro
  const remoto = JSON.parse(conflicto.remoto) as Registro | null
  const dato = JSON.parse(local.contenido), estadoRemoto = remoto ? JSON.parse(remoto.contenido) : null
  const [confirmacion, setConfirmacion] = useState<'aplicar' | 'descartar' | 'recuperar'>()
  const [nombre, setNombre] = useState(dato.nombre ?? '')
  const [codigo, setCodigo] = useState(dato.codigo ?? '')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [focoSolicitud, setFocoSolicitud] = useState(0)
  const enCurso = useRef(false)
  const boton = useRef<HTMLButtonElement>(null)
  const revisionConfirmada = useRef<string | undefined>(undefined)
  useEffect(() => { if (focoSolicitud) boton.current?.focus() }, [focoSolicitud])
  async function confirmar() {
    if (!confirmacion || enCurso.current) return
    enCurso.current = true
    setOcupado(true)
    setError('')
    const foco = document.activeElement
    try {
      await resolverConflicto(conflicto.id, confirmacion, nombre, codigo, confirmacion === 'aplicar' ? revisionConfirmada.current : undefined)
      setConfirmacion(undefined)
      alCompletar(document.activeElement === foco || document.activeElement === document.body)
    } catch (causa) {
      setError(causa instanceof Error_Conflicto ? causa.message : 'No se pudo completar. Las versiones siguen conservadas; revisá la conexión y volvé a intentar.')
      setConfirmacion(undefined)
      if (document.activeElement === foco || document.activeElement === document.body) setFocoSolicitud(n => n + 1)
    } finally { enCurso.current = false; setOcupado(false) }
  }
  const pendiente = conflicto.estado === 'pendiente'
  function descargar() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(conflicto, null, 2)], { type: 'application/json' }))
    const enlace = document.createElement('a'); enlace.href = url; enlace.download = 'versiones-conservadas.json'; enlace.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <article id={`conflicto-${conflicto.id}`} className="grid gap-3 rounded-2xl border border-borde bg-tarjeta p-4">
    <h2 className="m-0 break-words font-display text-2xl font-semibold">{dato.nombre ?? 'Borrador conservado'}</h2>
    <p className="m-0 text-sm text-tinta-media">{pendiente ? 'Hay cambios diferentes. Tu versión quedó guardada por separado y se conservó también la comparación con el servidor. No se mezclaron compras.' : 'Resolución confirmada. Las copias anteriores siguen conservadas hasta que las descartes.'}</p>
    <VersionGuardada titulo="Tu versión conservada" registro={local} />
    <VersionGuardada titulo="Versión del servidor" registro={remoto} />
    {JSON.parse(conflicto.historial).length > 0 && <details><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Versiones anteriores del servidor</summary>
      <div className="grid gap-2">{JSON.parse(conflicto.historial).map((texto: string, i: number) => <VersionGuardada key={i} titulo={`Versión anterior ${i + 1}`} registro={JSON.parse(texto)} />)}</div>
    </details>}
    {pendiente && !estadoRemoto?.archivado && !estadoRemoto?.bajaDefinitiva && <p className="m-0 rounded-xl bg-aviso-fondo p-3 text-sm text-aviso">La baja no se confirmó. Revisá el registro y sincronizá sus cambios antes de volver a intentarla. Podés descargar ambas versiones o descartar explícitamente tu borrador para usar la versión del servidor.</p>}
    {confirmacion ? <div className="grid gap-3 rounded-xl bg-aviso-fondo p-3 text-sm text-aviso">
      <p className="m-0">{confirmacion === 'aplicar' ? 'Se comprobará la revisión del servidor y se sustituirán sus datos y compras por tu versión completa. Seguirá archivado. No se sumarán compras y las dos copias quedarán conservadas.'
        : confirmacion === 'recuperar' ? 'Se guardará una nueva ficha con otro identificador y esta versión completa. El ID eliminado seguirá eliminado y las recetas anteriores no se reenlazarán.'
        : 'Se descartará esta copia conservada. No se borra la ficha del catálogo ni se mezclan versiones. Descargá las copias si querés conservarlas fuera del dispositivo.'}</p>
      {confirmacion === 'recuperar' && <>
        <label className="grid gap-1">Nombre de la nueva ficha<input className={campoFicha} value={nombre} readOnly={ocupado} onChange={e => setNombre(e.target.value)} /></label>
        {local.id.startsWith('catalogo:') && <label className="grid gap-1">Código de la nueva ficha (opcional)<input className={campoFicha} value={codigo} readOnly={ocupado} onChange={e => setCodigo(e.target.value)} /></label>}
      </>}
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-disabled={ocupado} className="min-h-11 rounded-xl bg-cacao px-3 font-semibold text-fondo" onClick={() => void confirmar()}>{ocupado ? 'Confirmando…' : confirmacion === 'aplicar' ? 'Aplicar mi versión al archivo' : confirmacion === 'recuperar' ? 'Guardar nueva ficha' : 'Confirmar descarte'}</button>
        <button type="button" aria-disabled={ocupado} className="min-h-11 px-3 underline" onClick={() => { if (!enCurso.current) { setConfirmacion(undefined); setFocoSolicitud(n => n + 1) } }}>Cancelar resolución</button>
      </div>
    </div> : <div className="flex flex-wrap gap-2">
      {pendiente && estadoRemoto?.archivado && !estadoRemoto?.bajaDefinitiva && <button ref={boton} type="button" className="min-h-11 rounded-xl border border-borde-fuerte px-3 font-semibold" onClick={() => { revisionConfirmada.current = remoto?.revision; setConfirmacion('aplicar') }}>Revisar aplicación de mi versión</button>}
      {pendiente && estadoRemoto?.bajaDefinitiva && <button ref={boton} type="button" className="min-h-11 rounded-xl border border-borde-fuerte px-3 font-semibold" onClick={() => setConfirmacion('recuperar')}>Recuperar como nueva ficha</button>}
      <button ref={!estadoRemoto?.archivado && !estadoRemoto?.bajaDefinitiva ? boton : undefined} type="button" className="min-h-11 px-3 font-semibold text-frutilla underline" onClick={() => setConfirmacion('descartar')}>{pendiente ? 'Descartar mi borrador' : 'Descartar copias conservadas'}</button>
      <button type="button" className="min-h-11 px-3 underline" onClick={descargar}>Descargar ambas versiones</button>
    </div>}
    {error && <p className="m-0 text-sm text-aviso" role="alert">{error}</p>}
    <a className="min-h-11 py-2 font-semibold text-frutilla underline" href={local.id.startsWith('catalogo:') ? `#/ingrediente/${conflicto.nuevoId ?? local.id.split(':')[1]}` : local.id.startsWith('punto:') ? '#/puntos' : '#/ingredientes/opciones'}>{conflicto.nuevoId ? 'Ver ficha recuperada' : 'Revisar registro'}</a>
  </article>
}

export function ConflictosGestion() {
  const { conflictos } = useDatos()
  const [verResueltos, setVerResueltos] = useState(false)
  const [aviso, setAviso] = useState('')
  const [foco, setFoco] = useState(0)
  useEffect(() => { if (foco) document.querySelector<HTMLElement>('h1')?.focus() }, [foco])
  const visibles = conflictos.filter(c => verResueltos || c.estado === 'pendiente').sort((a, b) => a.creado - b.creado)
  return <main className="grid min-h-dvh content-start gap-4 px-5 pb-12 pt-6">
    <a href="#/ingredientes" className="min-h-11 w-fit py-2 font-semibold text-frutilla">‹ Ingredientes</a>
    <h1 tabIndex={-1} className="m-0 font-display text-4xl font-semibold">Borradores en conflicto</h1>
    <p className="m-0 text-sm text-tinta-media">Estas copias están guardadas en este dispositivo. Comparalas antes de elegir. Aplicar no reactiva archivos ni mezcla compras.</p>
    <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={verResueltos} onChange={e => setVerResueltos(e.target.checked)} /> Mostrar versiones resueltas</label>
    {aviso && <p role="status" className="m-0 text-sm text-pistacho-osc">{aviso}</p>}
    {visibles.length ? visibles.map(c => <Borrador key={c.id} conflicto={c} alCompletar={enfocar => { setAviso('Resolución confirmada.'); if (enfocar) setFoco(n => n + 1) }} />)
      : <p className="text-tinta-media">No hay borradores pendientes en esta vista.</p>}
  </main>
}
