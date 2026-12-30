'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const leer=f=>fs.readFileSync(path.resolve(__dirname,'..',f),'utf8');
const antigua='P24 VISUAL SGI EQUIPO ANTERIOR';
const actual='P24 VISUAL SGI EQUIPO ACTUAL';
const piura={sede:'PIURA',cuadrilla:antigua,historica:true,pendientesFisicos:3};
const cuadrillas=[piura,{sede:'PIURA',cuadrilla:actual},{...piura,sede:'CHICLAYO'},{...piura,sede:'TRUJILLO'}];
const ok={estado:'VALIDA',numeroActa:'005',id:'A',sede:'PIURA',cuadrilla:antigua,historicaV663:true};
const resultado=(r=ok)=>({ok:true,sede:'PIURA',cuadrilla:antigua,resultados:[r]});
const nodo=()=>({innerHTML:'',textContent:'',value:'',dataset:{},disabled:false,focus(){},insertAdjacentHTML(){}});
function entorno(perfil='JEFATURA ALMACEN',validar=()=>resultado(),post=()=>({ok:true,idCargo:'PRUEBA',totalActas:1})){
  const sesion={usuario:'TEST',perfil,sede:perfil==='ALMACEN'?'PIURA':'TODAS'};
  const campos={}, eventos=[], avisos=[], confirmaciones=[];
  const input=nodo(),check=nodo(),state=nodo();
  const fila={dataset:{fila:'1'},querySelector:q=>q.includes('checkbox')?check:q.includes('input')?input:state};
  const app=vm.createContext({
    localStorage:{getItem:k=>sesion[k]},console:{log(){}},setTimeout,clearTimeout,
    alert:s=>avisos.push(s),confirm:s=>{confirmaciones.push(s);return true;},
    document:{getElementById:k=>campos[k]||null,querySelectorAll:q=>q==='#ra343Lista .ra343-row'?[fila]:[]},
    mostrarPantalla:html=>{for(const [,k] of html.matchAll(/ id="([^"]+)"/g))campos[k]=nodo();},
    usuarioActualActas:()=>({...sesion}),estiloActas:()=>'',esAlmacenActas:p=>p==='ALMACEN',
    esJefaturaAlmacenActas:p=>p==='JEFATURA ALMACEN',
    apiActas:async q=>{
      eventos.push(q);
      switch(q.accion){
        case 'listarCuadrillasActasFaltantes':return {ok:true,cuadrillas};
        case 'validarRecepcionMasivaActas':return validar(q);
        case 'confirmarRecepcionMasivaActas':return post(q);
        case 'verificarCargoActasV399':return {confirmado:true,cargo:{idCargo:'CONFIRMADO',totalActas:1}};
        default:throw Error('Solicitud inesperada');
      }
    }
  });
  app.window=app;
  vm.runInContext(leer('js/actas_recepcion_v343.js'),app);
  function elegir(sede='PIURA',c=antigua){
    campos.cargoActasSede.value=sede;
    app.actualizarCuadrillasRecepcionActas();
    campos.cargoActasCuadrilla.value=c;
    input.value='005';
    return app.ra343ValidarAhora();
  }
  return {app,sesion,campos,eventos,avisos,confirmaciones,input,check,elegir,abrir:()=>app.mostrarRecepcionMasivaActas(),confirmar:()=>app.confirmarRecepcionMasivaActasFrontend(campos.ra343Confirmar)};
}
test('V663 muestra las dos identidades de un mismo código, separadas por sede y grupo',async()=>{
  assert.match(leer('index.html'),/actas_recepcion_v343\.js\?v=[^"]+V663/);
  const e=entorno();await e.abrir();await e.elegir();
  assert.equal(e.eventos[0].recepcionV663,'1');
  assert.equal(e.eventos[0].__forzar,true);
  const html=e.campos.cargoActasCuadrilla.innerHTML;
  assert.match(html,/Activas.*EQUIPO ACTUAL.*Históricas.*EQUIPO ANTERIOR/);
  assert.equal((html.match(/value="P24/g)||[]).length,2);
  assert.match(e.campos.ra663Detalle.textContent,/PIURA.*EQUIPO ANTERIOR.*3/);
  assert.equal(e.eventos.length,2);
});
test('V663 el formulario conserva la sede de Almacén y excluye otros perfiles',async()=>{
  const e=entorno('ALMACEN');await e.abrir();
  assert.equal(e.campos.cargoActasSede.disabled,true);
  assert.equal(e.app._cuadrillasRecepcionActas.length,2);
  await e.elegir('TRUJILLO');assert.equal(e.eventos.length,1);
  for(const perfil of ['TECNICO','SUPERVISOR']){
    const otro=entorno(perfil);await otro.abrir();assert.equal(otro.eventos.length,0);
  }
});
test('V663 la recepción histórica valida y confirma exactamente una vez con sede, nombre, números e ID',async()=>{
  const e=entorno();await e.abrir();await e.elegir();
  await e.app.ra343ValidarAhora(true);
  await Promise.all([e.confirmar(),e.confirmar()]);
  assert.equal(e.eventos.length,3);
  for(const q of e.eventos.slice(1)){
    assert.equal(q.sede,'PIURA');assert.equal(q.cuadrilla,antigua);assert.equal(q.numerosActa,'005');assert.equal(q.recepcionV663,'HISTORICA');
  }
  assert.equal(e.eventos[1].__forzar,true);
  assert.deepEqual(Array.from(e.eventos[2].idsRecepcionV663),['A']);
  assert.match(e.confirmaciones[0],/PIURA.*\nP24 VISUAL SGI EQUIPO ANTERIOR/);
  assert.equal(e.campos.ra343Confirmar.disabled,true);
});
test('V663 los cambios de sede, sesión o número impiden usar la respuesta anterior',async()=>{
  for(const cambio of ['sede','sesion','numero']){
    let resolver;
    const e=entorno('JEFATURA ALMACEN',()=>new Promise(r=>{resolver=r;}));
    await e.abrir();const espera=e.elegir();
    if(cambio==='sede'){e.campos.cargoActasSede.value='TRUJILLO';e.app.actualizarCuadrillasRecepcionActas();}
    if(cambio==='sesion')e.sesion.usuario='CAMBIO';
    if(cambio==='numero')e.input.value='123';
    resolver(resultado());await espera;await e.confirmar();
    assert.equal(e.eventos.length,2);
  }
});
test('V663 rechaza respuestas sin identidad, de otra sede o cuadrilla, duplicados y fecha pendiente',async()=>{
  for(const datos of [{id:''},{sede:'CHICLAYO'},{cuadrilla:actual},{historicaV663:false},{estado:'FECHA_PENDIENTE'},{estado:'YA_ENTREGADA'},{estado:'DUPLICADA'}]){
    const e=entorno('JEFATURA ALMACEN',()=>resultado({...ok,...datos}));
    await e.abrir();await e.elegir();await e.confirmar();assert.equal(e.eventos.length,2);
    assert.ok(e.check.disabled);
  }
});
test('V663 las activas siguen por la validación habitual sin marcarse como históricas',async()=>{
  const e=entorno('ALMACEN',()=>({ok:true,resultados:[{estado:'VALIDA',id:'B'}]}));
  await e.abrir();await e.elegir('PIURA',actual);await e.confirmar();
  assert.equal(e.eventos.length,3);
  for(const q of e.eventos.slice(1)){
    assert.equal(q.cuadrilla,actual);assert.equal(q.recepcionV663,undefined);assert.equal(q.idsRecepcionV663,undefined);
  }
});
test('V663 un envío incierto solo verifica el cargo por su solicitud',async()=>{
  const e=entorno('ALMACEN',undefined,()=>{throw Error('sin respuesta');});
  await e.abrir();await e.elegir();await e.confirmar();
  assert.equal(e.eventos.length,4);
  assert.equal(e.eventos[3].accion,'verificarCargoActasV399');
  assert.equal(e.eventos[2].solicitudId,e.eventos[3].solicitudId);
  assert.match(e.campos.ra343Mensaje.innerHTML,/CONFIRMADO/);
});
