'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const jefatura = 'JEFATURA ALMACEN';
function acta(n, extra={}) {
  return {id:'PRUEBA-'+n,numeroActa:String(n),codigoOrden:'O-'+n,codigoPedido:'P-'+n,
    sede:'CHICLAYO',estado:'PENDIENTE',resultadoAlmacen:'',resultadoJefatura:'',
    estadoEntregaFisica:'PENDIENTE',estadoVisibleTecnico:'PENDIENTE',version:1,
    linkActa:'https://example.invalid/'+n+'.pdf',...extra};
}
function entorno(actas,perfil=jefatura) {
  const sesion={usuario:'prueba',perfil,sede:'CHICLAYO'};
  const campos={actasLista:{},mv614Cantidad:{},mv614Ejecutar:{disabled:true}};
  const llamadas=[],avisos=[],confirmaciones=[],casillas=[];
  const control={aceptar:true,actuales:structuredClone(actas)};
  const app=vm.createContext({
    console:{log(){},warn(){}},
    localStorage:{getItem:k=>sesion[k]},
    document:{getElementById:id=>campos[id]||null,createElement:()=>({}),head:{appendChild(){}},
      querySelectorAll:q=>q==='.mv614-checkbox'?casillas:[],querySelector:()=>null,addEventListener(){}},
    setTimeout,clearTimeout,URL,URLSearchParams,AbortController,
    alert:m=>avisos.push(m),confirm:m=>{confirmaciones.push(m);return control.aceptar;},
    MI_VISUAL_API_URL:'https://example.invalid/',
    fetch:async(url,opts)=>{
      const p=JSON.parse(opts.body);
      llamadas.push(p);
      if(control.escribir)return control.escribir(p);
      return {ok:true,text:async()=>JSON.stringify({ok:true,id:p.id,resultado:'CORRECTO'})};
    },
    mv336ApiGet:async(_,p)=>{
      llamadas.push(p);
      if(control.leer)return control.leer(p);
      return {ok:true,perfil,actas:control.actuales};
    }
  });
  app.window=app;
  for(const archivo of ['actas','actas_api_resiliente_v392','actas_control_finalizadas_v396',
                        'actas_mantenimiento_v402','actas_motivos_observacion_v403']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/'+archivo+'.js'),'utf8'),app,{filename:archivo});
  }
  app._actasTodas=actas;
  app.cargarActas=async()=>{control.recargada=true;};
  app.renderActasFiltradas(actas,{});
  function marcar(a){
    const el={checked:true,dataset:{id:a.id}};
    casillas.push(el);
    app.cambioSeleccionLoteActasV614(el);
    return el;
  }
  return {app,sesion,campos,control,avisos,confirmaciones,marcar,llamadas,html:campos.actasLista.innerHTML,
    ejecutar:()=>app.confirmarLoteActasV614(),escrituras:()=>llamadas.filter(p=>p.accion==='validarActaEscaneada')};
}

