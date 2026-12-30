'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const perfil = 'JEFATURA ALMACEN';
const pausa = () => new Promise(resolve=>setImmediate(resolve));
const fila = {id:'TEST', estado:'PENDIENTE', sede:'PIURA', linkActa:'https://example.invalid/a.pdf'};
const listado = (actas=[fila]) => ({ok:true,perfil,registros:actas.length,actas,
  resumen:{general:{escaneadas:actas.length},sedes:[],cuadrillas:[]}});
const solicitud = {accion:'cargarGestionActas',usuario:'prueba',estado:'PENDIENTE'};
function nodo(){
  const attrs=new Set(), panel={open:false}, body={};
  return {dataset:{},innerHTML:'',setAttribute:k=>attrs.add(k),hasAttribute:k=>attrs.has(k),
    removeAttribute:k=>attrs.delete(k),querySelector:q=>q==='details'?panel:body};
}
function entorno(leer,rol=perfil){
  const campos={}, llamadas=[], avisos=[], timers=new Map(), memoria=new Map();
  const sesion={usuario:'prueba',perfil:rol,sede:'PIURA'};
  const app=vm.createContext({
    URL,URLSearchParams,AbortController,MI_VISUAL_API_URL:'https://example.invalid/',
    localStorage:{getItem:k=>sesion[k]},
    sessionStorage:{getItem:k=>memoria.get(k),setItem:(k,v)=>memoria.set(k,v)},
    console:{log(){},warn(){}},alert:m=>avisos.push(m),
    document:{readyState:'loading',getElementById:id=>campos[id]||null,
      querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}},
    setTimeout(fn,ms){if(ms===550)queueMicrotask(fn);else timers.set(fn,ms);return fn;},
    clearTimeout:fn=>timers.delete(fn),
    fetch:async(url,opts)=>{
      const q=Object.fromEntries(new URL(url).searchParams);
      llamadas.push({q,ms:[...timers.values()].at(-1),metodo:opts.method});
      assert.equal(opts.method,'GET');
      const data=await leer(q,opts.signal);
      return {ok:true,text:async()=>JSON.stringify(data)};
    }
  });
  app.window=app;
  for(const nombre of ['utilidades','actas','actas_api_resiliente_v392','actas_descarga_periodo_v480']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/'+nombre+'.js'),'utf8'),app,{filename:nombre});
  }
  app.mostrarPantalla=html=>{
    for(const [,id] of html.matchAll(/ id="([^"]+)"/g))campos[id]=nodo();
    if(campos.actasGestionJefatura)campos.actasGestionJefatura.dataset.vista=html.match(/data-vista="([^"]+)"/)[1];
  };
  return {app,campos,sesion,avisos,llamadas,memoria,
    abrir:async()=>{app.mostrarGestionActas();await pausa();},
    alternar:()=>app.cargarActas({cambiarVista:true,forzar:true}),
    disparar(ms){for(const [fn,t] of timers)if(t===ms){timers.delete(fn);fn();}}};
}

test('una sola lectura supera 30 s, informa la espera y acepta una respuesta a los 47 s',async()=>{
  let resolver;
  const e=entorno((q,signal)=>new Promise((resolve,reject)=>{
    resolver=resolve;
    signal.addEventListener('abort',()=>reject(signal.reason));
  }));
  await e.abrir();
  assert.equal(e.campos.actasActualizarVista.disabled,true);
  assert.equal(e.campos.actasCambiarVista.disabled,true);
  e.disparar(10000);
  assert.match(e.campos.actasLista.innerHTML,/sigue en curso/);
  await e.app.cargarActas({forzar:true});
  const doble=e.app.apiActas({...solicitud,__forzar:true});
  assert.deepEqual(e.llamadas,[{q:solicitud,ms:90000,metodo:'GET'}]);
  e.disparar(30000);
  resolver(listado());
  await doble;
  await pausa();
  assert.match(e.campos.actasLista.innerHTML,/mv614-checkbox/);
  assert.equal(e.campos.actasActualizarVista.disabled,false);
  assert.equal(e.campos.actasCambiarVista.disabled,false);
  assert.equal(e.memoria.size,0);
  assert.equal(e.llamadas.length,1);
});

