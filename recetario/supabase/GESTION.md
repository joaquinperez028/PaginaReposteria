# Bajas y archivo: contrato y despliegue pendiente

La implementación local distingue el archivo de la eliminación definitiva. Las referencias conocidas y las compras guardadas hacen que se archive el elemento: conserva ID, datos, precios y fotos y deja de ofrecerse en nuevas selecciones. Los elementos sin referencias ni compras se eliminan sin papelera y sin restauración. En el espacio compartido ambas operaciones necesitan conexión y confirmación de `recetario_baja`; en el modo de ejemplo se calculan sobre la base local, bajo Web Lock.

El conteo incluye líneas de recetas a fichas, precios y preferencias a lugares, puntos específicos de líneas y referencias explícitas o derivadas a marcas/categorías de ingredientes. Cuenta también las fuentes archivadas. Las categorías de recetas e insumos no se convierten en referencias a categorías de ingredientes. Las compras son precios embebidos, no una tabla independiente.

## Referencias tardías y sincronización

El usuario eligió conservar una receta que llega tarde como pendiente, sin revivir el ingrediente. La línea conserva su ID, `itemId`, cantidad, unidad y nota; recibe nombre y motivo de la baja. La interfaz identifica lo sucedido y permite reemplazar o quitar la línea. El reemplazo conserva ID y nota y pide cantidad/unidad para el nuevo ingrediente. Detalle, lista y ficha imprimible no ofrecen un precio final confiable mientras falte un ingrediente; los importes parciales se identifican como tales.

El servidor acepta la receta pendiente como un estado canónico en lugar de rechazarla permanentemente: así puede confirmar escrituras independientes del mismo lote. El adaptador lee el estado canónico después del push y lo devuelve al resolvedor de conflictos. La igualdad incluye `contenido`; si la revisión coincide, prevalece la anotación canónica. El tombstone y el archivo son monotónicos frente a ediciones antiguas, incluso con relojes adelantados.

La eliminación deja un registro **vivo para la réplica** con `contenido = {id, nombre, bajaDefinitiva: true}`. No usa `_deleted` para este contrato, ni se purga por limpieza de RxDB: el marcador permanente permite reconocer referencias de dispositivos que estuvieron desconectados. El nombre mínimo sirve para explicar el conflicto; no conserva presentación, precios, foto, código ni ficha recuperable. Las opciones eliminadas siguen reservando su identidad derivada y no se regeneran como activas desde textos antiguos. No hay acción para restaurar un ID eliminado. Un código de barras puede cargarse con un nuevo UUID, sin reasociar recetas del ID anterior.

Los lugares eliminados que reciben referencias tardías conservan su ID en compras/líneas y agregan un nombre histórico de respaldo; el precio y su presentación no se cambian. Las opciones eliminadas conservan ID explícito y respaldo textual en la ficha. Las fotos locales y de Storage no se borran: pueden estar compartidas por otras fichas o lotes; la recolección de archivos no forma parte del alcance.

## SQL preparado, sin aplicación en producción

`migrations/202612130001_gestion.sql` usa el mismo advisory lock de las escrituras existentes para contar y actualizar en una transacción. La RPC comprueba pertenencia y protocolo, materializa opciones derivadas cuando corresponde y también permite conservar si el dispositivo conoce referencias todavía pendientes de subir. El trigger bloquea bajas directas, conserva marcadores y archivo ante clientes antiguos y anota referencias tardías. Las funciones internas no se exponen a `authenticated` ni a `anon`; no se concede `DELETE` a miembros.

La migración convierte los tombstones `_deleted` previos de estos cuatro tipos al marcador vivo mínimo. No cambia el esquema RxDB v0 ni reescribe masivamente las fichas. Las escrituras de ingredientes materializan sus referencias legacy bajo la misma normalización NFC/espacios/mayúsculas; no cambian su identidad ni sus precios.

### Compatibilidad y orden obligatorio antes de habilitar en producción

