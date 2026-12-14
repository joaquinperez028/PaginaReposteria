import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { nuevoId, useDatos } from '../data/almacen'
import { resolverSugerenciaIngrediente, type Error_Opcion_Ingrediente } from '../data/catalogos'
import { Miniatura } from '../components/comunes'
import { FormCantidad } from '../components/FormCantidad'
import { IconoCamara, IconoCambiarCamara, IconoCerrar, IconoCheck, IconoLinterna, IconoTeclado } from '../components/Iconos'
import { avisarDeteccion, leerDeImagen, useLectorCodigos } from '../escaner/lector'
import { buscarProductoEnFuentes, type ConsultaProducto, type ResultadoProducto } from '../escaner/buscarProducto'
import { FormProducto, type SugerenciasProducto } from '../components/FormProducto'
import { claveCodigo, codigoInterno, codigoNormalizado } from '../lib/codigo'
import type { Unidad } from '../lib/costeo'
import { textoPresentacion } from '../lib/presentacion'
import { pesos } from '../lib/formato'
import { precioParaCosteo, presentacionDe } from '../lib/receta'
import type { ItemCatalogo, PuntoVenta } from '../lib/tipos'

type Hoja =
  | { tipo: 'catalogo'; codigo: string; item: ItemCatalogo }
  | { tipo: 'buscando'; codigo: string }
  | {
    tipo: 'nuevo'; codigo: string; resultado?: ResultadoProducto; sugerencias?: SugerenciasProducto; aviso?: string; interno?: boolean
    cantidad?: { item: ItemCatalogo; punto?: PuntoVenta; altaId: string }
    errorOpcion?: Error_Opcion_Ingrediente
  }
  | { tipo: 'manual' | 'foto' }

const nombresHoja = {
  catalogo: 'Producto encontrado en tu catálogo',
  buscando: 'Buscando producto',
  nuevo: 'Ficha nueva de producto',
  manual: 'Entrada manual del código',
  foto: 'Lectura de código desde una foto',
} satisfies Record<Hoja['tipo'], string>

/** 7730205033047 → "7 730205 033047" (formato de la etiqueta EAN-13). */
const legible = (c: string) => (c.length === 13 ? `${c[0]} ${c.slice(1, 7)} ${c.slice(7)}` : c)

