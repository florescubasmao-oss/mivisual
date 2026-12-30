'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const leer=f=>fs.readFileSync(path.resolve(__dirname,'..',f),'utf8');
const fuente=leer('js/programacion_descansos.js');
const vigente=leer('js/descansos_pendiente_vigente_v595.js');
const muestra=(id,extra={})=>({
  id,cuadrilla:'CUADRILLA DE PRUEBA '+id,sede:'PIURA',plataforma:'INSTALACIONES',
  fecha:'2027-01-01',solicitudCambio:'DESCANSO',estadoDia:'EN CAMPO',
  estadoValidacion:'PENDIENTE_JEFATURA',tipoRegistro:'CAMBIO_SUPERVISOR',...extra
});
function ambiente(perfil='JEFATURA'){
  const usuario={usuario:'PRUEBA',sede:'PIURA',perfil};
  const c=vm.createContext({console:{warn(){}},localStorage:{getItem:k=>usuario[k]||''},
    document:{querySelectorAll:()=>[]},setTimeout,clearTimeout});
  c.window=c;
  vm.runInContext(fuente,c);
  const js=s=>vm.runInContext(s,c);
  js('pd655Nombre=x=>x;pdAplicarNotificacionDescansosMenu=n=>window.total=n;'+
    'pdCargar=async function(d){PD_DATA=d};pdRenderGestion=function(){return PD_DATA.programacion.length}');
  js(vigente);
  return {c,js};
}
test('V664 conserva el nuevo mes y los últimos datos al volver desde otro período',async()=>{
  const {c,js}=ambiente();
  const diciembre={periodo:'2026-12',programacion:[]};
  const enero={periodo:'2027-01',programacion:[muestra('A')]};
  await c.pdCargar(diciembre);await c.pdCargar(enero);
  assert.equal(c.PD_DATA,enero);assert.equal(js('PD_DATA'),enero);assert.equal(c.total,1);
  assert.equal(c.pdRenderGestion(),1);
  await c.pdCargar(diciembre);
  assert.equal(c.PD_DATA,diciembre);assert.equal(c.total,0);
});
test('V664 el render directo usa los datos nuevos y descarta pendientes históricos resueltos',async()=>{
  const {c,js}=ambiente();
  await c.pdCargar({periodo:'2027-01',programacion:[]});
  const a=muestra('A'),b=muestra('B'),d=muestra('D');
  c.fresco={periodo:'2027-01',programacion:[a,b,d],historial:[
    {...a,estadoValidacion:'APLICADO'},a,{...b,estadoValidacion:'RECHAZADO'},b,d]};
  js('PD_DATA=fresco');
  assert.equal(c.pdRenderGestion(),1);assert.equal(c.total,1);
  assert.equal(c.PD_DATA.programacion[0].id,'D');
});
test('V664 la selección general coincide con las casillas, sin incluir solicitudes técnicas ni aprobadas',async()=>{
  const {c,js}=ambiente();
  const filas=[muestra('A'),muestra('B',{tipoRegistro:'PROGRAMACION_INICIAL'}),
    muestra('T',{tipoRegistro:'SOLICITUD_TECNICO',solicitudCambio:'2027-01-02'}),
    muestra('D',{estadoValidacion:'APLICADO'}),muestra('')];
  await c.pdCargar({periodo:'2027-01',programacion:filas});
  assert.equal(js('PD_PENDIENTES_SELECCIONADOS.size'),0);
  const visibles=filas.filter(x=>c.pdSolicitudCard(x).includes('class="pd-check-pendiente"'));
  assert.deepEqual(visibles.map(x=>x.id),['A','B']);
  c.pdSeleccionarTodosPendientes(true);
  assert.deepEqual(Array.from(js('PD_PENDIENTES_SELECCIONADOS')),['A','B']);
  assert.match(c.pdSolicitudCard(filas[2]),/pdValidarSolicitud/);
  c.pdSeleccionarTodosPendientes(false);
  assert.equal(js('PD_PENDIENTES_SELECCIONADOS.size'),0);
  assert.doesNotMatch(ambiente('SUPERVISOR').c.pdSolicitudCard(filas[0]),/pd-check-pendiente/);
});
test('V664 las selecciones no sobreviven a otro usuario, mes o registro desactualizado',()=>{
  const {c,js}=ambiente();
  const a=muestra('A'),b=muestra('B'),u=c.pdUser();
  const seleccion=()=>Array.from(js('PD_PENDIENTES_SELECCIONADOS'));
  c.pdSincronizarSeleccion(u,'2027-01',[a,b]);c.pdSeleccionarPendiente(a.id,true);c.pdSeleccionarPendiente(b.id,true);
  c.pdSincronizarSeleccion(u,'2027-01',[b]);assert.deepEqual(seleccion(),['B']);
  c.pdSincronizarSeleccion(u,'2026-12',[b]);assert.deepEqual(seleccion(),[]);
  c.pdSeleccionarPendiente(b.id,true);
  c.pdSincronizarSeleccion({...u,usuario:'OTRO'},'2026-12',[b]);assert.deepEqual(seleccion(),[]);
});
test('V664 el inicio carga ambos ajustes y conserva la recepción histórica de Actas',()=>{
  const html=leer('index.html'),loader=leer('js/modulos_loader.js');
  assert.match(html,/modulos_loader\.js\?v=[^"]*V664/);
  assert.match(html,/actas_recepcion_v343\.js\?v=[^"]*V663/);
  assert.match(loader,/programacion_descansos\.js\?v=\S+V664/);
  assert.match(loader,/descansos_pendiente_vigente_v595\.js\?v=\S+V664/);
});