1. Probar todo primero en un Supabase **aislado y vacío**, nunca en el espacio real. Verificar backup y que las pruebas hagan rollback. No aplicar este archivo como parte de esta tarea.
2. Publicar la versión compatible en una etapa acordada y actualizar ambos dispositivos, conservando sus bases y pendientes; no borrar caché ni reinstalar para actualizar. La versión nueva puede usarse contra el esquema anterior, pero una baja compartida fallará de forma visible hasta instalarse la RPC.
3. Confirmar que los clientes enviarán `x-client-info: recetario-gestion/1`. Es una señal de compatibilidad, no autenticación; se reutiliza la cabecera estándar para evitar otra configuración CORS. La RLS de registros exige esa señal además de la pertenencia: versiones anteriores no recibirán payloads mínimos incompatibles ni escribirán sobre ellos. Sus lecturas pueden devolver un conjunto vacío y conservar datos locales desactualizados; las escrituras pendientes producirán error y sincronización pausada. Es obligatorio actualizar los dispositivos antes de habilitar la migración, no confiar en que una versión vieja explique este cambio.
4. Validar con HTTP real las cabeceras, RLS con miembro/no miembro y el plugin oficial en ambos dispositivos, incluidos pendientes que existían antes de actualizar. Confirmar con dos conexiones concurrentes ambos órdenes de receta/baja, edición/baja y edición/archivo; probar relojes adelantados y reintentos de RPC tras pérdida de respuesta.
5. **Realtime está pendiente de comprobar**: su evaluación RLS puede no tener `request.headers` de PostgREST. El cliente ya reintenta pull al abrir, volver al primer plano y cada 30 segundos en primer plano. Verificar esa convergencia y las notificaciones reales antes de dar por habilitada la sincronización de esta migración; no prometer entrega inmediata basándose en el ensayo embebido.
6. Solo con esas pruebas y revisión aprobadas, acordar por separado la aplicación remota y el despliegue. No restaurar una base anterior sobre marcadores confirmados sin reconciliación, porque podría reintroducir IDs eliminados.

## Evidencia y reproducción local

Última verificación local: 70 pruebas pasaron y cuatro integraciones Supabase quedaron omitidas por falta de entorno; el build y las tres etapas del ensayo SQL embebido pasaron. No se modificaron las pruebas existentes al corregir las regresiones de lugares en tránsito y concurrencia de lotes.

- `npm.cmd test`: incluye bases RxDB sintéticas por prueba, lectura sin mutaciones, referencias legacy/archivadas, conservación de compras/fotos, recreación de códigos, conflicto de reloj, reemplazo/quita y un ensayo del plugin real contra PostgREST sintético que verifica una escritura independiente junto a una receta pendiente.
- `npm.cmd run build`: TypeScript y build PWA. Se mantiene el aviso previo del tamaño del bundle.
- `tests/gestion.sql`: transacción con fixtures sintéticos, rol `authenticated`, claims y cabeceras simulados; verifica baja mínima, archivo, no resurrección, no desarchivo, rechazo de baja directa, materialización legacy, receta tardía, escritura independiente, resolución y bloqueo de cliente anterior; termina en rollback.
- `tests/gestion.pglite.mjs`: ejecuta ambas migraciones y ese SQL en PostgreSQL embebido en memoria, con tablas Auth/Storage y roles mínimos simulados. Usa una instalación externa de `@electric-sql/pglite` indicada por `PGLITE_MODULE`; no agrega dependencias al proyecto. No acredita Realtime, PostgREST real ni concurrencia entre conexiones.
- Navegador Orca a 393×851, origen local separado con datos de ejemplo y fixtures sintéticos: baja de ficha libre con confirmación, receta tardía identificada sin precio final, reemplazo con cantidad/nota conservadas, quita y foco en resumen, archivo de ficha usada conservando coste histórico y exclusión de nuevas listas.

Docker está instalado, pero su motor no estaba disponible en esta sesión. No se ejecutaron comandos contra Supabase real ni se cambiaron datos de producción.

Referencias: [triggers de PostgreSQL](https://www.postgresql.org/docs/current/trigger-definition.html), [SHA-256 nativo](https://www.postgresql.org/docs/current/functions-binarystring.html) y [seguridad de la API Supabase](https://supabase.com/docs/guides/api/securing-your-api). Las referencias visuales exigidas ya se consultaron en la etapa de gestión de nombres; se mantienen las filas, formularios, paleta y tipografía existentes.
