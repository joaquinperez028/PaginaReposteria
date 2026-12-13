# Lecciones aprendidas

- Antes de usar datos de ejemplo como fixture de una prueba nueva, comprueba que contienen las referencias que vas a afirmar. Una compra en un lugar no implica `puntoPreferidoId`: crea una ficha sintética explícita para probar esa preferencia y conserva las aserciones del comportamiento.
- Al pasar JavaScript a `orca eval` desde PowerShell, usa un argumento exterior con comillas dobles y literales JavaScript con comillas simples; evita comillas dobles interiores que PowerShell puede quitar al invocar el ejecutable.
- Al reemplazar una línea pendiente, conserva su ID y nota aunque cambien el ingrediente, la cantidad y la unidad. Verifica el reemplazo y la eliminación por separado para detectar pérdida de contexto.
- No rechaces un lugar solo porque todavía no llegó al dispositivo: conserva referencias históricas/en tránsito y rechaza nuevas selecciones cuando exista evidencia de archivo o baja. No envuelvas el procesamiento completo de lotes concurrentes en un Web Lock: sus operaciones idempotentes deben poder alcanzar los puntos de concurrencia sin bloquearse entre sí.
