# Verificación complementaria de 224f0e8

Corrección mínima: BuscarCatalogo pasa la línea original a FormCantidad. Si la unidad original pertenece a las unidades compatibles del reemplazo, precarga cantidad y unidad sin convertirlas; una familia distinta queda vacía y exige entrada explícita. No cambia la persistencia ni las reglas de nota, archivo o recuperación.

Reproducción: dos regresiones de renderizado fallaban porque el formulario recibía inicial pero siempre mostraba vacío. Tras la corrección pasan 5 g y 2 kg compatibles; masa a volumen muestra cantidad vacía, ml y confirmación deshabilitada.

Verificación sintética en navegador Orca, origen 127.0.0.1:5196, build local sin Supabase y CSP que impide conexiones externas:

- Receta QA con línea qa-linea, ingrediente eliminado, cantidad 5 g y nota QA conservar esta nota. Ruta real Reemplazar ingrediente → Harina 0000 muestra cantidad 5 y unidad g sin rellenar. Confirmar y recargar deja {id:qa-linea,itemId:harina,cantidad:5,unidad:g,nota:QA conservar esta nota}.
- Conflicto tombstone QA Recuperar original con compra $37. Ruta real Recuperar como nueva ficha → nombre QA Nueva ficha explícita → Guardar nueva ficha. Tras recarga nuevo UUID 27d6e932-0dd9-4967-b4c7-5c1319de6907, nombre y compra $37 persistidos; catalogo:qa-recovery mantiene bajaDefinitiva y la receta sigue apuntando a qa-recovery, sin reenlace.

Comprobaciones: 22 pruebas dirigidas aprobadas (FormCantidad, gestión y conflictos), TypeScript/build PWA aprobado con aviso previo de tamaño del bundle y diff sin errores. No se repitieron los recorridos ya aprobados por Goorgie. No hay cambios SQL, producción ni publicación.
