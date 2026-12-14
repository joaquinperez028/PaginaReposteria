param([string]$baseUrl = 'http://127.0.0.1:5190')
$ErrorActionPreference = 'Stop'
if (([Uri]$baseUrl).Host -notin @('127.0.0.1', 'localhost')) { throw 'Usá un origen local separado de pruebas.' }
function invokeOrca([string[]]$arguments) {
  $salida = & orca @arguments --json
  if ($LASTEXITCODE -ne 0) { throw ($salida -join "`n") }
  $respuesta = ($salida -join "`n") | ConvertFrom-Json
  if (-not $respuesta.ok) { throw ($respuesta.error | ConvertTo-Json -Compress) }
  return $respuesta.result
}
$pageId = (invokeOrca -arguments @('tab', 'create', '--url', "$baseUrl/#/ingredientes")).browserPageId
function ejecutar([string]$expresion) { return invokeOrca -arguments @('eval', '--page', $pageId, '--expression', $expresion) }
function pulsar([string]$texto) {
  $idActual = (ejecutar 'window.qaConfActual').result
  ejecutar "[...document.querySelector('#conflicto-'+window.qaConfActual).querySelectorAll('button')].find(b=>b.textContent.includes('$texto')).scrollIntoView({block:'center'})" | Out-Null
  invokeOrca -arguments @('click', '--page', $pageId, '--selector', "xpath=//article[@id='conflicto-$idActual']//button[contains(.,'$texto')]") | Out-Null
}
try {
  invokeOrca -arguments @('viewport', '--page', $pageId, '--width', '393', '--height', '851', '--mobile') | Out-Null
  invokeOrca -arguments @('wait', '--page', $pageId, '--selector', 'h1') | Out-Null
  ejecutar @'
(async () => {
  if (!document.body.textContent.includes('Guardado en este dispositivo')) throw new Error('No usar un espacio compartido');
  let f=document.querySelector('h1')[Object.keys(document.querySelector('h1')).find(k=>k.startsWith('__reactFiber'))];
  while(f&&!f.memoizedProps?.value?.base)f=f.return;
  const base=f.memoizedProps.value.base;
  const {version}=await import('/src/data/base.ts'); const {guardarConflicto}=await import('/src/data/conflictos.ts');
  const id='qa-conf-'+Date.now(); const photoId=crypto.randomUUID();
  const canvas=document.createElement('canvas');canvas.width=20;canvas.height=20;canvas.getContext('2d').fillRect(0,0,20,20);
  await base.fotos.insert({id:photoId,datos:canvas.toDataURL('image/jpeg'),subida:false});
  const plantilla=JSON.parse((await base.registros.findOne('catalogo:harina').exec()).contenido);
  const datos={...plantilla,id,nombre:'QA Conflicto',codigo:undefined,fotoId:photoId,precios:[{precio:25,fecha:'2026-12-13'}]};
  const local={id:'catalogo:'+id,contenido:JSON.stringify(datos),creado_por:'local',...version('local')};
  const remoto={...local,...version('local'),contenido:JSON.stringify({...datos,archivado:true,precios:[{precio:90,fecha:'2026-12-13'}]})};
  await base.registros.insert(remoto);const conflictoId=await guardarConflicto(base.conflictos,local,remoto,'archivoDuranteEdicion');
  sessionStorage.setItem('qa-conflictos',JSON.stringify({id,photoId,conflictoId,plantilla}));
  window.qaBase=base;
  window.qaConfActual=conflictoId;
  return 'Comparación sintética guardada';
})()
'@ | Out-Null
  invokeOrca -arguments @('wait', '--page', $pageId, '--text', 'Borradores en conflicto:') | Out-Null
  invokeOrca -arguments @('click', '--page', $pageId, '--selector', 'a[href*=conflictos]') | Out-Null
  pulsar 'Revisar aplicación de mi versión'
  pulsar 'Cancelar resolución'
  ejecutar "if(!document.activeElement.textContent.includes('Revisar aplicación'))throw new Error('Foco perdido al cancelar');'Cancelación sin mutación'" | Out-Null
  invokeOrca -arguments @('reload', '--page', $pageId) | Out-Null
  invokeOrca -arguments @('wait', '--page', $pageId, '--text', 'QA Conflicto') | Out-Null
  ejecutar @'
(async()=>{
  let f=document.querySelector('h1')[Object.keys(document.querySelector('h1')).find(k=>k.startsWith('__reactFiber'))];while(f&&!f.memoizedProps?.value?.base)f=f.return;window.qaBase=f.memoizedProps.value.base;
  const q=JSON.parse(sessionStorage.getItem('qa-conflictos'));window.qaConfActual=q.conflictoId;const c=await qaBase.conflictos.findOne(q.conflictoId).exec();
  if(JSON.parse(JSON.parse(c.local).contenido).precios[0].precio!==25||JSON.parse(JSON.parse(c.remoto).contenido).precios[0].precio!==90)throw new Error('Se perdió una versión al recargar');
  return 'Recarga durable';
})()
'@ | Out-Null
  pulsar 'Revisar aplicación de mi versión'
  ejecutar @'
(async()=>{const q=JSON.parse(sessionStorage.getItem('qa-conflictos'));const {version}=await import('/src/data/base.ts');await(await qaBase.registros.findOne('catalogo:'+q.id).exec()).incrementalModify(r=>({...r,...version('local',r.editado),contenido:JSON.stringify({...JSON.parse(r.contenido),precios:[{precio:95,fecha:'2026-12-13'}]})}));return 'Edición concurrente simulada';})()
'@ | Out-Null
  pulsar 'Aplicar mi versión al archivo'
  invokeOrca -arguments @('wait', '--page', $pageId, '--text', 'comparación actualizada') | Out-Null
  ejecutar @'
(async()=>{const q=JSON.parse(sessionStorage.getItem('qa-conflictos'));const c=await qaBase.conflictos.findOne(q.conflictoId).exec();if(JSON.parse(JSON.parse(c.remoto).contenido).precios[0].precio!==95||JSON.parse(c.historial).length!==1)throw new Error('No se conservó el conflicto repetido');return 'Conflicto actualizado';})()
'@ | Out-Null
  pulsar 'Revisar aplicación de mi versión'
  pulsar 'Aplicar mi versión al archivo'
  invokeOrca -arguments @('wait', '--page', $pageId, '--text', 'Resolución confirmada.') | Out-Null
  ejecutar @'
(async()=>{const q=JSON.parse(sessionStorage.getItem('qa-conflictos'));const d=JSON.parse((await qaBase.registros.findOne('catalogo:'+q.id).exec()).contenido);if(!d.archivado||d.precios.length!==1||d.precios[0].precio!==25)throw new Error('Aplicación mezcló compras o reactivó');if(document.activeElement.tagName!=='H1')throw new Error('Foco perdido al resolver');if(!await qaBase.fotos.findOne(q.photoId).exec())throw new Error('Foto perdida');return 'Archivo aplicado sin mezcla';})()
'@ | Out-Null
  invokeOrca -arguments @('check', '--page', $pageId, '--selector', 'input[type=checkbox]') | Out-Null
  pulsar 'Descartar copias conservadas'
  pulsar 'Confirmar descarte'
  ejecutar @'
(async()=>{const q=JSON.parse(sessionStorage.getItem('qa-conflictos'));const c=await qaBase.conflictos.findOne(q.conflictoId).exec();if(c.estado!=='descartado'||c.local!=='null'||c.remoto!=='null'||c.historial!=='[]')throw new Error('No eliminó las copias descartadas');if(JSON.parse((await qaBase.registros.findOne('catalogo:'+q.id).exec()).contenido).precios[0].precio!==25)throw new Error('Descartar revirtió el archivo');return 'Descarte sin alterar la resolución';})()
'@ | Out-Null
  ejecutar @'
(async()=>{const q=JSON.parse(sessionStorage.getItem('qa-conflictos'));const {version}=await import('/src/data/base.ts');const {guardarConflicto}=await import('/src/data/conflictos.ts');const id='qa-baja-'+Date.now();const local={id:'catalogo:'+id,contenido:JSON.stringify({...q.plantilla,id,nombre:'QA Eliminado',codigo:undefined,fotoId:q.photoId,precios:[{precio:25,fecha:'2026-12-13'}]}),creado_por:'local',...version('local')};const remoto={...local,...version('local'),contenido:JSON.stringify({id,nombre:'QA Eliminado',bajaDefinitiva:true})};await qaBase.registros.insert(remoto);const recetaId='qa-receta-'+Date.now();const receta=JSON.parse((await qaBase.registros.find().exec()).find(r=>r.id.startsWith('receta:')).contenido);await qaBase.registros.insert({id:'receta:'+recetaId,contenido:JSON.stringify({...receta,id:recetaId,lineas:[{id:'linea',itemId:id,cantidad:5,unidad:'g'}]}),creado_por:'local',...version('local')});q.bajaId=id;q.recetaId=recetaId;q.bajaConflicto=await guardarConflicto(qaBase.conflictos,local,remoto,'bajaDuranteEdicion');window.qaConfActual=q.bajaConflicto;sessionStorage.setItem('qa-conflictos',JSON.stringify(q));return 'Baja con borrador sintético';})()
'@ | Out-Null
  invokeOrca -arguments @('wait', '--page', $pageId, '--text', 'QA Eliminado') | Out-Null
  pulsar 'Recuperar como nueva ficha'
  pulsar 'Cancelar resolución'
  pulsar 'Recuperar como nueva ficha'
  invokeOrca -arguments @('fill', '--page', $pageId, '--selector', 'article input', '--value', 'QA Recuperado') | Out-Null
  pulsar 'Guardar nueva ficha'
  ejecutar @'
(async()=>{const q=JSON.parse(sessionStorage.getItem('qa-conflictos'));const c=await qaBase.conflictos.findOne(q.bajaConflicto).exec();if(!/^[a-f0-9-]{36}$/.test(c.nuevoId)||c.nuevoId===q.bajaId)throw new Error('No generó UUID nuevo');const original=JSON.parse((await qaBase.registros.findOne('catalogo:'+q.bajaId).exec()).contenido);const nueva=JSON.parse((await qaBase.registros.findOne('catalogo:'+c.nuevoId).exec()).contenido);const receta=JSON.parse((await qaBase.registros.findOne('receta:'+q.recetaId).exec()).contenido);if(!original.bajaDefinitiva||nueva.archivado||nueva.nombre!=='QA Recuperado'||receta.lineas[0].itemId!==q.bajaId||nueva.fotoId!==q.photoId)throw new Error('Recuperación reactivó, reenlazó o perdió foto');return c.nuevoId;})()
'@ | Out-Null
  Write-Output 'Correcto: aviso visible, comparación durable, cancelación/foco, revisión repetida, aplicación sin mezcla, descarte y recuperación con otro UUID sin reenlazar recetas.'
} finally { invokeOrca -arguments @('tab', 'close', '--page', $pageId) | Out-Null }