export function Escaner({ recetaId, demo, manual = false }: { recetaId?: string; demo?: string; manual?: boolean }) {
  const { recetas, catalogo, catalogos, despachar } = useDatos()
  const receta = recetas.find((r) => r.id === recetaId)
  const [hoja, setHoja] = useState<Hoja | null>(manual ? { tipo: 'nuevo', codigo: '' } : null)
  const [rafaga, setRafaga] = useState(true)
  const [agregados, setAgregados] = useState(0)
  const archivoRef = useRef<HTMLInputElement>(null)
  const volver = receta ? `#/receta/${receta.id}` : manual ? '#/ingredientes' : '#/'

  const consultaRef = useRef<AbortController | null>(null)
  const lecturaFoto = useRef<AbortController | null>(null)
  const hojaActiva = useRef(Boolean(manual))
  const [avisoFoto, setAvisoFoto] = useState('')
  const cambiarHoja = useCallback((siguiente: Hoja | null) => {
    hojaActiva.current = siguiente !== null
    setHoja(siguiente)
  }, [])
  function cerrarHoja() {
    consultaRef.current?.abort()
    consultaRef.current = null
    lecturaFoto.current?.abort()
    lecturaFoto.current = null
    if (manual) window.location.hash = volver
    else cambiarHoja(null)
  }

  const manejarCodigo = useCallback(async (entrada: string, desdeFormulario = false) => {
    const codigo = codigoNormalizado(entrada)
    if (!codigo || consultaRef.current || (!desdeFormulario && (hojaActiva.current || lecturaFoto.current))) return
    const propio = catalogo.find((i) => claveCodigo(i.codigo) === claveCodigo(codigo))
    if (propio) {
      avisarDeteccion()
      cambiarHoja({ tipo: 'catalogo', codigo, item: propio })
      return
    }
    if (codigoInterno(codigo)) {
      cambiarHoja({ tipo: 'nuevo', codigo, interno: true, aviso: 'Código interno o de peso variable.' })
      return
    }
    avisarDeteccion()
    const control = new AbortController()
    consultaRef.current = control
    cambiarHoja({ tipo: 'buscando', codigo })
    const tiempoMaximo = window.setTimeout(() => control.abort(), 16000)
    const { estado, resultados } = await buscarProductoEnFuentes(codigo, control.signal)
      .finally(() => window.clearTimeout(tiempoMaximo))
    if (consultaRef.current !== control) return
    const resultado = resultados[0]
    const [marca, categoria] = await Promise.all([
      resolverSugerenciaIngrediente(catalogos, 'marca', resultado?.marca),
      resolverSugerenciaIngrediente(catalogos, 'categoria', resultado?.categoria),
    ])
    if (consultaRef.current !== control) return
    consultaRef.current = null
    const avisos: Record<ConsultaProducto['estado'], string> = {
      encontrado: resultado?.nombre
        ? `Encontrado en ${resultado.fuenteNombre}. Revisá los datos del envase.`
        : `Ficha parcial de ${resultado?.fuenteNombre}. Completá los datos del envase.`,
      'no-encontrado': 'No encontramos el producto en las fuentes consultadas. Podés cargarlo a mano.',
      'sin-conexion': 'Sin conexión. Podés guardarlo a mano y reutilizarlo sin internet.',
      indisponible: 'La búsqueda está temporalmente indisponible. Podés cargarlo a mano.',
    }
    cambiarHoja({ tipo: 'nuevo', codigo, resultado, sugerencias: { marca, categoria }, aviso: avisos[estado] })
  }, [catalogo, catalogos, cambiarHoja])

  const { videoRef, estado, linterna, alternarLinterna, cambiarCamara, variasCamaras } = useLectorCodigos(manejarCodigo, hoja !== null, !manual)

  useEffect(() => {
    let activo = true
    if (demo) queueMicrotask(() => { if (activo) void manejarCodigo(demo, true) })
    return () => {
      activo = false
      consultaRef.current?.abort()
      consultaRef.current = null
      lecturaFoto.current?.abort()
      lecturaFoto.current = null
    }
  }, []) // solo al abrir

  async function agregar(item: ItemCatalogo, cantidad: number, unidad: Unidad, nuevo = false, punto?: PuntoVenta,
    lineaId: string = nuevoId(), alRechazarOpcion?: (error: Error_Opcion_Ingrediente) => void) {
    if (!receta) return
    const uso = { recetaId: receta.id, linea: { id: lineaId, itemId: item.id, cantidad, unidad } }
    if (!await despachar(nuevo ? { tipo: 'agregarItem', item, punto, uso } : { tipo: 'agregarLinea', ...uso }, alRechazarOpcion)) return
    setAgregados((n) => n + 1)
    if (rafaga && !manual) cambiarHoja(null)
    else window.location.hash = volver
  }

  const pasoCantidad = hoja?.tipo === 'nuevo' ? hoja.cantidad : undefined
  const mostrandoCantidad = hoja?.tipo === 'nuevo' && Boolean(pasoCantidad && !hoja.errorOpcion)

  return (
    <div className="fixed inset-0 mx-auto max-w-[480px] overflow-hidden bg-noche text-[#F6EEE3]">
      <video ref={videoRef} playsInline muted className="absolute inset-0 h-full w-full object-cover" />

      {!hoja && !manual && estado !== 'activa' && estado !== 'iniciando' && (
        <div className="absolute left-1/2 top-[212px] z-10 flex w-[258px] -translate-x-1/2 flex-col gap-1.5 rounded-2xl bg-noche/90 px-3.5 py-3 text-center text-sm leading-snug">
          {estado === 'sin-permiso' && (
            <>
              <strong>La cámara está bloqueada</strong>
              <span className="text-[#E8DFD4]">
                En Chrome: tocá el ícono a la izquierda de la dirección › Permisos › Cámara › Permitir. Si sigue bloqueada,
                revisá Ajustes › Aplicaciones › Chrome › Permisos en el teléfono.
              </span>
            </>
          )}
          {estado === 'sin-camara' && <span>No encontramos una cámara disponible.</span>}
          {estado === 'inseguro' && (
            <>
              <strong>Chrome bloquea la cámara en esta dirección</strong>
              <span className="text-[#E8DFD4]">
                Abrí la app con HTTPS o en localhost, o agregá {window.location.origin} en
                chrome://flags › «Insecure origins treated as secure».
              </span>
            </>
          )}
          {estado === 'sin-lector' && (
            <span>El lector de cámara no está disponible. Volvé a abrir el escáner, escribí el código o usá una foto.</span>
          )}
          {estado === 'no-soportado' && <span>Este navegador no permite usar la cámara. Escribí el código o usá una foto.</span>}
        </div>
      )}

      <div className="absolute inset-x-4 top-4 flex items-center justify-between gap-2.5">
        <a href={volver} aria-label="Cerrar escáner" className="flex size-12 items-center justify-center rounded-2xl bg-black/45 text-[#F6EEE3]">
          <IconoCerrar />
        </a>
        <div className="flex flex-1 flex-col items-center gap-0.5 text-center">
          {receta ? (
            <>
              <span className="text-xs text-[#CFC4B8]">Agregando a</span>
              <span className="font-display text-[17px] font-semibold">{receta.nombre}</span>
            </>
          ) : (
            <span className="font-display text-[17px] font-semibold">Identificar producto</span>
          )}
        </div>
        <button
          aria-label={linterna.encendida ? 'Apagar linterna' : 'Encender linterna'}
          aria-pressed={linterna.encendida}
          disabled={!linterna.disponible}
          onClick={alternarLinterna}
          className={`flex size-12 items-center justify-center rounded-2xl disabled:opacity-40 ${
            linterna.encendida ? 'bg-manteca text-noche' : 'bg-black/45 text-[#F6EEE3]'
          }`}
        >
          <IconoLinterna />
        </button>
      </div>

      {receta && !manual && (
        <div className="absolute inset-x-0 top-[84px] flex justify-center">
          <button
            role="switch"
            aria-checked={rafaga}
            onClick={() => setRafaga(!rafaga)}
            className="flex h-9 items-center gap-2 rounded-full bg-[#F6EEE3] px-3.5 text-[13px] font-semibold text-[#2B1712]"
          >
            <span className={`relative inline-block h-4 w-7 rounded-full ${rafaga ? 'bg-[#3B5A1C]' : 'bg-[#B9AC9C]'}`}>
              <span className={`absolute top-0.5 size-3 rounded-full bg-[#FFFBF5] transition-[left] ${rafaga ? 'left-[14px]' : 'left-0.5'}`} />
            </span>
            Modo ráfaga{agregados > 0 ? ` · ${agregados} agregado${agregados === 1 ? '' : 's'}` : ''}
          </button>
        </div>
      )}

      {!manual && <>
      <div className="pointer-events-none absolute left-1/2 top-[196px] h-[170px] w-[290px] -translate-x-1/2" aria-hidden="true">
        <div className="absolute left-0 top-0 size-9 rounded-tl-[14px] border-l-4 border-t-4 border-manteca" />
        <div className="absolute right-0 top-0 size-9 rounded-tr-[14px] border-r-4 border-t-4 border-manteca" />
        <div className="absolute bottom-0 left-0 size-9 rounded-bl-[14px] border-b-4 border-l-4 border-manteca" />
        <div className="absolute bottom-0 right-0 size-9 rounded-br-[14px] border-b-4 border-r-4 border-manteca" />
        {!hoja && estado === 'activa' && <div className="animar-escaneo absolute inset-x-3.5 top-[84px] h-0.5 bg-manteca shadow-[0_0_12px_#F6C25B]" />}
      </div>

      <p hidden={estado !== 'activa' && estado !== 'iniciando'} className="absolute inset-x-6 top-[384px] m-0 text-center text-[15px] leading-snug text-[#E8DFD4] [text-shadow:0_1px_3px_rgba(0,0,0,0.6)]">
        Apuntá al código de barras.
        <br />
        Se lee solo, sin sacar foto.
      </p>

      <div className="absolute inset-x-0 top-[446px] flex justify-center gap-2">
        <button
          onClick={() => cambiarHoja({ tipo: 'manual' })}
          className="flex h-11 items-center gap-2 rounded-full border border-[#5C524A] bg-black/35 px-4 text-sm font-medium"
        >
          <IconoTeclado tam={18} />
          ¿No lee? Escribir el código
        </button>
        {variasCamaras && (
          <button
            aria-label="Cambiar de cámara"
            title="Probá otra cámara si no enfoca"
            onClick={cambiarCamara}
            className="flex size-11 items-center justify-center rounded-full border border-[#5C524A] bg-black/35"
          >
            <IconoCambiarCamara tam={18} />
          </button>
        )}
        <button
          aria-label="Leer desde una foto"
          onClick={() => archivoRef.current?.click()}
          className="flex size-11 items-center justify-center rounded-full border border-[#5C524A] bg-black/35"
        >
          <IconoCamara tam={18} />
        </button>
        <input
          ref={archivoRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const archivo = e.target.files?.[0]
            e.target.value = ''
            if (!archivo) return
            if (lecturaFoto.current || hojaActiva.current) return
            const control = new AbortController()
            lecturaFoto.current = control
            setAvisoFoto('')
            cambiarHoja({ tipo: 'foto' })
            const codigo = await leerDeImagen(archivo, control.signal).catch(() => undefined)
            if (lecturaFoto.current !== control) return
            lecturaFoto.current = null
            if (codigo) void manejarCodigo(codigo, true)
            else {
              cambiarHoja(null)
              setAvisoFoto('No encontramos un código válido en esa imagen.')
            }
          }}
        />
      </div>

      {avisoFoto && <p role="status" className="absolute inset-x-4 top-[545px] rounded-xl bg-black/60 p-3 text-center">{avisoFoto}</p>}
      <button type="button" onClick={() => cambiarHoja({ tipo: 'nuevo', codigo: '' })} className="absolute left-1/2 top-[500px] h-10 -translate-x-1/2 whitespace-nowrap rounded-full border border-[#5C524A] bg-black/35 px-4 text-sm font-medium">Cargar sin código</button>
      </>}
      {hoja && (
        <section
          aria-label={mostrandoCantidad ? 'Cantidad en la receta'
            : hoja.tipo === 'nuevo' && hoja.resultado ? 'Ficha nueva con datos encontrados' : nombresHoja[hoja.tipo]}
          className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] flex-col gap-3.5 overflow-y-auto rounded-t-[26px] bg-fondo px-[18px] pb-[max(24px,env(safe-area-inset-bottom))] pt-3 text-cacao"
        >
          <div className="h-[5px] w-10 self-center rounded-full bg-borde-fuerte" />
          {hoja.tipo === 'manual' ? (
            <CodigoManual alCancelar={cerrarHoja} alConfirmar={(c) => void manejarCodigo(c, true)} />
          ) : hoja.tipo === 'foto' ? (<>
            <p role="status">Leyendo la foto…</p>
            <button type="button" onClick={cerrarHoja} className="min-h-11 rounded-xl border border-borde-fuerte">Cancelar</button>
          </>
          ) : 'codigo' in hoja && (
            <>
              <div className="flex items-center justify-between">
                <h2 className="m-0 font-display text-lg font-semibold">
                  {hoja.tipo === 'catalogo' ? 'En tu catálogo' : mostrandoCantidad ? 'Cantidad en la receta' : 'Ficha de producto'}
                </h2>
                {hoja.codigo && <span className="numeros text-[13px] text-tinta-suave">{legible(hoja.codigo)}</span>}
              </div>
              {hoja.tipo === 'buscando' && <>
                <p role="status">Buscando en fuentes externas…</p>
                <button type="button" onClick={cerrarHoja} className="min-h-11 rounded-xl border border-borde-fuerte">Cancelar</button>
              </>}
              {hoja.tipo === 'catalogo' && <>
                <ProductoFila item={hoja.item} insignia={<IconoCheck tam={18} />} />
                {hoja.item.archivado && <p role="status">Este producto está archivado. Podés consultar su historial, pero no agregarlo a otra receta.</p>}
                {receta && !hoja.item.archivado && <FormCantidad item={hoja.item} textoBoton={rafaga ? 'Agregar y seguir' : 'Agregar'} alConfirmar={(c, u) => agregar(hoja.item, c, u)} />}
                <a href={`#/ingrediente/${hoja.item.id}`} className="text-frutilla underline">Ver ficha del producto</a>
                <button type="button" onClick={cerrarHoja} className="min-h-11 rounded-xl border border-borde-fuerte">Volver al escáner</button>
              </>}
              {hoja.tipo === 'nuevo' && <>
                <div hidden={mostrandoCantidad}>
                  {hoja.errorOpcion && <p className="mb-3 mt-0 rounded-xl bg-aviso-fondo px-3 py-2 text-sm text-aviso" role="alert">
                    {hoja.errorOpcion.message}
                  </p>}
                  <FormProducto key={hoja.codigo} resultado={hoja.resultado} sugerencias={hoja.sugerencias} aviso={hoja.aviso}
                    codigo={hoja.interno ? undefined : hoja.codigo || undefined}
                    codigoInterno={hoja.interno ? hoja.codigo : undefined}
                    textoBoton={receta ? 'Siguiente' : 'Guardar en el catálogo'}
                    alCancelar={cerrarHoja}
                    alGuardar={async (item, punto) => {
                      if (receta) cambiarHoja({
                        ...hoja, cantidad: { item, punto, altaId: pasoCantidad?.altaId ?? nuevoId() }, errorOpcion: undefined,
                      })
                      else if (await despachar({ tipo: 'agregarItem', item, punto })) window.location.hash = `#/ingrediente/${item.id}`
                    }}
                  />
                </div>
                {pasoCantidad && <div hidden={!mostrandoCantidad}>
                  <div className="flex flex-col gap-3.5">
                    <ProductoFila item={pasoCantidad.item} insignia={null} />
                    <FormCantidad item={pasoCantidad.item} textoBoton={rafaga && !manual ? 'Agregar y seguir' : 'Guardar y agregar'}
                      alConfirmar={(c, u) => {
                        const { item, punto, altaId } = pasoCantidad
                        return agregar(item, c, u, true, punto, altaId, (errorOpcion) => cambiarHoja({ ...hoja, errorOpcion }))
                      }}
                      secundario={<button type="button" onClick={cerrarHoja} className="min-h-12 flex-1 rounded-xl border border-borde-fuerte">Cancelar</button>} />
                  </div>
                </div>}
              </>}
            </>
          )}

        </section>
      )}
    </div>
  )
}

