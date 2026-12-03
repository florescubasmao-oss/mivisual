/* Carga por responsable. Usa POST sin reenvío del PDF; consulta por orden ante respuesta perdida. */
(()=>{
'use strict';
// Piloto de interfaz. El servidor sigue siendo la autoridad de permisos.
function esPiloto(u){return u.perfil==='ALMACEN'&&String(u.usuario||'').trim().toUpperCase()==='ALMACHICLAYO';}
function mount(){
 const list=document.getElementById('actasLista'),bar=list?.closest('.actas-wrap')?.querySelector('.actas-actions');
 if(!bar||typeof usuarioActualActas!=='function')return;
 const u=usuarioActualActas();if(!['ALMACEN','SUPERVISOR'].includes(u.perfil))return;
 // V654.2: el boton PDF de Almacen piloto usa el registrador delegado.
 if(esPiloto(u)){
  const pdf=bar.querySelector('button[onclick="mostrarFormularioActa()"]');
  if(pdf&&pdf.dataset.mv654Ruta!=='1'){
   pdf.dataset.mv654Ruta='1';
   pdf.onclick=()=>openForm(u);
  }
 }
 if(bar.querySelector('[data-delegada]'))return;
 const b=document.createElement('button');b.className='actas-btn blue';b.dataset.delegada='1';b.textContent=esPiloto(u)?'Subir / subsanar actas':'Subir acta por cuadrilla';b.onclick=()=>openForm(u);bar.prepend(b);
}
new MutationObserver(mount).observe(document.body,{subtree:true,childList:true});mount();
function openForm(u){
 const almacen=esPiloto(u),titulo=almacen?'Subir / subsanar actas':'Subir acta por cuadrilla';
 mostrarPantalla(estiloActas()+'<div class="actas-wrap"><h2>'+titulo+'</h2><form id="mv648form"><p><label>Número de acta <input name="numero" required maxlength="35"></label></p><p><label>Código de cliente, orden o DNI'+(almacen?' o número de acta':'')+' <input name="ident" autocomplete="off" required></label></p><button name="buscar" class="actas-btn blue" type="button">Buscar orden</button><p><label>Orden <select name="orden"></select></label></p><p name="detalle"></p><label>Acta escaneada <input name="pdf" type="file" accept="application/pdf,.pdf"></label><p><button name="enviar" class="actas-btn ok" disabled>Guardar para validación</button> <button name="check" class="actas-btn sec" type="button" hidden>Comprobar guardado</button> <button name="volver" type="button" class="actas-btn sec">Volver</button></p><p role="status"></p></form></div>');
 const f=document.querySelector('#mv648form'),e=f.elements,status=f.querySelector('[role=status]'),detalle=f.querySelector('[name=detalle]');
 let options=[],busy=false,uncertain=false,submitted=null,done=false,v654=false;
 if(almacen){e.numero.required=false;e.numero.readOnly=true;e.buscar.textContent='Buscar orden / acta';}
 const modos={NUEVA:'NUEVA',FALTANTE:'FALTANTE',OBSERVADA:'OBSERVADA',LEGADO:'Orden'};
 const state=msg=>{status.textContent=msg;};
 async function post(accion,extra){
  if(window.mv649Ingreso)await window.mv649Ingreso; const token=localStorage.getItem("actas649token");if(!token)throw Error("Cierra sesión e ingresa nuevamente a MI VISUAL para habilitar Actas.");
  const res=await fetch("https://script.google.com/macros/s/AKfycbwugGpuEMcJYFsDNS1hkcdZXJ92PUvXNv5ttpktyhZWv2fWB7ceCZNkfIFYxAs5wsgN/exec",{method:'POST',redirect:'follow',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({...extra,accion,usuario:u.usuario,sesionActas:token})});
  const j=await res.json();if(!res.ok||j.ok!==true){const err=Error(j.error||'El servidor no confirmó la operación.');err.sinEscritura=j.versionActas==='V654'&&j.sinEscritura===true;throw err;}return j;
 }
 function paint(){const o=options.find(x=>x.codigoOrden===e.orden.value);detalle.textContent=o?[almacen?modos[o.modo]:null,o.cliente,o.dni,o.fechaGestion,o.tipoPartida||o.tipoEjecucion,almacen&&o.motivoObservacion?'Motivo: '+o.motivoObservacion:''].filter(Boolean).join(' · '):'';e.enviar.disabled=busy||uncertain||done||!o||!e.pdf.files.length||(almacen&&(!modos[o.modo]||!e.numero.value.trim()));e.buscar.disabled=busy||uncertain||done;e.check.hidden=!uncertain;e.check.disabled=busy;for(const k of ['numero','ident','orden','pdf'])e[k].disabled=busy||uncertain||done;}
 function seleccionar(){if(almacen){const o=options.find(x=>x.codigoOrden===e.orden.value);e.numero.value=v654?(o?.numeroActa||''):(o?e.numero.value:'');e.numero.readOnly=v654?(!o||!!o.numeroActa):!o;e.enviar.textContent=o?.modo==='OBSERVADA'?'Subir PDF corregido':o?.modo==='FALTANTE'?'Completar acta faltante':'Registrar acta';}paint();}
 e.ident.oninput=()=>{options=[];e.orden.replaceChildren();seleccionar();};e.orden.onchange=seleccionar;e.pdf.onchange=e.numero.oninput=paint;
 e.volver.onclick=()=>{if(!busy)mostrarGestionActas();};
 e.buscar.onclick=async()=>{if(busy||!f.reportValidity())return;options=[];e.orden.replaceChildren();busy=true;paint();state('Buscando…');try{
  const j=await post('buscarActaDelegada648',{identificador:e.ident.value.trim()});if(j.versionActas==='V654'&&!almacen)throw Error('La interfaz V654 está limitada al piloto.');v654=almacen&&j.versionActas==='V654';options=(j.opciones||[]).map(o=>almacen&&!v654?{...o,modo:'LEGADO',numeroActa:''}:o).filter(o=>!almacen||(v654?['NUEVA','FALTANTE','OBSERVADA'].includes(o.modo):o.modo==='LEGADO'));
  e.orden.add(new Option('Seleccione una orden',''));options.forEach(o=>e.orden.add(new Option([almacen?modos[o.modo]:null,o.codigoOrden,o.fechaGestion,o.sede,o.cuadrilla].filter(Boolean).join(' · '),o.codigoOrden)));if(options.length===1)e.orden.selectedIndex=1;
  if(almacen)seleccionar();state(options.length?(almacen&&!v654?'Piloto desactivado: flujo habitual. Ingrese el número de acta y adjunte el PDF.':'Verifique la orden y adjunte el PDF.'):(almacen?'No hay actas nuevas, faltantes u observadas habilitadas en su sede.':'No hay órdenes finalizadas de su ámbito con ese dato.'));
 }catch(x){state(x.message);}finally{busy=false;paint();}};
 e.check.onclick=async()=>{busy=true;paint();try{let j=await post('estadoActaDelegada648',submitted);if(j.confirmada){uncertain=false;done=true;state('LISTO. Acta guardada.');}else state('Aún no se confirma. Consulte de nuevo antes de repetir la carga.');}catch(x){state(x.message);}finally{busy=false;paint();}};
 f.onsubmit=async ev=>{ev.preventDefault();if(busy||uncertain||done||!e.orden.value||!e.pdf.files.length)return;
 submitted={numeroActa:e.numero.value.trim(),identificador:e.ident.value.trim(),codigoOrden:e.orden.value};
 if(almacen){const o=options.find(x=>x.codigoOrden===e.orden.value);if(!o||!modos[o.modo]||!/^[A-Za-z0-9-]{1,35}$/.test(submitted.numeroActa)){state('Seleccione un acta e ingrese un número válido.');return;}if(v654){if(!globalThis.crypto?.randomUUID){state('Actualice su navegador para guardar el acta de forma segura.');return;}Object.assign(submitted,{mv653Modo:o.modo,idActaOriginal:o.idActaOriginal||'',versionActa:o.versionActa,solicitud654:crypto.randomUUID()});}}const file=e.pdf.files[0];busy=true;paint();state('Guardando…');let uploaded=false;
 try{const b64=await new Promise((resolve,reject)=>{let r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('No se pudo leer el PDF.'));r.readAsDataURL(file);});if(!b64.startsWith('JVBERi0'))throw Error('Seleccione un archivo PDF válido.');
 uploaded=true;const guardado=await post('guardarActaDelegada648',{...submitted,archivoBase64:b64});if(v654&&guardado.confirmada!==true)throw Error('La respuesta no corresponde a V654. No repita el envío; revise el registro.');done=true;state(v654?'LISTO. Acta guardada en la cuadrilla. Regrese a Gestión de Actas para validarla.':'LISTO. Acta guardada en el historial de la cuadrilla, pendiente de validación.');
 }catch(x){uncertain=uploaded&&!x.sinEscritura;state(uncertain?'No se confirmó el guardado. '+x.message+' Compruebe el estado antes de reintentar.':x.message);}finally{busy=false;paint();}};
}
})();
