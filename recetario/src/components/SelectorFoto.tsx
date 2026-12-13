import { useRef, type ChangeEvent } from 'react'
import { IconoCamara } from './Iconos'

export function SelectorFoto({ alElegir, deshabilitado }: {
  alElegir: (archivo: File) => void
  deshabilitado?: boolean
}) {
  const camara = useRef<HTMLInputElement>(null)
  const galeria = useRef<HTMLInputElement>(null)
  const boton = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cacao disabled:opacity-45'

  function elegir(evento: ChangeEvent<HTMLInputElement>) {
    const archivo = evento.currentTarget.files?.[0]
    evento.currentTarget.value = ''
    if (archivo) alElegir(archivo)
  }

  return (
    <fieldset disabled={deshabilitado} className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 p-0 font-semibold">Foto del producto</legend>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${boton} bg-cacao text-tarjeta`} onClick={() => camara.current?.click()}>
          <IconoCamara tam={18} />
          Tomar foto
        </button>
        <button type="button" className={`${boton} border border-borde-fuerte bg-tarjeta text-cacao`} onClick={() => galeria.current?.click()}>
          Elegir archivo
        </button>
      </div>
      <input ref={camara} type="file" accept="image/*" capture="environment" hidden onChange={elegir} />
      <input ref={galeria} type="file" accept="image/*" hidden onChange={elegir} />
    </fieldset>
  )
}