test('pendientes conserva observadas y faltantes, separa finalizadas y bloquea el CSV parcial',async()=>{
  const filas=[fila,{...fila,id:'OBS',resultadoAlmacen:'OBSERVADO'},
    {...fila,id:'FAL',origenRegistro:'ALMACEN',linkActa:''},{...fila,id:'FIN',estado:'FINALIZADO'}];
  const e=entorno(()=>listado(filas));
  await e.abrir();
  assert.deepEqual(Array.from(e.app._actasTodas,a=>a.id),['TEST','OBS','FAL']);
  assert.equal((e.campos.actasLista.innerHTML.match(/class="mv614-checkbox"/g)||[]).length,1);
  e.app.mv480DescargarActasPeriodo();
  assert.match(e.avisos.pop(),/Ver todas las actas/);
  await e.alternar();
  assert.equal(e.app._actasTodas.length,4);
  assert.match(e.campos.actasResumen.innerHTML,/Finalizadas/);
  assert.equal(e.campos.actasGestionJefatura.dataset.vista,'todas');
  await e.alternar();
  assert.equal(e.app._actasTodas.length,3);
  assert.deepEqual(e.llamadas.map(x=>x.q.estado),['PENDIENTE',undefined,'PENDIENTE']);
});

test('el historial de cargos solo consulta al abrir y permanece abierto',async()=>{
  const e=entorno(q=>q.accion==='listarCargosActas'?{ok:true,cargos:[]}:listado());
  await e.abrir();
  const cont=e.campos.actasCargosHistorial,panel=cont.querySelector('details');
  panel.ontoggle();
  assert.equal(e.llamadas.length,1);
  panel.open=true; panel.ontoggle();
  await pausa();
  assert.equal(panel.ontoggle,null);
  assert.match(cont.innerHTML,/open><summary>/);
  assert.deepEqual(e.llamadas.map(x=>x.q.accion),['cargarGestionActas','listarCargosActas']);
});

test('al agotar el plazo permite reintento manual en la misma vista sin repetir la consulta',async()=>{
  let falla=true;
  const e=entorno((q,signal)=>falla?new Promise((_,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason));
  }):listado([]));
  await e.abrir();
  e.disparar(90000);
  await pausa();
  assert.equal(e.llamadas.length,1);
  assert.match(e.campos.actasLista.innerHTML,/Reintentar/);
  assert.equal(e.campos.actasCambiarVista.disabled,false);
  assert.equal(e.campos.actasFiltros.hidden,true);
  falla=false;
  await e.app.cargarActas({forzar:true});
  assert.deepEqual(e.llamadas.map(x=>x.q),[solicitud,solicitud]);
  assert.match(e.campos.actasLista.innerHTML,/No hay actas pendientes/);
});

test('un error del historial permite volver directamente a pendientes sin exportar datos parciales',async()=>{
  const e=entorno(q=>q.estado?listado():{ok:false,error:'La consulta tardó demasiado.'});
  await e.abrir();
  await e.alternar();
  assert.match(e.campos.actasLista.innerHTML,/volver a las pendientes/);
  assert.equal(e.app._actasTodas,null);
  e.app.mv480DescargarActasPeriodo();
  assert.match(e.avisos.pop(),/mes completo/);
  await e.alternar();
  assert.equal(e.app._actasTodas.length,1);
  assert.equal(e.llamadas.length,3);
});

test('una lectura inválida o denegada no reutiliza datos de una carga previa',async()=>{
  let respuesta=listado();
  const e=entorno(()=>respuesta);
  await e.abrir();
  for(respuesta of [{ok:false,error:'Acceso denegado'},{ok:true},{...listado(),registros:2},
      {...listado(),perfil:'TECNICO'},{...listado(),__cacheVencida:true}]){
    await e.app.cargarActas({forzar:true});
    assert.equal(e.app._actasTodas,null);
    assert.match(e.campos.actasLista.innerHTML,/Reintentar/);
  }
});

test('descarta respuestas que llegan después de un cambio de pantalla, usuario o datos',async()=>{
  for(const cambio of ['pantalla','usuario','datos']){
    let resolver;
    const e=entorno(()=>new Promise(r=>{resolver=r;}));
    await e.abrir();
    if(cambio==='pantalla')e.campos.actasLista=nodo();
    if(cambio==='usuario')e.sesion.usuario='otra-sesion';
    if(cambio==='datos')e.app.limpiarCacheActas();
    resolver(listado());
    await pausa();
    assert.equal(e.app._actasTodas,null);
    assert.doesNotMatch(e.campos.actasLista.innerHTML,/mv614-checkbox/);
    if(cambio==='datos'){
      assert.match(e.campos.actasLista.innerHTML,/actualizaron las actas/);
      assert.equal(e.llamadas.length,2);
      resolver(listado());
      await pausa();
      assert.equal(e.app._actasTodas[0].id,'TEST');
    }
  }
});