test('Jefatura ve las casillas de las tres sedes, con y sin OK previo',()=>{
  const datos=['CHICLAYO','PIURA','TRUJILLO'].flatMap((sede,i)=>[
    acta(2*i,{sede}),acta(2*i+1,{sede,resultadoAlmacen:'CORRECTO'})]);
  const e=entorno(datos);
  assert.equal((e.html.match(/class="mv614-checkbox"/g)||[]).length,6);
  assert.equal((e.html.match(/Sin OK previo de Almacén/g)||[]).length,3);
  for(const texto of ['Finalizar correcto','Editar datos','Ver PDF','Observado','Confirmar entrega',
    'Seleccionar para OK','Validar OK seleccionadas'])assert.ok(e.html.includes(texto),texto);
  assert.equal(e.llamadas.length,0);
});
test('sin PDF, observadas, finalizadas o con estados desconocidos nunca entran al lote',()=>{
  const datos=[{linkActa:''},{linkActa:' '},{origenRegistro:'ALMACEN',linkActa:''},
    {resultadoAlmacen:'OBSERVADO'},{resultadoJefatura:'OBSERVADO',resultadoAlmacen:'CORRECTO'},
    {estadoVisibleTecnico:'OBSERVADO'},{estadoVisibleTecnico:'FINALIZADO'},{estado:'FINALIZADO'},
    {resultadoJefatura:'CORRECTO'},{estado:'OBSERVADO'},{resultadoAlmacen:'OTRO'},{id:''}].map((x,i)=>acta(i,x));
  const e=entorno(datos);
  assert.doesNotMatch(e.html,/mv614-checkbox/);
  for(const a of datos)assert.equal(e.marcar(a).checked,false);
  assert.equal(e.campos.mv614Ejecutar.disabled,true);
});
test('Almacén mantiene su primera validación, solo para su sede',async()=>{
  const datos=[acta(1),acta(2,{sede:'PIURA'}),acta(3,{resultadoAlmacen:'CORRECTO'})];
  const e=entorno(datos,'ALMACEN');
  assert.equal((e.html.match(/mv614-checkbox/g)||[]).length,1);
  datos.forEach(e.marcar);
  await e.ejecutar();
  assert.deepEqual(e.llamadas.map(p=>p.id),['PRUEBA-1']);
  assert.match(e.confirmaciones[0],/OK de Almacén/);
});
test('técnicos, supervisores y jefatura general no pueden validar lotes',async()=>{
  for(const perfil of ['TECNICO','SUPERVISOR','JEFATURA','ADMIN']){
    const a=acta(1),e=entorno([a],perfil);
    assert.doesNotMatch(e.html,/mv614-checkbox|mv614Ejecutar/);
    assert.equal(e.marcar(a).checked,false);
    await e.ejecutar();
    assert.deepEqual(e.llamadas,[]);
  }
});
test('el OK de las marcadas no confirma entrega física ni altera el resto',async()=>{
  const datos=[acta(1),acta(2,{resultadoAlmacen:'CORRECTO',estadoEntregaFisica:'ENTREGADA'}),acta(3)];
  const e=entorno(datos);e.marcar(datos[0]);e.marcar(datos[1]);
  assert.equal(e.campos.mv614Cantidad.textContent,'2 seleccionadas');
  await e.ejecutar();
  assert.match(e.confirmaciones[0],/1 sin OK previo de Almacén/);
  assert.deepEqual(e.llamadas.map(p=>p.accion),['listarActasEscaneadas','validarActaEscaneada','validarActaEscaneada']);
  assert.equal(e.llamadas[0].sede,'CHICLAYO');
  assert.equal(e.llamadas[0].estado,'PENDIENTE');
  assert.deepEqual(e.escrituras(),datos.slice(0,2).map(({id})=>({
    accion:'validarActaEscaneada',usuario:'prueba',id,resultado:'CORRECTO',motivoObservacion:''})));
  assert.equal(e.control.recargada,true);
  assert.equal(e.campos.mv614Ejecutar.disabled,true);
});
test('cancelar y desmarcar no ejecuta solicitudes',async()=>{
  const a=acta(1),e=entorno([a]);
  const c=e.marcar(a);e.control.aceptar=false;await e.ejecutar();
  e.app.limpiarSeleccionLoteActasV614();await e.ejecutar();
  assert.equal(c.checked,false);
  assert.equal(e.confirmaciones.length,1);
  assert.deepEqual(e.llamadas,[]);
});
test('máximo 40, sin aprobaciones duplicadas al pulsar dos veces',async()=>{
  const datos=Array.from({length:41},(_,i)=>acta(i,{sede:i%2?'TRUJILLO':'CHICLAYO'}));
  const e=entorno(datos);const marcadas=datos.map(e.marcar);
  assert.equal(marcadas[40].checked,false);
  assert.match(e.avisos[0],/40/);
  await Promise.all([e.ejecutar(),e.ejecutar()]);
  assert.equal(e.confirmaciones.length,1);
  assert.equal(e.llamadas[0].sede,undefined);
  assert.equal(e.escrituras().length,40);
  assert.equal(new Set(e.escrituras().map(p=>p.id)).size,40);
  assert.equal(e.llamadas.length,41);
});
test('una revisión concurrente, cambio de PDF o ID duplicado detiene el lote antes del primer envío',async()=>{
  for(const a of [[],[acta(2,{resultadoAlmacen:'OBSERVADO'})],[acta(2,{resultadoJefatura:'CORRECTO'})],
      [acta(2,{linkActa:'otro.pdf'})],[acta(2,{version:2})],[acta(2),acta(2)]]){
    const datos=[acta(1),acta(2)],e=entorno(datos);datos.forEach(e.marcar);
    e.control.actuales=[acta(1),...a];
    await e.ejecutar();
    assert.equal(e.escrituras().length,0);
    assert.match(e.avisos[0],/Cambió el acta/);
    assert.equal(e.campos.mv614Ejecutar.disabled,false);
  }
});
test('ante una lectura vencida o un cambio de perfil se conserva la selección sin enviar',async()=>{
  for(const cambio of [{__cacheVencida:true},{perfil:'ALMACEN'},{actas:null}]){
    const a=acta(1),e=entorno([a]);e.marcar(a);
    e.control.leer=async()=>({ok:true,actas:[a],...cambio});
    await e.ejecutar();
    assert.equal(e.escrituras().length,0);
    assert.match(e.avisos[0],/No se envió/);
    assert.equal(e.campos.mv614Cantidad.textContent,'1 seleccionada');
  }
});
test('al filtrar durante la comprobación no se aprueba una selección anterior',async()=>{
  const a=acta(1),e=entorno([a]);e.marcar(a);
  const envio=e.ejecutar();
  e.app.renderActasFiltradas([],{});
  await envio;
  assert.equal(e.escrituras().length,0);
});
test('un error en una de las actas se informa sin repetirla',async()=>{
  const datos=[acta(1),acta(2)],e=entorno(datos);datos.forEach(e.marcar);
  e.control.escribir=async p=>({ok:true,text:async()=>JSON.stringify(p.id===datos[0].id?
    {ok:false,error:'rechazada'}:{ok:true,id:p.id})});
  await e.ejecutar();
  assert.deepEqual(e.escrituras().map(p=>p.id),datos.map(a=>a.id));
  assert.match(e.avisos[0],/OK: 1. Errores: 1/);
});
