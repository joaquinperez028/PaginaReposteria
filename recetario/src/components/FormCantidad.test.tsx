import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { FormCantidad } from './FormCantidad'
import type { ItemCatalogo } from '../lib/tipos'

const item: ItemCatalogo = { id: 'qa', nombre: 'QA', categoria: 'QA', tono: '#eee', tipo: 'ingrediente', presentacion: { cantidad: 1, unidad: 'kg' }, usos: [], merma: 0, precios: [] }
describe('cantidad inicial al reemplazar', () => {
  it('conserva 5 g y la unidad original compatible sin conversiones', () => {
    const html = renderToStaticMarkup(<FormCantidad item={item} inicial={{ cantidad: 5, unidad: 'g' }} textoBoton="Confirmar" alConfirmar={() => {}} />)
    expect(html).toContain('value="5"')
    expect(html).toContain('<option value="g" selected="">')
  })
  it('conserva kg compatibles y exige entrada nueva al pasar de masa a volumen', () => {
    const html = renderToStaticMarkup(<FormCantidad item={item} inicial={{ cantidad: 2, unidad: 'kg' }} textoBoton="Confirmar" alConfirmar={() => {}} />)
    expect(html).toContain('value="2"')
    expect(html).toContain('<option value="kg" selected="">')
    const volumen = renderToStaticMarkup(<FormCantidad item={{ ...item, presentacion: { cantidad: 1, unidad: 'l' } }} inicial={{ cantidad: 5, unidad: 'g' }} textoBoton="Confirmar" alConfirmar={() => {}} />)
    expect(volumen).toContain('value=""')
    expect(volumen).toContain('<option value="ml" selected="">')
    expect(volumen).toContain('disabled=""')
  })
})
