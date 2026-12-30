'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const cargar=(ctx,f)=>vm.runInContext(readFileSync(join(__dirname,'../js',f),'utf8'),ctx,{filename:f});
const esperar=()=>new Promise(res=>setImmediate(res));

// Simula las respuestas sin enviar archivos ni usar una cuenta real.
function preparar(){
  const u={usuario:'prueba',perfil:'TECNICO',sede:'SEDE',cuadrilla:'EQUIPO'};
  const peticiones=[],avisos=[],campos={};
  const n=()=>({style:{},isConnected:true,children:[],addEventListener(tipo,fn){this[tipo]=fn;}});
  const ctx=vm.createContext({
    document:{getElementById:id=>campos[id]},localStorage:{getItem:k=>u[k]},
    usuarioActualActas:()=>({...u}), normalizarActas:x=>String(x).toUpperCase(),
    estiloActas:()=>'',alert:texto=>avisos.push(texto),
    mostrarPantalla(html){for(const [,id] of html.matchAll(/id="([^"]+)"/g))campos[id]=n();},
    leerPdfActa:async f=>({nombre:f.name,mime:'application/pdf',base64:'JVBERi0x'}),
    apiActas:async q=>{
      peticiones.push(q);
      if(q.accion==='listarControlActasFinalizadasV396'){
        return {ok:true,ordenes:Array.from({length:5},(_,i)=>({
          codigoPedido:String(1000000+i),codigoOrden:String(2000000+i),estadoControl:'PENDIENTE_SUBIR'
        }))};
      }
      if(q.accion==='listarActasEscaneadas')return {ok:true,actas:[]};
      assert.equal(q.accion,'registrarActaEscaneada');
      return {ok:true};
    }
  });
  ctx.window=ctx;
  cargar(ctx,'actas_lote5_v613.js');
  ctx.mv613MostrarLoteActas();
  const panel=campos.actasLoteFilas;
  function editar(i,campo,valor){
    const id=(campo==='numero'?'loteActa':'loteIdentificador')+i;
    const input=campos[id]={dataset:{campo,fila:String(i)},value:valor};
    panel.input({target:input});
  }
  async function llenar(cantidad=5){
    const campo=campos.actasLoteArchivos;
    campo.files=Array.from({length:cantidad},(_,i)=>({name:i+'.pdf',slice:()=>new Blob(['%PDF-1.7'])}));
    await campo.change({target:campo});
    panel.children=campo.files.map(()=>({querySelector:()=>({closest:()=>null})}));
    for(let i=0;i<cantidad;i++){
      editar(i,'identificador',String(1000000+i));
      editar(i,'numero',String(3000+i));
    }
    campos.actasLoteBuscar.click();
    await esperar();
  }
  const envios=()=>peticiones.filter(q=>q.accion==='registrarActaEscaneada');
  return {ctx,u,campos,peticiones,avisos,llenar,editar,envios,enviar:()=>campos.actasLoteEnviar.click()};
}

test('una búsqueda de cinco PDF comparte dos meses y conserva la correspondencia de cada fila',async()=>{
  const m=preparar();
  await m.llenar();
  assert.equal(m.peticiones.length,2);
  assert.equal(new Set(m.peticiones.map(q=>q.periodo)).size,2);
  assert.equal(m.envios().length,0);
  for(let i=0;i<5;i++)assert.ok(m.campos.actasLoteFilas.children[i].outerHTML.includes('value="'+(3000+i)+'"'));
  await Promise.all([m.enviar(),m.enviar()]);
  assert.deepEqual(m.envios().map(q=>[q.numeroActa,q.codigoOrden,q.archivoNombre]),
    Array.from({length:5},(_,i)=>[String(3000+i),String(2000000+i),i+'.pdf']));
  assert.match(m.campos.actasLoteAvance.textContent,/5 de 5/);
});

test('una corrección de identificador obliga a revisar esa orden de nuevo',async()=>{
  const m=preparar();
  await m.llenar(2);
  m.editar(0,'identificador','1000004');
  await m.enviar();
  assert.equal(m.envios().length,0);
  await m.ctx.mv613ResolverLote(0);
  await m.enviar();
  assert.deepEqual(m.envios().map(q=>q.codigoOrden),['2000004','2000001']);
});

test('no se envían números equivalentes, aunque lleven ceros delante',async()=>{
  const m=preparar();
  await m.llenar(2);
  m.editar(1,'numero','003000');
  await m.enviar();
  assert.match(m.avisos[0],/repetidos/);
  assert.equal(m.envios().length,0);
});

test('un historial vencido o una sesión que cambió impiden el envío',async()=>{
  for(const estado of ['vencido','sesion']){
    const m=preparar();
    await m.llenar(2);
    const base=m.ctx.apiActas;
    m.ctx.apiActas=async q=>{
      const r=await base(q);
      if(estado==='sesion')m.u.usuario='otra';
      else r.__cacheVencida=true;
      return r;
    };
    await m.enviar();
    assert.match(m.avisos[0],/detenida/);
    assert.equal(m.envios().length,0);
  }
});

test('al reintentar solo se envía el PDF rechazado y se vuelve a consultar el historial',async()=>{
  const m=preparar();
  await m.llenar();
  const base=m.ctx.apiActas;
  m.ctx.apiActas=async q=>{
    const r=await base(q);
    if(q.numeroActa==='3001')throw Error('Denegada');
    return r;
  };
  await m.enviar();
  assert.match(m.campos.actasLoteAvance.textContent,/4 de 5/);
  m.ctx.apiActas=base;
  await m.enviar();
  assert.deepEqual(m.envios().map(q=>q.numeroActa),['3000','3001','3002','3003','3004','3001']);
  assert.equal(m.peticiones.filter(q=>q.accion==='listarActasEscaneadas'&&q.__forzar).length,2);
  assert.match(m.campos.actasLoteAvance.textContent,/5 de 5/);
});

test('abrir como técnico evita la consulta inicial y conserva el historial bajo demanda',async()=>{
  const datos={perfil:'TECNICO',usuario:'ejemplo'},campos={actasLista:{},actasResumen:{}};
  let llamadas=0;
  const ctx=vm.createContext({document:{getElementById:id=>campos[id]},console:{log(){}},
    localStorage:{getItem:k=>datos[k]},setInterval(){},setTimeout(){},clearInterval(){},
    cargarActas:async()=>{},MV557_ACTAS_TECNICO_APERTURA_OK:true,
    mv339Antes_mostrarGestionActas(){
      if(ctx.cargarActas.__mv557)return;
      ctx.cargarActas=async()=>{llamadas++;ctx._actasTodas=[{numeroActa:'1'}];};
      ctx.cargarActas.__mv557=true;
    }});
  ctx.window=ctx;
  cargar(ctx,'actas_tecnico_inicio_rapido_v593.js');
  ctx.mv339Antes_mostrarGestionActas();
  ctx.mv339Antes_mostrarGestionActas();
  await ctx.cargarActas();
  assert.match(campos.actasLista.innerHTML,/Ver historial/);
  assert.equal(llamadas,0);
  await ctx.cargarActas({forzar:true});
  assert.equal(llamadas,1);
  datos.usuario='otro';
  await ctx.cargarActas();
  assert.equal(ctx._actasTodas,null);
});