test('cada ámbito usa su propia memoria y la vista de otro perfil mantiene la consulta anterior',async()=>{
  const e=entorno(q=>listado(q.estado?[fila]:[fila,{...fila,id:'FIN',estado:'FINALIZADO'}]));
  await e.abrir();
  await e.app.cargarActas();
  const todo=await e.app.apiActas({accion:solicitud.accion,usuario:solicitud.usuario});
  assert.equal(todo.actas.length,2);
  await e.app.cargarActas();
  assert.equal(e.app._actasTodas.length,1);
  assert.equal(e.llamadas.length,2);
  e.sesion.sede='TRUJILLO';
  await e.app.cargarActas();
  assert.equal(e.llamadas.length,3);
  const otro=entorno(()=>({...listado([]),perfil:'SUPERVISOR'}),'SUPERVISOR');
  await otro.abrir();
  assert.equal(otro.campos.actasGestionJefatura,undefined);
  assert.deepEqual(otro.llamadas,[{q:{accion:solicitud.accion,usuario:'prueba'},ms:30000,metodo:'GET'}]);
});

test('V662 conserva Todas las actas y renueva solo la lectura si una validación termina en paralelo',async()=>{
  const respuestas=[];
  const e=entorno(q=>q.estado?listado():new Promise(resolve=>respuestas.push(resolve)));
  await e.abrir();
  const abierta=e.alternar();
  await pausa();
  e.app.limpiarCacheActas();
  respuestas.shift()(listado([{...fila,id:'ANTERIOR'}]));
  await pausa();
  assert.equal(respuestas.length,1);
  assert.equal(e.campos.actasGestionJefatura.dataset.vista,'todas');
  assert.equal(e.campos.actasGestionJefatura.hasAttribute('aria-busy'),true);
  assert.equal(e.campos.actasActualizarVista.disabled,true);
  assert.equal(e.app._actasTodas,null);
  assert.doesNotMatch(e.campos.actasLista.innerHTML,/ANTERIOR|Cambió la sesión|Reintentar/);
  e.app.mv480DescargarActasPeriodo();
  assert.match(e.avisos.pop(),/mes completo/);
  await e.app.cargarActas({forzar:true});
  assert.equal(e.llamadas.length,3);
  respuestas.shift()(listado([{...fila,id:'ACTUAL',estado:'FINALIZADO'}]));
  await abierta;
  assert.deepEqual(Array.from(e.app._actasTodas,x=>x.id),['ACTUAL']);
  assert.equal(e.campos.actasActualizarVista.disabled,false);
  assert.equal(e.campos.actasGestionJefatura.hasAttribute('aria-busy'),false);
  assert.deepEqual(e.llamadas.map(x=>x.q.estado),['PENDIENTE',undefined,undefined]);
  assert.ok(e.llamadas.every(x=>x.metodo==='GET'&&x.q.accion==='cargarGestionActas'));
});

test('V662 agrupa varias actualizaciones y conserva el filtro de pendientes',async()=>{
  let cerrar;
  const e=entorno(q=>cerrar?listado([{...fila,id:'NUEVA'},{...fila,id:'CERRADA',estado:'FINALIZADO'}]):new Promise(r=>{cerrar=r;}));
  await e.abrir();
  e.app.limpiarCacheActas();
  e.app.limpiarCacheActas();
  cerrar(listado());
  await pausa();
  assert.deepEqual(e.llamadas.map(x=>x.q),[solicitud,solicitud]);
  assert.deepEqual(Array.from(e.app._actasTodas,x=>x.id),['NUEVA']);
  assert.equal(e.campos.actasGestionJefatura.dataset.vista,'pendientes');
  assert.equal(e.campos.actasFiltros.hidden,false);
});

test('V662 dos invalidaciones sucesivas no crean un ciclo ni exponen datos parciales',async()=>{
  let cambios=2;
  const e=entorno(()=>{
    if(cambios-->0)e.app.limpiarCacheActas();
    return listado();
  });
  await e.abrir();
  assert.equal(e.llamadas.length,2);
  assert.equal(e.app._actasTodas,null);
  assert.equal(e.campos.actasFiltros.hidden,true);
  assert.match(e.campos.actasLista.innerHTML,/Reintentar/);
  assert.doesNotMatch(e.campos.actasLista.innerHTML,/Cambió la sesión/);
  assert.equal(e.campos.actasActualizarVista.disabled,false);
  await e.app.cargarActas({forzar:true});
  assert.equal(e.llamadas.length,3);
  assert.equal(e.app._actasTodas[0].id,'TEST');
});

