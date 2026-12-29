'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const leer=archivo=>fs.readFileSync(path.join(__dirname,'..',archivo),'utf8');

function almacen(){
  const datos=new Map();
  return {getItem:k=>datos.get(k)??null,setItem:(k,v)=>datos.set(k,v),removeItem:k=>datos.delete(k)};
}
function entorno(responder,perfil='JEFATURA ALMACEN'){
  const localStorage=almacen(),sessionStorage=almacen(),llamadas=[];
  const barra={boton:null,querySelector:()=>barra.boton,prepend:b=>barra.boton=b};
  const ctx=vm.createContext({AbortController,localStorage,sessionStorage,setTimeout,clearTimeout,
    crypto:require('node:crypto').webcrypto,API_PERMISOS:'https://example.invalid/actas',
    document:{readyState:'complete',getElementById:id=>id==='pantalla'?{}:barra.boton,
      createElement:()=>({remove(){barra.boton=null;}}),querySelector:()=>barra},
    MutationObserver:class{observe(){}disconnect(){}},addEventListener(){},
    fetch:async(url,o)=>{
      assert.equal(url,'https://example.invalid/actas');
      assert.equal(o.method,'POST');
      const p=JSON.parse(o.body);
      assert.equal(p.accion,'actasTrujillo660');
      llamadas.push(p);
      return {ok:true,json:async()=>responder(p)};
    }});
  for(const [k,v] of Object.entries({usuario:'prueba',perfil,sede:'TODAS',nivel:'ZONA NORTE',estado:'ACTIVO'}))
    localStorage.setItem(k,v);
  ctx.window=ctx;
  vm.runInContext(leer('js/actas_trujillo_v660.js'),ctx);
  return {ctx,barra,llamadas,ingresar:()=>ctx.mv660IngresoActas('prueba','ejemplo')};
}
const aceptar=p=>({version:'V660',op:p.op,ok:true,sede:'TRUJILLO',sesion:p.op==='iniciar'?'prueba-local':undefined});

test('el servidor debe confirmar la sesión antes de mostrar la carga adicional',async()=>{
  const e=entorno(aceptar);
  assert.equal(e.barra.boton,null);
  await e.ingresar();
  assert.deepEqual(e.llamadas.map(p=>p.op),['disponible','iniciar']);
  assert.deepEqual(Object.keys(e.llamadas[0]).sort(),['accion','op','usuario']);
  assert.match(e.barra.boton.textContent,/Subir Acta PDF · Trujillo/);
  assert.equal(e.ctx.localStorage.getItem('perfil'),'JEFATURA ALMACEN');
  assert.equal(e.ctx.localStorage.getItem('sede'),'TODAS');
  assert.equal(e.ctx.localStorage.getItem('nivel'),'ZONA NORTE');
});
test('cuenta sin acceso o servicio anterior no habilitan la carga',async()=>{
  for(const res of [{ok:false},{ok:true},{...aceptar({op:'disponible'}),sede:'PIURA'}]){
    const e=entorno(()=>res);
    await e.ingresar().catch(()=>{});
    assert.equal(e.llamadas.length,1);
    assert.equal(e.barra.boton,null);
  }
  const e=entorno(p=>p.op==='disponible'?aceptar(p):{...aceptar(p),ok:false});
  await assert.rejects(e.ingresar());
  assert.equal(e.barra.boton,null);
});
test('los otros perfiles no hacen consultas adicionales',async()=>{
  for(const perfil of ['TECNICO','ALMACEN','SUPERVISOR','JEFATURA','ADMIN']){
    const e=entorno(aceptar,perfil);
    await e.ingresar();
    assert.equal(e.barra.boton,null);
    assert.equal(e.llamadas.length,0);
  }
});
test('un cambio de cuenta durante el ingreso descarta la respuesta',async()=>{
  const e=entorno(p=>{
    if(p.op==='iniciar')e.ctx.localStorage.setItem('usuario','otra');
    return aceptar(p);
  });
  await e.ingresar();
  assert.equal(e.barra.boton,null);
  assert.equal(e.ctx.sessionStorage.getItem('mv660Carga'),null);
});
test('el índice conserva el listado y la validación por lote de la versión anterior',()=>{
  assert.match(leer('index.html'),/actas_trujillo_v660\.js\?v=V660-/);
  assert.match(leer('index.html'),/login\.js\?v=V660-/);
  assert.match(leer('js/login.js'),/window\.mv660IngresoActas\(usuario, clave\)/);
  assert.doesNotMatch(leer('js/actas_trujillo_v660.js'),/validarActaEscaneada|confirmarEntregaFisica|registrarActaEscaneada/);
});
