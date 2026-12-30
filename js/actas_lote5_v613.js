/* V661 - Subida de hasta cinco actas para el perfil técnico.
   Solo interfaz: usa registrarActaEscaneada existente, sin tocar backend.
   Cola secuencial; no promete subir con navegador cerrado. */
(function(){
"use strict";
let filas=[], ocupado=false, catalogo=null, cuenta='', vista=null;
function contexto(){
 const u=usuarioActualActas();
 return JSON.stringify([u.usuario,u.perfil,u.sede,u.cuadrilla,localStorage.getItem("estado")]);
}
function vigente(){
 return vista && vista===document.getElementById('actasLoteFilas') && tecnico() && contexto()===cuenta;
}
function comprobarVista(panel){
 if(panel!==vista||!vigente())throw Error("Cambió la sesión o la pantalla. Revisa el historial antes de continuar.");
}
function buscando(){return filas.some(f=>f.buscando);}
function numeroClave(valor){return String(valor||'').trim().replace(/^0+(?=\d)/,'');}
function lecturaVigente(r,k){return r && r.ok===true && !r.__cacheVencida && Array.isArray(r[k]);}

function claveLote(t){return String(t||"").toUpperCase().replace(/[^A-Z0-9]/g,"");}
// Las cinco filas usan las mismas dos consultas de lectura. No se envía ningún PDF aquí.
function consultarOrdenes(){
 if(catalogo)return catalogo;
 const d=new Date(),e=new Date(d.getFullYear(),d.getMonth()-1,1),u=usuarioActualActas();
 const periodos=[d,e].map(x=>x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0"));
 const tarea=Promise.all(periodos.map(periodo=>apiActas({accion:"listarControlActasFinalizadasV396",usuario:u.usuario,periodo})))
  .then(res=>{
   if(!res.every(r=>lecturaVigente(r,"ordenes")))throw Error("No se pudo confirmar la lista de órdenes. Vuelve a buscar.");
   return res.flatMap(r=>r.ordenes);
  }).catch(error=>{if(catalogo===tarea)catalogo=null;throw error;});
 catalogo=tarea;
 return tarea;
}
async function resolverLote(i){
 const f=filas[i],panel=vista;
 if(!vigente()||!f||ocupado||f.buscando||f.estado==="ok")return;
 const id=document.getElementById("loteIdentificador"+i).value.trim();
 f.numero=document.getElementById("loteActa"+i).value;
 f.identificador=id;f.opciones=[];f.seleccion="";f.mensaje="Buscando...";f.buscando=true;
 pintar(i);
 try{
  if(claveLote(id).length<6)throw Error("Ingresa el cliente o DNI.");
  const ordenes=await consultarOrdenes();
  comprobarVista(panel);
  const encontrados=ordenes.filter(x=>[x.codigoPedido,x.dni,x.codigoOrden].some(v=>claveLote(v)===claveLote(id)));
  const unicos=new Map();
  encontrados.forEach(x=>unicos.set(claveLote(x.codigoOrden)+"|"+claveLote(x.codigoPedido),x));
  f.opciones=[...unicos.values()].filter(x=>normalizarActas(x.estadoControl)==="PENDIENTE_SUBIR"&&x.codigoOrden&&x.codigoPedido);
  if(!f.opciones.length)throw Error("No se encontró una orden pendiente. Utiliza carga individual si requiere ingreso manual.");
  if(f.opciones.length===1)f.seleccion="0";
  f.mensaje=f.opciones.length===1?"Orden encontrada. Confirma datos.":"Varias órdenes encontradas. Selecciona la correcta.";
  f.estado="espera";
 }catch(e){f.estado="error";f.mensaje=e.message;}
 finally{
  f.buscando=false;
  if(vista===panel&&filas[i]===f&&panel.isConnected)pintar(i);
 }
}
function buscarTodas(){
 if(!vigente()||ocupado||buscando())return;
 filas.forEach((f,i)=>{
  if(f.estado!=="ok"&&!f.opciones.length&&f.identificador.trim())resolverLote(i);
 });
}

function estiloLote(){
 return `<style>
 .mv613-lote-panel{background:#f8fafc;color:#0f172a;border:1px solid #cbd5e1;border-radius:16px;padding:18px}
 .mv613-lote-panel label,.mv613-lote-panel b,.mv613-lote-panel .actas-field label{color:#0f172a!important;text-shadow:none!important;font-weight:800!important}
 .mv613-lote-panel input,.mv613-lote-panel select{background:#fff!important;color:#0f172a!important;border:1.5px solid #94a3b8!important;border-radius:9px!important;min-height:40px}
 .mv613-lote-panel input:focus,.mv613-lote-panel select:focus{border-color:#1d4ed8!important;outline:2px solid #bfdbfe!important}
 .mv613-lote-panel .mv613-fila{overflow-wrap:anywhere;background:#fff!important;color:#0f172a!important;border:1px solid #cbd5e1!important;border-radius:12px}
 .mv613-lote-panel .actas-field{min-width:0}
 .mv613-lote-panel .mv613-fila .actas-field label{display:block;margin-bottom:5px;font-size:12px!important}
 .mv613-lote-panel .mv613-ayuda{color:#334155!important;font-size:12px;line-height:1.5}
 .mv613-lote-panel .mv613-estado{color:#334155!important;font-weight:700;font-size:12px}
 .mv613-lote-panel .actas-btn.blue{background:#1d4ed8!important;color:#fff!important}
 .mv613-lote-panel .actas-btn.ok{background:#15803d!important;color:#fff!important}
 .mv613-lote-panel .actas-btn.sec{background:#e2e8f0!important;color:#0f172a!important}
 </style>`;
}
function html(s){return String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function tecnico(){
 if(typeof usuarioActualActas!=="function")return false;
 const u=usuarioActualActas();
 return !!u.usuario&&normalizarActas(u.perfil)==="TECNICO";
}
function estado(f){return f.buscando?"Buscando orden":f.estado==="ok"?"✅ Subida":f.estado==="error"?"❌ Error":f.estado==="procesando"?"⏳ Procesando":"En espera";}
function tarjeta(f,i){
 return `<div class="actas-card mv613-fila" style="margin:9px 0;padding:12px;border:1px solid #cbd5e1">
 <b>${i+1}. ${html(f.archivo.name)}</b> <span class="mv613-estado" id="loteEstado${i}" style="font-size:12px">${estado(f)}</span>
 <div class="actas-grid" style="margin-top:10px">
 <div class="actas-field"><label for="loteIdentificador${i}">Código de cliente o DNI</label><input data-fila="${i}" data-campo="identificador" id="loteIdentificador${i}" value="${html(f.identificador)}" ${ocupado||f.buscando||f.estado==="ok"?"disabled":""}></div>
 <button class="actas-btn blue" type="button" onclick="window.mv613ResolverLote(${i})" ${ocupado||f.buscando||f.estado==="ok"?"disabled":""}>Buscar orden</button>
 ${f.opciones?.length ? `<div class="actas-field"><label for="loteElegir${i}">Orden correcta</label><select id="loteElegir${i}" onchange="window.mv613ElegirLote(${i},this.value)" ${ocupado||f.buscando||f.estado==="ok"?"disabled":""}><option value="">Seleccionar orden</option>${f.opciones.map((o,j)=>`<option value="${j}" ${f.seleccion===String(j)?"selected":""}>${html(o.codigoOrden)} · Pedido ${html(o.codigoPedido)} · ${html(o.fechaVisible||o.fecha)}</option>`).join("")}</select></div>` : ""}
 <div class="actas-field"><label for="loteActa${i}">Número de acta</label><input data-fila="${i}" data-campo="numero" id="loteActa${i}" inputmode="numeric" value="${html(f.numero)}" ${ocupado||f.buscando||f.estado==="ok"?"disabled":""}></div>
 </div><div class="mv613-ayuda" style="font-size:12px;color:${f.estado==="error"?"#b91c1c":"#334155"}">${html(f.mensaje)}</div>
 </div>`;
}
function editar(e){
 const input=e.target,campo=input.dataset.campo;
 if(!vigente()||ocupado||!["identificador","numero"].includes(campo))return;
 const i=Number(input.dataset.fila),f=filas[i];
 if(!f||f.buscando||f.estado==="ok")return;
 if(campo==="identificador"&&input.value!==f.identificador){
  f.opciones=[];f.seleccion="";f.orden="";f.pedido="";
  f.estado="espera";f.mensaje="Busca la orden para confirmar los datos.";
  const tarjeta=vista.children[i];
  tarjeta.querySelector("select")?.closest(".actas-field")?.remove();
  tarjeta.querySelector(".mv613-ayuda").textContent=f.mensaje;
  tarjeta.querySelector(".mv613-estado").textContent=estado(f);
 }
 f[campo]=input.value;
 actualizarBotones();
}
function pintar(i){
 const root=document.getElementById("actasLoteFilas");if(!root||root!==vista)return;
 if(Number.isInteger(i)&&root.children[i])root.children[i].outerHTML=tarjeta(filas[i],i);
 else root.innerHTML=filas.map(tarjeta).join("");
 actualizarBotones();
}
function actualizarBotones(){
 const bloqueado=ocupado||buscando()||!vigente();
 const buscar=document.getElementById("actasLoteBuscar");
 if(buscar){
  buscar.style.display=filas.length>1?"":"none";
  buscar.disabled=bloqueado||!filas.some(f=>f.estado!=="ok"&&!f.opciones.length&&f.identificador.trim());
 }
 const avance=document.getElementById("actasLoteAvance");
 const total=filas.filter(f=>f.estado==="ok").length;
 if(avance)avance.textContent=filas.length?(vigente()?total+" de "+filas.length+" actas confirmadas."+ (buscando()?" Buscando órdenes…":""):"Cambió la sesión. Vuelve a Gestión de Actas."):"";
 const btn=document.getElementById("actasLoteEnviar");
 if(btn){
  btn.disabled=bloqueado||!filas.length||total===filas.length;
  btn.textContent=ocupado?"Procesando actas…":filas.some(f=>f.estado==="error")?"Reintentar pendientes / fallidas":"Subir actas";
 }
 const pick=document.getElementById("actasLoteArchivos");if(pick)pick.disabled=bloqueado;
 const back=document.getElementById("actasLoteVolver");if(back)back.disabled=ocupado;
}
// V644: el selector de Android/iOS puede omitir el MIME o entregar un nombre
// genérico aun cuando el archivo contiene un PDF válido. Validar contenido.
async function mv644EsPdfReal_(archivo){
 if(!archivo||typeof archivo.slice!=="function")return false;
 try{
  const bloque=archivo.slice(0,1024);
  const buffer=typeof bloque.arrayBuffer==="function"
   ? await bloque.arrayBuffer()
   : await new Promise((resolve,reject)=>{
       const lector=new FileReader();
       lector.onload=()=>resolve(lector.result);
       lector.onerror=()=>reject(lector.error||new Error("No se pudo leer el archivo"));
       lector.readAsArrayBuffer(bloque);
     });
  const bytes=new Uint8Array(buffer);
  for(let i=0;i<Math.min(bytes.length-4,1024);i++){
   if(bytes[i]===37&&bytes[i+1]===80&&bytes[i+2]===68&&bytes[i+3]===70&&bytes[i+4]===45)return true;
  }
 }catch(error){console.warn("V644: no se pudo validar la firma PDF",error);}
 return false;
}
async function seleccionar(e){
 if(ocupado||buscando()||!vigente())return;
 const panel=vista;
 const campo=e.target;
 const selected=Array.from(campo.files||[]);
 if(!selected.length)return;
 const avisoAnterior=filas.length?" Se conserva el lote anterior.":"";
 if(selected.length>5){alert("Solo se permiten hasta 5 PDF por lote."+avisoAnterior);campo.value="";return;}
 ocupado=true;pintar();
 try{
  const resultado=await Promise.all(selected.map(mv644EsPdfReal_));
  comprobarVista(panel);
  const incorrectos=selected.filter((_,i)=>!resultado[i]);
  if(incorrectos.length){
   alert("Selecciona únicamente documentos PDF válidos. No se aceptan imágenes ni otros formatos. Archivo no válido: "+String(incorrectos[0].name||"sin nombre")+"."+avisoAnterior);
   campo.value="";
   return;
  }
  catalogo=null;
  filas=selected.map(archivo=>({archivo,identificador:"",opciones:[],seleccion:"",orden:"",pedido:"",numero:"",estado:"espera",mensaje:""}));
 }catch(error){
  if(vista===panel&&panel.isConnected)alert("Vuelve a elegir el PDF desde Archivos o Descargas."+avisoAnterior);
  campo.value="";
 }finally{if(panel===vista){ocupado=false;pintar();}}
}
function validar(){
 const datos=[],vistos=new Set();
 for(const f of filas)if(f.estado==="ok"){
  vistos.add("O"+normalizarActas(f.orden));
  vistos.add("A"+numeroClave(f.numero));
 }
 for(let i=0;i<filas.length;i++){
  const f=filas[i];if(f.estado==="ok")continue;
  const numero=document.getElementById("loteActa"+i)?.value.trim()||"";
  const identificador=document.getElementById("loteIdentificador"+i)?.value.trim()||"";
  if(identificador!==f.identificador.trim()||f.seleccion===""||!f.opciones?.[Number(f.seleccion)])throw Error("Busca y selecciona una orden válida para PDF "+(i+1)+".");
  const orden=String(f.opciones[Number(f.seleccion)].codigoOrden),pedido=String(f.opciones[Number(f.seleccion)].codigoPedido);
  if(!/^\d+$/.test(numero))throw Error("Número de acta inválido para PDF "+(i+1)+".");
  if(vistos.has("O"+normalizarActas(orden))||vistos.has("A"+numeroClave(numero)))throw Error("Existen códigos repetidos dentro del lote.");
  vistos.add("O"+normalizarActas(orden));vistos.add("A"+numeroClave(numero));
  f.orden=orden;f.pedido=pedido;f.numero=numero;
  datos.push({f,i});
 }
 return datos;
}
async function ejecutar(){
 if(!vigente()||ocupado||buscando()||!filas.length)return;
 const panel=vista;
 let pendientes;
 try{pendientes=validar();}catch(e){alert(e.message);return;}
 if(!pendientes.length)return;
 ocupado=true;pintar();
 try{
  const u=usuarioActualActas();
  // Comprobación preventiva; ante una consulta fallida, no subir a ciegas.
  const prev=await apiActas({accion:"listarActasEscaneadas",usuario:u.usuario,__forzar:true});
  comprobarVista(panel);
  if(!lecturaVigente(prev,"actas"))throw Error("No se pudo comprobar el historial actualizado. Vuelve a intentarlo.");
  const existentes=prev.actas.slice();
  for(const {f,i} of pendientes){
   comprobarVista(panel);
   if(existentes.some(a=>normalizarActas(a.codigoOrden)===normalizarActas(f.orden)||numeroClave(a.numeroActa)===numeroClave(f.numero))){
    f.estado="error";f.mensaje="Ya existe un acta con esta orden o número de acta. Revísala en el historial o usa Reemplazar PDF.";pintar(i);continue;
   }
   f.estado="procesando";f.mensaje="Mantén esta pantalla abierta hasta finalizar.";pintar(i);
   try{
    const pdf=await leerPdfActa(f.archivo);
    comprobarVista(panel);
    const data=await apiActas({accion:"registrarActaEscaneada",usuario:u.usuario,codigoOrden:f.orden,codigoPedido:f.pedido,numeroActa:f.numero,archivoBase64:pdf.base64,archivoNombre:pdf.nombre,archivoMimeType:pdf.mime});
    comprobarVista(panel);
    if(data?.ok!==true)throw Error("No se confirmó la subida. Revisa el historial antes de reintentar.");
    f.estado="ok";f.mensaje="Registrada"+(data.nombreArchivo?" como "+data.nombreArchivo:"")+".";
    existentes.push({codigoOrden:f.orden,codigoPedido:f.pedido,numeroActa:f.numero});
   }catch(e){f.estado="error";f.mensaje=e.message||"No se pudo confirmar la subida. Verifica el historial antes de reintentar.";}
   comprobarVista(panel);
   pintar(i);
  }
 }catch(e){if(panel===vista&&panel.isConnected)alert("Carga detenida. "+e.message);}
 finally{if(panel===vista){ocupado=false;pintar();}}
}
function abrir(){
 if(!tecnico()||(ocupado&&vista?.isConnected))return;
 cuenta=contexto();
 filas=[];ocupado=false;catalogo=null;
 mostrarPantalla(`${estiloActas()}${estiloLote()}<div class="actas-wrap">
 <div class="actas-head"><h2>📄 Subida múltiple (máximo 5 PDF)</h2><p>Registra cada PDF con sus códigos propios. Se envían uno por uno.</p></div>
 <div class="actas-card mv613-lote-panel"><label><b>Seleccionar entre 1 y 5 PDF</b></label><input id="actasLoteArchivos" type="file" accept="application/pdf,.pdf" multiple>
 <p class="mv613-ayuda" style="font-size:12px;color:#334155">Ingresa los datos de cada PDF y pulsa «Buscar todas las órdenes» o busca una por una. Revisa las coincidencias antes de subir. Mantén esta pantalla abierta hasta que termine la carga.</p>
 <div class="actas-actions"><button class="actas-btn blue" type="button" id="actasLoteBuscar" style="display:none">Buscar todas las órdenes</button><span id="actasLoteAvance" class="mv613-estado" role="status"></span></div>
 <div id="actasLoteFilas"></div>
 <div class="actas-actions"><button id="actasLoteEnviar" class="actas-btn ok" disabled>Subir actas</button><button id="actasLoteVolver" class="actas-btn sec">Volver</button></div>
 </div></div>`);
 vista=document.getElementById("actasLoteFilas");
 vista.addEventListener("input",editar);
 document.getElementById("actasLoteBuscar").addEventListener("click",buscarTodas);
 document.getElementById("actasLoteArchivos").addEventListener("change",seleccionar);
 document.getElementById("actasLoteEnviar").addEventListener("click",ejecutar);
 document.getElementById("actasLoteVolver").addEventListener("click",()=>{if(!ocupado)mostrarGestionActas();});
}
window.mv613MostrarLoteActas=abrir;
window.mv613ResolverLote=resolverLote;
window.mv613ElegirLote=(i,v)=>{
 const f=filas[i];
 if(!vigente()||ocupado||!f||f.estado==="ok"||f.buscando)return;
 f.seleccion=v;f.estado="espera";pintar(i);
};
})();
