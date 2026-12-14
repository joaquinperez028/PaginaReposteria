param([string]$baseUrl = 'http://127.0.0.1:5188')
$ErrorActionPreference = 'Stop'
if (([Uri]$baseUrl).Host -notin @('127.0.0.1', 'localhost')) { throw 'La prueba exige un origen local separado con datos de ejemplo.' }
function invokeOrca([string[]]$arguments) {
  $salida = & orca @arguments --json
  if ($LASTEXITCODE -ne 0) { throw ($salida -join "`n") }
  $respuesta = ($salida -join "`n") | ConvertFrom-Json
  if (-not $respuesta.ok) { throw ($respuesta.error | ConvertTo-Json -Compress) }
  return $respuesta.result
}
$pageId = (invokeOrca -arguments @('tab', 'create', '--url', "$baseUrl/#/ingredientes")).browserPageId
try {
  invokeOrca -arguments @('viewport', '--page', $pageId, '--width', '393', '--height', '851', '--mobile') | Out-Null
  invokeOrca -arguments @('wait', '--page', $pageId, '--selector', 'h1') | Out-Null
  $preparar = @'
(async () => {
  if (!document.body.textContent.includes('Guardado en este dispositivo')) throw new Error('La prueba no puede usar un espacio compartido');
  const h1 = document.querySelector('h1');
  let fiber = h1[Object.keys(h1).find(k => k.startsWith('__reactFiber'))];
  while (fiber && !fiber.memoizedProps?.value?.base) fiber = fiber.return;
  const base = fiber.memoizedProps.value.base;
  const { version } = await import('/src/data/base.ts');
  const { claveCodigo } = await import('/src/lib/codigo.ts');
  const cuerpo = '789' + Date.now().toString().slice(-9);
  const suma = [...cuerpo].reduce((n, d, i) => n + Number(d) * (i % 2 ? 3 : 1), 0);
  const codigo = cuerpo + ((10 - suma % 10) % 10);
  const viejoId = 'gtin-' + claveCodigo(codigo);
  const recetaId = 'qa-revision-' + codigo;
  const nombreAnterior = 'QA eliminado ' + codigo;
  await base.registros.insert({ id: 'catalogo:' + viejoId, contenido: JSON.stringify({id:viejoId,nombre:nombreAnterior,bajaDefinitiva:true}), creado_por:'local', ...version('local') });
  const ejemplo = JSON.parse((await base.registros.find().exec()).find(r => r.id.startsWith('receta:')).contenido);
  await base.registros.insert({ id:'receta:' + recetaId, contenido:JSON.stringify({...ejemplo,id:recetaId,nombre:'QA pendiente',lineas:[{id:'linea',itemId:viejoId,cantidad:17,unidad:'g',nota:'QA conservar'}]}), creado_por:'local',...version('local') });
  window.revisionPrueba = { base, codigo, viejoId, recetaId, nombreAnterior };
  const anterior = window.fetch.bind(window);
  window.fetch = (url, opciones) => String(url).startsWith('/api/producto?')
    ? Promise.resolve(new Response(JSON.stringify({resultados:[],fuentes:[{estado:'no-esta'}]}),{status:200,headers:{'Content-Type':'application/json'}})) : anterior(url,opciones);
  window.location.hash = '#/escanear?manual=1&demo=' + codigo;
  return codigo;
})()
'@
  invokeOrca -arguments @('eval', '--page', $pageId, '--expression', $preparar) | Out-Null
  invokeOrca -arguments @('wait', '--page', $pageId, '--selector', 'form input[name=nombre]') | Out-Null
  invokeOrca -arguments @('fill', '--page', $pageId, '--selector', 'form input[name=nombre]', '--value', 'QA GTIN recreado') | Out-Null
  invokeOrca -arguments @('click', '--page', $pageId, '--selector', 'form button[type=submit]') | Out-Null
  invokeOrca -arguments @('wait', '--page', $pageId, '--url', '/ingrediente/') | Out-Null
  $verificar = @'
(async () => {
  const p = window.revisionPrueba;
  const nuevoId = location.hash.split('/').at(-1);
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(nuevoId) || nuevoId === p.viejoId) throw new Error('El alta no generó otro UUID');
  const doc = await p.base.registros.findOne('catalogo:' + nuevoId).exec();
  if (!doc || JSON.parse(doc.contenido).codigo !== p.codigo || JSON.parse(doc.contenido).nombre !== 'QA GTIN recreado') throw new Error('Se anunció éxito sin persistir la ficha');
  const vieja = JSON.parse((await p.base.registros.findOne('catalogo:' + p.viejoId).exec()).contenido);
  const receta = JSON.parse((await p.base.registros.findOne('receta:' + p.recetaId).exec()).contenido);
  if (!vieja.bajaDefinitiva || receta.lineas[0].itemId !== p.viejoId || receta.lineas[0].nota !== 'QA conservar') throw new Error('Se reconectó o perdió el contexto anterior');
  p.nuevoId = nuevoId;
  location.hash = '#/escanear?manual=1&demo=' + p.codigo;
  return nuevoId;
})()
'@
  $nuevoId = (invokeOrca -arguments @('eval', '--page', $pageId, '--expression', $verificar)).result
  invokeOrca -arguments @('wait', '--page', $pageId, '--text', 'QA GTIN recreado') | Out-Null
  $reescanear = @'
(async () => {
  const p = window.revisionPrueba;
  if (document.querySelector('form input[name=nombre]')) throw new Error('El reescaneo intentó crear otro producto');
  if (![...document.querySelectorAll('a')].some(a => a.hash === '#/ingrediente/' + p.nuevoId)) throw new Error('El escáner no encontró la ficha persistida');
  const fichas = (await p.base.registros.find().exec()).filter(r => r.id.startsWith('catalogo:') && JSON.parse(r.contenido).codigo === p.codigo);
  if (fichas.length !== 1) throw new Error('El reescaneo duplicó el GTIN');
  location.hash = '#/receta/' + p.recetaId;
  return 'Reescaneo correcto';
})()
'@
  invokeOrca -arguments @('eval', '--page', $pageId, '--expression', $reescanear) | Out-Null
  invokeOrca -arguments @('wait', '--page', $pageId, '--text', 'Costeo incompleto') | Out-Null
  invokeOrca -arguments @('eval', '--page', $pageId, '--expression', "if(!document.body.textContent.includes(window.revisionPrueba.nombreAnterior))throw new Error('La receta perdió la identificación del ingrediente eliminado');'Receta anterior sigue pendiente'") | Out-Null
  Write-Output "Correcto: FormProducto guardó UUID $nuevoId; reescaneo encontró una sola ficha y la referencia anterior sigue pendiente."
} finally {
  invokeOrca -arguments @('tab', 'close', '--page', $pageId) | Out-Null
}