function ProductoFila({ item, insignia }: { item: ItemCatalogo; insignia: ReactNode }) {
  const precio = precioParaCosteo(item)
  return (
    <div className="flex items-center gap-3">
      <Miniatura nombre={item.nombre} tono={item.tono} foto={item.foto} className="size-14 shrink-0 rounded-xl text-2xl" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-display text-xl font-semibold leading-tight">{item.nombre}</span>
        <span className="text-[13px] text-tinta-suave">
          {[item.marca, textoPresentacion(presentacionDe(item, precio)), precio ? pesos(precio.precio) : 'sin precio']
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      {insignia}
    </div>
  )
}

function CodigoManual({ alConfirmar, alCancelar }: { alConfirmar: (c: string) => void; alCancelar: () => void }) {
  const [codigo, setCodigo] = useState('')
  const [upce, setUpce] = useState(false)
  const valido = codigoNormalizado(codigo, upce ? 'upc_e' : undefined)
  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault()
        if (valido) alConfirmar(valido)
      }}
    >
      <label className="flex flex-col gap-1.5 text-[13px] font-medium text-tinta-media">
        Número debajo de las barras
        <input
          autoFocus
          inputMode="numeric"
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
          placeholder="7730000000000"
          className="numeros h-[52px] rounded-[14px] border-[1.5px] border-borde-fuerte bg-tarjeta px-3.5 text-xl text-cacao outline-none focus:border-frutilla"
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={upce} onChange={(e) => setUpce(e.target.checked)} /> Es un UPC-E de 8 dígitos
      </label>
      {codigo && !valido && <p className="m-0 text-sm text-aviso">Revisá los dígitos y el formato del código.</p>}
      <div className="flex gap-2.5">
        <button type="button" onClick={alCancelar} className="h-14 flex-1 rounded-2xl border-[1.5px] border-borde-fuerte font-semibold">
          Cancelar
        </button>
        <button type="submit" disabled={!valido} className="h-14 flex-[2] rounded-2xl bg-frutilla font-semibold text-tarjeta disabled:opacity-45">
          Buscar código
        </button>
      </div>
    </form>
  )
}
