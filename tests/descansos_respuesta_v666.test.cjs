'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const leer = nombre => fs.readFileSync(path.resolve(__dirname,'..',nombre),'utf8');
const alertas = leer('js/descansos_alertas_consolidadas_v594.js');

function entorno(perfil='JEFATURA'){
  const usuario={usuario:'PRUEBA',perfil,sede:'SEDE DE PRUEBA',cuadrilla:''};
  const pendientes=['A','B','B'].map(idOrigen=>({idOrigen,estadoValidacion:'PENDIENTE_JEFATURA'}));
  const lista={
    ok:true,modulo:'PROGRAMACION_DESCANSOS',accion:'LISTAR',perfil,
    periodo:'2027-01',periodosConsulta:['2027-01','2026-12'],programacion:pendientes,
    historial:[{idOrigen:'A',estadoValidacion:'APROBADO'},...pendientes]
  };
  const llamadas=[],totales=[];
  const c={
    console, document:{getElementById:()=>null},
    pdUser:()=>({...usuario}),pdPeriodoActual:()=>'2027-01',
    pdPeriodosVista:()=>['2026-12','2027-01'],
    pdApi:async q=>{llamadas.push(q);return {...lista,programacion:[]};},
    pdEsRevisorDescansos:p=>['SUPERVISOR','JEFATURA'].includes(p),
    pdActualizarNotificacionesDescansosMenu:()=>{},
    pdAplicarNotificacionDescansosMenu:n=>totales.push(n),
    pdQuitarNotificacionDescansosMenu:()=>totales.push('oculto')
  };
  c.window=c;
  vm.runInNewContext(alertas,c);
  const contexto=respuesta=>({carga:{respuesta},usuarioVista:c.pdUser()});
  return {c,lista,usuario,llamadas,totales,contexto,actualizar:c.pdActualizarNotificacionesDescansosMenu};
}

for(const perfil of ['SUPERVISOR','JEFATURA']){
  test('V666 '+perfil+' reutiliza la lectura y cuenta una vez cada pendiente vigente',async()=>{
    const {lista,llamadas,totales,contexto,actualizar}=entorno(perfil);
    const original=JSON.stringify(lista);
    assert.equal(await actualizar(contexto(lista)),1);
    assert.deepEqual(llamadas,[]);
    assert.deepEqual(totales,[1]);
    assert.equal(JSON.stringify(lista),original);
  });
}
test('V666 el menú independiente pide datos actuales aunque exista una vista anterior',async()=>{
  const {c,lista,llamadas,totales,actualizar}=entorno();
  c.PD_DATA=lista;
  await actualizar();
  assert.deepEqual(totales,[0]);
  assert.equal(llamadas.length,1);
  assert.equal(llamadas[0].accion,'listarProgramacionDescansos');
  assert.equal(llamadas[0].usuario,'PRUEBA');
  assert.equal(llamadas[0].periodo,'2027-01');
  assert.deepEqual([...llamadas[0].periodos],['2026-12','2027-01']);
});
test('V666 con una copia previa espera el refresco compartido de la lista',async()=>{
  const {c,lista,llamadas,totales,contexto,actualizar}=entorno();
  c.PD_DATA={...lista,__mv534Cache:true,programacion:[]};
  let terminar;
  const pendiente=actualizar(contexto(new Promise(resolve=>{terminar=resolve;})));
  assert.deepEqual(totales,[]);
  terminar(lista);
  await pendiente;
  assert.deepEqual(llamadas,[]);
  assert.deepEqual(totales,[1]);
});
test('V666 si el rango no coincide, falta la respuesta o es un respaldo pide la lista habitual',async()=>{
  const {lista,llamadas,totales,contexto,actualizar}=entorno();
  for(const cambio of [
    {periodo:'2026-12'},{periodosConsulta:['2027-01']},{periodosConsulta:['2027-01','2027-02']},
    {periodosConsulta:undefined},{perfil:'SUPERVISOR'},{historial:null},{programacion:null},
    {ok:false},{accion:'GUARDAR'},{modulo:'OTRO'},{__mv534Cache:true},{__mv534Error:'Sin conexión'},null
  ]){
    llamadas.length=totales.length=0;
    await actualizar(contexto(cambio && {...lista,...cambio}));
    assert.deepEqual(totales,[0]);
    assert.deepEqual(llamadas.map(x=>x.accion),['listarProgramacionDescansos']);
  }
});
test('V666 no aplica una respuesta que llegó tras cambiar de usuario, perfil, sede o cuadrilla',async()=>{
  for(const campo of ['usuario','perfil','sede','cuadrilla']){
    const {usuario,lista,llamadas,totales,contexto,actualizar}=entorno();
    const previo=contexto(lista);
    const enCurso=actualizar(previo);
    usuario[campo]='OTRO';
    await enCurso;
    await actualizar(previo);
    assert.deepEqual(totales,[]);
    assert.deepEqual(llamadas,[]);
  }
});
test('V666 una consulta del menú pendiente al cerrar sesión no actualiza el contador',async()=>{
  const {usuario,totales,llamadas,actualizar}=entorno();
  const enCurso=actualizar();
  usuario.usuario='';
  await enCurso;
  assert.equal(llamadas.length,1);
  assert.deepEqual(totales,[]);
});
test('V666 un perfil sin revisión conserva oculto el contador',async()=>{
  const {lista,totales,llamadas,contexto,actualizar}=entorno('TECNICO');
  await actualizar(contexto(lista));
  assert.deepEqual(llamadas,[]);
  assert.deepEqual(totales,['oculto']);
});
test('V666 se actualizan las rutas de los módulos modificados y se conserva Actas',()=>{
  const html=leer('index.html'),loader=leer('js/modulos_loader.js');
  assert.match(html,/modulos_loader\.js\?v=[^"]*V666/);
  assert.match(html,/ajustes_perfiles_v345\.js\?v=[^"]*V666/);
  assert.match(loader,/programacion_descansos\.js\?v=\S+V666/);
  assert.match(loader,/descansos_alertas_consolidadas_v594\.js\?v=\S+V666/);
  assert.match(html,/V663/);
});
