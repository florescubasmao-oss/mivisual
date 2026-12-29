const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const leer = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const auto = 'consultarDatosAutomaticosActa';
const win = 'buscarOrdenFinalizadaActaWinV517D';
const timeout = () => { throw new Error('La consulta tardó demasiado. Intente nuevamente.'); };
const datos = {sede:'SEDE DE PRUEBA', cuadrilla:'EQUIPO DE PRUEBA', fechaGestion:'2026-01-05',
  cliente:'EJEMPLO', dni:'00000000', tipoEjecucion:'INSTALACION', tipoPartida:'ALTA',
  encontradoMapa:true, encontradoProduccion:true};
const fila = {codigoOrden:'1000001', codigoPedido:'2000002', automaticos:datos};
const ok = {ok:true, automaticos:datos};
const pausa = () => new Promise(r => setImmediate(r));

function crearNodo() {
  return {value:'', children:[], disabled:false, innerText:'',
    get textContent(){return this.text;}, set textContent(v){this.text=v; this.children=[];},
    get innerHTML(){return this.text;}, set innerHTML(v){this.textContent=v;},
    addEventListener(evento, fn){this['on'+evento]=fn;},
    appendChild(hijo){this.children.push(hijo);}, setAttribute(k,v){this[k]=v;}};
}
function entorno(lectura, perfil='TECNICO', integrar=false){
  const campos={}, llamadas=[], timers=new Map();
  const sesion={usuario:'prueba', perfil, sede:datos.sede, cuadrilla:datos.cuadrilla};
  const pdf={name:'prueba.pdf'};
  function abrir(){
    for(const id of ['formActa','actaCodigoOrden','actaCodigoPedido','actaPdf','actaNumeroActa',
      'actaAutoEstado','actaAutoCliente','actaAutoDni','actaAutoFecha','actaAutoSede',
      'actaAutoCuadrilla','actaAutoTipoEjecucion','actaAutoTipoPartida']) campos[id]=crearNodo();
    campos.actaCodigoOrden.value=fila.codigoOrden;
    campos.actaCodigoPedido.value=fila.codigoPedido;
    campos.actaNumeroActa.value='000012';
    campos.actaPdf.files=[pdf];
  }
  abrir();
  const app=vm.createContext({
    localStorage:{getItem:k=>sesion[k]}, document:{readyState:'loading',head:crearNodo(),addEventListener(){},createElement:crearNodo,
      querySelectorAll:()=>[],documentElement:crearNodo(),
      getElementById:id=>campos[id]||null, querySelector:()=>null},
    setTimeout(fn,ms){if(ms===700) {queueMicrotask(fn);return 0;} timers.set(fn,ms);return fn;},
    clearTimeout:fn=>timers.delete(fn), setInterval(){},clearInterval(){},
    MutationObserver:class{observe(){}disconnect(){}},addEventListener(){},
    URL,URLSearchParams,AbortController,MI_VISUAL_API_URL:'https://example.invalid/',
    console:{log(){},warn(){}},fetch:async()=>{throw Error('No se permite tráfico real');},
    mv336ApiGet:async(_,p,config)=>{llamadas.push([p.accion,config.tiempoMs,p.usuario]);
      assert.equal(p.__forzar,undefined); return lectura(p,config);}
  });
  app.window=app;
  // El índice instala primero el optimizador. El módulo y el gancho se cargan al abrir Actas.
  const cargar=archivo=>vm.runInContext(leer(archivo),app,{filename:archivo});
  if(integrar){
    const indice=leer('index.html'), loader=leer('js/modulos_loader.js');
    for(const [,archivo] of indice.matchAll(/src="\.\/(js\/actas_(?:confirmacion_id|tecnico_resiliente|tecnico_apertura_rapida|ingreso_rapido|guardado_rapido|orden_campos|win_reciente)_[^?"]+)\?/g)) cargar(archivo);
    const gestion=loader.slice(loader.indexOf('actas: {'),loader.indexOf('entradas: ["mostrarGestionActas"]'));
    for(const [,archivo] of gestion.matchAll(/\.\/(js\/actas[^?]+)\?/g)){
      if(!/mantenimiento|motivos_observacion/.test(archivo)) cargar(archivo);
    }
    for(const [,archivo] of loader.matchAll(/tecnico\.push\("\.\/(js\/actas[^?]+)\?/g)) cargar(archivo);
  }else{
    cargar('js/actas_tecnico_resiliente_v543.js');
    cargar('js/actas.js');
  }
  app.mv339Antes_mostrarGestionActas();
  return {app,campos,abrir,sesion,llamadas,pdf,acciones:()=>llamadas.map(x=>x[0]),
    leer:()=>app.consultarDatosAutomaticosFormularioActa(),
    disparar(ms){for(const [fn,t] of timers)if(t===ms){timers.delete(fn);fn();}}};
}

test('la respuesta de 15 s se aprovecha en una sola lectura',async()=>{
  const e=entorno((p,c)=>p.accion===auto&&c.tiempoMs>=15000 ? ok : timeout());
  await e.leer();
  assert.equal(e.campos.actaAutoCliente.textContent,datos.cliente);
  assert.deepEqual(e.acciones(),[auto]);
});
test('input y blur no duplican la consulta ni la verificación de respaldo',async()=>{
  const e=entorno(async p=>{await pausa();return p.accion===auto?timeout():{ok:true,ordenes:[fila]};});
  e.app.programarConsultaDatosAutomaticosActa();
  const p=e.leer();e.disparar(450);
  await Promise.all([p,e.leer()]);
  assert.deepEqual(e.acciones(),[auto,win]);
  assert.equal(e.campos.actaAutoCuadrilla.textContent,datos.cuadrilla);
});
test('un fallo transitorio permite consultar otra vez sin enviar, reemplazar o perder el PDF',async()=>{
  let red=false;
  const e=entorno(()=>red?ok:timeout());
  await e.leer();
  const estado=e.campos.actaAutoEstado;
  assert.deepEqual(e.acciones(),[auto,win]);
  assert.match(estado.textContent,/consultar|demor/i);
  const btn=estado.children[0];
  assert.equal(btn.type,'button');
  assert.match(btn.textContent,/consultar/i);
  red=true;
  await btn.onclick();
  assert.equal(e.campos.actaAutoCliente.textContent,datos.cliente);
  assert.equal(e.campos.actaPdf.files[0],e.pdf);
  assert.equal(e.campos.actaNumeroActa.value,'000012');
  assert.deepEqual(e.acciones(),[auto,win,auto]);
  assert.equal(estado.children.length,0);
});
test('con orden y pedido se exige coincidencia de los dos en el respaldo',async()=>{
  for(const cambio of [{codigoPedido:'3000003'},{codigoOrden:'4000004'}]){
    const e=entorno(p=>p.accion===auto?timeout():{ok:true,ordenes:[{...fila,...cambio}]});
    await e.leer();
    assert.notEqual(e.campos.actaAutoCliente.textContent,datos.cliente);
  }
});
for (const [nombre,cambio] of [
  ['se borra el formulario',e=>{e.campos.actaCodigoOrden.value=e.campos.actaCodigoPedido.value='';e.leer();}],
  ['se cambia el pedido antes del debounce',e=>{e.campos.actaCodigoPedido.value='4000004';}],
  ['se abre otra ficha con los mismos códigos',e=>e.abrir()],
  ['cambia el usuario',e=>{e.sesion.usuario='otro';}],
  ['cambia el código cliente o DNI',e=>{e.campos.mv455Identificador.value='4000004';}]
]){
  test('descarta respuestas tardías si '+nombre,async()=>{
    let fin;
    const e=entorno(()=>new Promise(r=>{fin=r;}));
    e.campos.mv455Identificador=crearNodo();
    e.campos.mv455Identificador.value=fila.codigoPedido;
    const consulta=e.leer();cambio(e);fin(ok);await consulta;
    assert.notEqual(e.campos.actaAutoCliente.textContent,datos.cliente);
  });
}
test('si falla WIN después de cambiar de ficha no se muestra su error en la nueva',async()=>{
  let fin;
  const e=entorno(p=>p.accion===auto?timeout():new Promise((_,reject)=>{fin=reject;}));
  const consulta=e.leer();await pausa();e.abrir();
  e.campos.actaAutoEstado.textContent='NUEVO';
  fin(new Error('sin red'));await consulta;
  assert.equal(e.campos.actaAutoEstado.textContent,'NUEVO');
});
test('el formulario vacío no consulta y no usa la identidad de la sesión',async()=>{
  const e=entorno(()=>ok);
  e.app._actaAutomaticosBase=datos;
  e.campos.actaCodigoPedido.value=e.campos.actaCodigoOrden.value='';
  await e.leer();
  assert.deepEqual(e.acciones(),[]);
  assert.notEqual(e.campos.actaAutoCuadrilla.textContent,datos.cuadrilla);
});
test('un pedido con más de una orden no selecciona una al azar',async()=>{
  const e=entorno(p=>p.accion===auto ? {automaticos:{}} :
    {ordenes:[fila,{...fila,codigoOrden:'5000005'}]});
  e.campos.actaCodigoOrden.value='';
  await e.leer();
  assert.notEqual(e.campos.actaAutoCliente.textContent,datos.cliente);
  assert.match(e.campos.actaAutoEstado.textContent,/verifica/i);
});
test('el control V396 puede completar el campo de cliente después de fijar los códigos',async()=>{
  const e=entorno(async()=>{await pausa();return ok;});
  e.campos.mv455Identificador=crearNodo();
  const pendiente=e.leer();
  e.campos.mv455Identificador.value=fila.codigoPedido;
  await pendiente;
  assert.equal(e.campos.actaAutoCliente.textContent,datos.cliente);
});
test('se conserva la partida pendiente si la orden no tiene producción',async()=>{
  const e=entorno(()=>({automaticos:{...datos,tipoPartida:'',encontradoProduccion:false}}));
  await e.leer();
  assert.match(e.campos.actaAutoEstado.textContent,/partida queda pendiente/i);
  assert.deepEqual(e.acciones(),[auto]);
});
test('un bloqueo de permisos se respeta sin llamada secundaria',async()=>{
  const e=entorno(()=>{throw Error('La orden encontrada pertenece a otra cuadrilla.');});
  await e.leer();
  assert.match(e.campos.actaAutoEstado.textContent,/otra cuadrilla/);
  assert.deepEqual(e.acciones(),[auto]);
  assert.equal(e.campos.actaAutoEstado.children.length,0);
});
test('un acta observada conserva su información original solamente con los mismos códigos',async()=>{
  const e=entorno(()=>timeout(),'ALMACEN');
  e.app._actaAutomaticosBase={...datos,codigoOrdenOriginal:fila.codigoOrden,codigoPedidoOriginal:fila.codigoPedido};
  await e.leer();
  assert.equal(e.campos.actaAutoCliente.textContent,datos.cliente);
  assert.equal(e.llamadas[0][1],30000);
  e.campos.actaCodigoOrden.value='7000007';
  await e.leer();
  assert.notEqual(e.campos.actaAutoCliente.textContent,datos.cliente);
});
test('la ficha completa no se vuelve a consultar al perder el foco',async()=>{
  const e=entorno(()=>ok);
  await e.leer();await e.leer();
  assert.deepEqual(e.acciones(),[auto]);
  e.abrir();await e.leer();
  assert.deepEqual(e.acciones(),[auto,auto]);
});
test('datos vacíos y WIN sin coincidencia no se presentan como un error de red',async()=>{
  const e=entorno(p=>p.accion===auto?{automaticos:{encontradoMapa:false}}:{ordenes:[]});
  await e.leer();
  assert.match(e.campos.actaAutoEstado.textContent,/No se encontró la orden/);
  assert.equal(e.campos.actaAutoEstado.children.length,0);
});
test('la lectura forzada comparte peticiones en curso, nunca entre usuarios ni después de terminar',async()=>{
  const e=entorno(async()=>{await pausa();return ok;});
  const req={accion:auto,usuario:'a',codigoOrden:'1000001',__forzar:true};
  await Promise.all([e.app.apiActas(req),e.app.apiActas(req),e.app.apiActas({...req,usuario:'b'})]);
  await e.app.apiActas(req);
  assert.deepEqual(e.llamadas.map(x=>x[2]),['a','b','a']);
});
test('la capa de lectura deja pasar exactamente un envío explícito por la API vigente',async()=>{
  const e=entorno(()=>ok);
  const envios=[];
  e.app.fetch=async(url,o)=>{envios.push([o.method,JSON.parse(o.body).accion]);return {ok:true,text:async()=>'{"ok":true}'};};
  await e.app.apiActas({accion:'registrarActaEscaneada',usuario:'prueba'});
  assert.deepEqual(envios,[['POST','registrarActaEscaneada']]);
  assert.deepEqual(e.acciones(),[]);
});
test('el índice carga las versiones de Actas sin sustituir los controles de PDF y permisos',async()=>{
  assert.match(leer('index.html'),/modulos_loader\.js\?v=V659-ACTAS-GESTION/);
  assert.match(leer('index.html'),/actas_tecnico_resiliente_v543\.js\?v=V657-ACTAS/);
  assert.match(leer('js/modulos_loader.js'),/actas\.js\?v=V659-ACTAS-GESTION/);
  const e=entorno(p=>p.accion===auto?timeout():{ok:true,ordenes:[fila]},'TECNICO',true);
  assert.ok(e.app.MV396_CONTROL_ACTAS_OK && e.app.MV555_ACTAS_CONFIRMACION_OK);
  assert.ok(e.app.MV593_ACTAS_TECNICO_INICIO_RAPIDO_OK);
  await e.leer();
  assert.deepEqual(e.acciones(),[auto,win]);
  assert.equal(e.campos.actaAutoFecha.textContent,'05/01/2026');
});
test('el transporte GET cancela la espera, consulta WIN una vez y recupera la ficha',async()=>{
  const e=entorno(()=>timeout(),'TECNICO',true);
  vm.runInContext(leer('js/utilidades.js'),e.app);
  const solicitudes=[];
  e.app.fetch=async(url,opts)=>{
    const p=new URL(url).searchParams;
    solicitudes.push([opts.method,p.get('accion'),p.get('usuario')]);
    if(p.get('accion')===auto){
      return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>{
        const err=new Error('fin del plazo');err.name='AbortError';reject(err);
      }));
    }
    return {ok:true,text:async()=>JSON.stringify({ok:true,ordenes:[fila]})};
  };
  const primera=e.leer();
  e.disparar(25000);
  await primera;
  assert.deepEqual(solicitudes,[['GET',auto,'prueba'],['GET',win,'prueba']]);
  assert.equal(e.campos.actaAutoCliente.textContent,datos.cliente);
});
test('si ambos servicios demoran, dos toques sobre el mismo botón producen una sola lectura nueva',async()=>{
  let red=false;
  const e=entorno(async()=>{await pausa();return red?ok:timeout();});
  await e.leer();
  const btn=e.campos.actaAutoEstado.children[0];
  red=true;
  await Promise.all([btn.onclick(),btn.onclick()]);
  assert.deepEqual(e.acciones(),[auto,win,auto]);
  assert.equal(e.campos.actaAutoTipoPartida.textContent,'ALTA');
});
test('las respuestas de dos pedidos en orden inverso dejan el segundo pedido en pantalla',async()=>{
  let resolver;
  const e=entorno(p=>p.codigoPedido===fila.codigoPedido?new Promise(r=>{resolver=r;}):
    {automaticos:{...datos,cliente:'SEGUNDO'}});
  const primera=e.leer();
  e.campos.actaCodigoPedido.value='3000003';
  e.app.programarConsultaDatosAutomaticosActa();
  await e.leer();
  resolver(ok);await primera;
  assert.equal(e.campos.actaAutoCliente.textContent,'SEGUNDO');
  assert.deepEqual(e.acciones(),[auto,auto]);
});