test('V662 cambiar usuario, perfil, sede o pantalla cancela la recuperación aunque cambien los datos',async()=>{
  for(const clave of ['usuario','perfil','sede','cuadrilla','nivel','estado','pantalla']){
    let resolver;
    const e=entorno(()=>new Promise(r=>{resolver=r;}));
    await e.abrir();
    e.app.limpiarCacheActas();
    if(clave==='pantalla')e.campos.actasLista=nodo();
    else e.sesion[clave]='OTRO';
    resolver(listado());
    await pausa();
    assert.equal(e.llamadas.length,1,clave);
    assert.equal(e.app._actasTodas,null,clave);
    assert.doesNotMatch(e.campos.actasLista.innerHTML,/mv614-checkbox/);
  }
});

test('V662 una respuesta incompleta o denegada no se reintenta aunque se actualicen actas',async()=>{
  for(const datos of [{ok:false,error:'Denegado'},{...listado(),registros:2},{...listado(),perfil:'TECNICO'},{...listado(),__cacheVencida:true}]){
    const e=entorno(()=>{e.app.limpiarCacheActas();return datos;});
    await e.abrir();
    assert.equal(e.llamadas.length,1);
    assert.equal(e.app._actasTodas,null);
    assert.match(e.campos.actasLista.innerHTML,/Reintentar/);
  }
});

test('V662 un control de lote que queda desactualizado se detiene sin volver a validar',async()=>{
  const e=entorno(()=>{e.app.limpiarCacheActas();return listado();});
  await assert.rejects(e.app.apiActas({accion:'listarActasEscaneadas',usuario:'prueba',estado:'PENDIENTE',__forzar:true}));
  assert.equal(e.llamadas.length,1);
  assert.equal(e.llamadas[0].metodo,'GET');
});

test('V662 conserva la nueva pantalla o sesión si cambia durante la segunda lectura',async()=>{
  for(const cambio of ['usuario','pantalla','vista']){
    const respuestas=[];
    const e=entorno(()=>new Promise(resolve=>respuestas.push(resolve)));
    await e.abrir();
    e.app.limpiarCacheActas();
    respuestas.shift()(listado());
    await pausa();
    assert.equal(respuestas.length,1);
    if(cambio==='usuario')e.sesion.usuario='otro';
    if(cambio==='pantalla')e.campos.actasLista=nodo();
    if(cambio==='vista')e.campos.actasGestionJefatura.dataset.vista='todas';
    e.campos.actasLista.innerHTML='Nueva pantalla';
    respuestas.shift()(listado());
    await pausa();
    assert.equal(e.app._actasTodas,null);
    assert.equal(e.llamadas.length,2);
    if(cambio==='usuario'){
      assert.match(e.campos.actasLista.innerHTML,/Cambió la sesión/);
      assert.equal(e.campos.actasGestionJefatura.hasAttribute('aria-busy'),false);
    }else assert.equal(e.campos.actasLista.innerHTML,'Nueva pantalla');
  }
});

test('V662 una lista que cambia justo antes de mostrarse se renueva incluso si estaba en memoria',async()=>{
  let version='PRIMERA';
  const e=entorno(()=>listado([{...fila,id:version}]));
  await e.abrir();
  assert.equal(e.app._actasTodas[0].id,'PRIMERA');
  version='ACTUAL';
  const lectura=e.app.cargarActas();
  e.app.limpiarCacheActas();
  await lectura;
  assert.equal(e.llamadas.length,2);
  assert.equal(e.app._actasTodas[0].id,'ACTUAL');
});

test('V662 si la segunda lectura pierde la conexión, no hay una tercera ni se muestra la anterior',async()=>{
  const e=entorno(()=>{
    if(e.llamadas.length>1)throw new Error('Sin conexión');
    e.app.limpiarCacheActas();
    return listado();
  });
  await e.abrir();
  assert.equal(e.llamadas.length,2);
  assert.equal(e.app._actasTodas,null);
  assert.equal(e.campos.actasFiltros.hidden,true);
  assert.equal(e.campos.actasCambiarVista.disabled,false);
  assert.match(e.campos.actasLista.innerHTML,/Sin conexión.*Reintentar/);
});
