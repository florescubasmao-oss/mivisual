// MI VISUAL V660. La autorización es independiente de la vista de Jefatura.
// El servidor elige la cuenta y confirma la sede tanto al buscar como al guardar.
(function(){
  'use strict';
  const claveSesion='mv660Carga', claveIngreso='mv660Ingreso';
  let observador=null;
  const usuario=()=>localStorage.getItem('usuario');
  function jefatura(){
    return localStorage.getItem('perfil')==='JEFATURA ALMACEN' &&
      localStorage.getItem('estado')==='ACTIVO' && localStorage.getItem('sede')==='TODAS' &&
      localStorage.getItem('nivel')==='ZONA NORTE';
  }

  async function consultar(op,datos){
    const abort=new AbortController();
    const reloj=setTimeout(()=>abort.abort(),op==='guardar'?120000:90000);
    try {
      // Mismo servicio de la aplicación. Las credenciales nunca van en la URL.
      const res=await fetch(API_PERMISOS,{
        method:'POST',cache:'no-store',redirect:'follow',signal:abort.signal,
        headers:{'Content-Type':'text/plain;charset=UTF-8'},
        body:JSON.stringify({...datos,accion:'actasTrujillo660',op})
      });
      if(!res.ok)throw Error('No se recibió respuesta de Actas.');
      const data=await res.json();
      if(data?.version!=='V660' || data.op!==op)throw Error('No se pudo confirmar la operación.');
      if(data.ok!==true){
        const error=Error(data.error||'No se pudo completar la operación.');
        error.rechazada=true;
        throw error;
      }
      return data;
    } finally {
      clearTimeout(reloj);
    }
  }

  function sesion(){
    try{
      const s=JSON.parse(sessionStorage.getItem(claveSesion)||'null');
      if(s && s.usuario===usuario() && jefatura() && s.ingreso===localStorage.getItem(claveIngreso) && s.token)return s;
    }catch(_){}
    return null;
  }
  function montar(){
    const barra=document.querySelector('#actasGestionJefatura .actas-actions');
    if(!barra)return;
    const boton=barra.querySelector('#mv660Subir');
    if(!sesion()){boton?.remove();return;}
    if(boton)return;
    const b=document.createElement('button');
    b.type='button';
    b.id='mv660Subir';
    b.className='actas-btn ok';
    b.textContent='+ Subir Acta PDF · Trujillo';
    b.onclick=abrir;
    barra.prepend(b);
  }
  function observar(){
    const pantalla=document.getElementById('pantalla');
    if(!pantalla||!sesion())return;
    if(!observador){
      observador=new MutationObserver(montar);
      observador.observe(pantalla,{childList:true,subtree:true});
    }
    montar();
  }
  window.mv660IngresoActas=async function(cuenta,clave){
    observador?.disconnect();
    observador=null;
    sessionStorage.removeItem(claveSesion);
    localStorage.removeItem(claveIngreso);
    document.getElementById('mv660Subir')?.remove();
    if(!cuenta || !jefatura() || cuenta!==usuario())return;
    const ingreso=crypto.randomUUID();
    localStorage.setItem(claveIngreso,ingreso);
    const vigente=()=>cuenta===usuario() && jefatura() && ingreso===localStorage.getItem(claveIngreso);
    const permiso=await consultar('disponible',{usuario:cuenta});
    if(permiso.sede!=='TRUJILLO'||!vigente())return;
    const alta=await consultar('iniciar',{usuario:cuenta,claveActa:clave});
    if(!vigente()||alta.sede!=='TRUJILLO'||!alta.sesion)return;
    sessionStorage.setItem(claveSesion,JSON.stringify({ingreso,usuario:cuenta,token:alta.sesion}));
    observar();
  };

  function abrir(){
    const s=sesion();
    if(!s)return;
    mostrarPantalla(estiloActas()+
      '<style>#mv660Form label{color:#172b49;text-shadow:none}#mv660Form .actas-grid{grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr))}'+
      '#mv660Form .actas-btn.ok,#mv660Subir{background:#137846}#mv660Mensaje:empty{display:none}'+
      '#mv660Detalle:not(:empty){background:#eff6ff;color:#153664;border-radius:12px;padding:12px;line-height:1.5}</style>'+
      '<div style="max-width:670px;margin:0 auto;padding:14px">'+
      '<div class="actas-head"><h2>Subir Acta PDF · Trujillo</h2>'+
      '<p>Solo actas nuevas de órdenes finalizadas. La validación y la entrega física quedan pendientes.</p></div>'+
      '<form class="actas-card" id="mv660Form">'+
      '<div class="actas-grid">'+
      '<div class="actas-field"><label for="mv660Orden">Código de orden</label>'+
      '<input name="orden" id="mv660Orden" required minlength="3" maxlength="30" autocomplete="off"></div>'+
      '<div class="actas-field"><label for="mv660Numero">Número de acta</label>'+
      '<input name="numero" id="mv660Numero" required maxlength="35" autocomplete="off" placeholder="Ej. 00015487"></div></div>'+
      '<div class="actas-actions"><button type="button" class="actas-btn blue" name="buscar">Buscar orden</button></div>'+
      '<p id="mv660Detalle" style="white-space:pre-line;overflow-wrap:anywhere"></p>'+
      '<div class="actas-field"><label for="mv660Pdf">Acta escaneada PDF</label>'+
      '<input name="pdf" type="file" id="mv660Pdf" accept=".pdf,application/pdf"></div>'+
      '<div class="actas-actions">'+
      '<button type="submit" class="actas-btn ok" name="guardar" disabled>Guardar acta</button>'+
      '<button type="button" class="actas-btn blue" name="verificar" style="display:none">Comprobar guardado</button>'+
      '<button type="button" class="actas-btn ok" name="otra" style="display:none">Subir otra acta</button>'+
      '<button type="button" class="actas-btn sec" name="volver">Volver a Gestión de Actas</button></div>'+
      '<div role="status" aria-live="polite" id="mv660Mensaje"></div></form></div>');
    const form=document.getElementById('mv660Form'), el=form.elements;
    const detalle=form.querySelector('#mv660Detalle'), msg=form.querySelector('#mv660Mensaje');
    let orden=null, ocupada=false, incierta=false, lista=false;
    function vigente(){
      return document.getElementById('mv660Form')===form && sesion()?.ingreso===s.ingreso;
    }
    function aviso(t,error=false){
      msg.className='actas-msg '+(error?'err':lista?'ok':'info');
      msg.textContent=t;
    }
    function pintar(){
      const bloquear=ocupada||incierta||lista;
      el.orden.disabled=el.numero.disabled=el.pdf.disabled=el.buscar.disabled=bloquear;
      el.guardar.disabled=bloquear||!orden||!el.pdf.files.length;
      el.otra.style.display=lista?'':'none';
      el.otra.disabled=!lista||ocupada||incierta;
      el.volver.disabled=ocupada;
      el.verificar.disabled=ocupada;
      el.verificar.style.display=incierta?'':'none';
    }
    function invalidar(){
      orden=null;
      detalle.textContent='';
      msg.textContent='';
      pintar();
    }
    function enviar(op,campos){
      if(!vigente())throw Error('Cambió la sesión. Vuelve a ingresar.');
      return consultar(op,{...campos,usuario:s.usuario,sesion:s.token,modo:'NUEVA'});
    }
    el.orden.oninput=el.numero.oninput=invalidar;
    el.pdf.onchange=()=>{
      if(orden&&!incierta&&!lista)aviso('Verifica la cuadrilla y el PDF del acta '+orden.numero+'.');
      pintar();
    };
    el.otra.onclick=()=>{
      if(!lista||ocupada||incierta||!vigente())return;
      abrir();
      document.getElementById('mv660Orden')?.focus();
    };
    el.volver.onclick=()=>{
      if(!ocupada && vigente()){
        if(incierta && !confirm('Todavía no se confirmó el guardado. Si sales, revisa el historial antes de volver a cargar. ¿Salir?'))return;
        mostrarGestionActas();
      }
    };
    el.buscar.onclick=async()=>{
      if(ocupada||lista||incierta||!vigente()||!form.reportValidity())return;
      ocupada=true;
      invalidar();
      aviso('Buscando la orden en Trujillo…');
      try{
        const codigoOrden=el.orden.value.trim(),numeroActa=el.numero.value.trim();
        const o=await enviar('buscar',{codigoOrden,numeroActa});
        if(!vigente())return;
        if(o.sede!=='TRUJILLO'||!o.ref||!o.cuadrilla||String(o.orden).toUpperCase()!==codigoOrden.toUpperCase()||o.numero!==numeroActa)
          throw Error('No se pudo comprobar la orden de Trujillo.');
        orden=o;
        detalle.textContent=['Trujillo · '+o.cuadrilla,'Pedido '+o.pedido,o.fecha].filter(Boolean).join('\n');
        aviso('Verifica la cuadrilla y adjunta el PDF del acta '+o.numero+'.');
      }catch(e){if(vigente())aviso(e.rechazada?e.message:'No se pudo verificar la orden. Vuelve a buscar.',true);}
      finally{ocupada=false;pintar();}
    };
    function comprobar(r){
      if(r?.confirmada!==true||r.orden!==orden.orden||r.numero!==orden.numero){
        incierta=true;
        aviso('Aún no se confirmó el registro. Usa Comprobar guardado antes de volver a cargar.',true);
        return;
      }
      lista=true;incierta=false;
      if(typeof limpiarCacheActas==='function')limpiarCacheActas();
      if(typeof window.mv524LimpiarSnapshotActas==='function')window.mv524LimpiarSnapshotActas();
      aviso('Acta '+orden.numero+' registrada en Trujillo. Pendiente de validación.');
    }
    el.verificar.onclick=async()=>{
      if(ocupada||!incierta||!orden||!vigente())return;
      ocupada=true;pintar();aviso('Consultando el registro sin reenviar el archivo…');
      try{
        const r=await enviar('comprobar',{ref:orden.ref});
        if(vigente())comprobar(r);
      }catch(e){if(vigente())aviso(e.rechazada?e.message:'No se recibió confirmación. Revisa el historial antes de repetir la carga.',true);}
      finally{ocupada=false;pintar();}
    };
    form.onsubmit=async ev=>{
      ev.preventDefault();
      if(ocupada||incierta||lista||!orden||!vigente()||!el.pdf.files.length)return;
      if(el.orden.value.trim().toUpperCase()!==orden.orden.toUpperCase() || el.numero.value.trim()!==orden.numero){
        invalidar();aviso('Los datos cambiaron. Vuelve a buscar la orden.',true);return;
      }
      const file=el.pdf.files[0];
      ocupada=true;pintar();aviso('Revisando el PDF…');
      let enviada=false;
      try{
        const raw=await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(String(reader.result||'').split(',')[1]||'');
          reader.onerror=reader.onabort=()=>reject(Error('No se pudo leer el archivo.'));
          reader.readAsDataURL(file);
        });
        if(!raw.startsWith('JVBERi0'))throw Error('Selecciona un archivo PDF válido.');
        if(!vigente())return;
        aviso('Guardando el acta. Mantén abierta esta pantalla…');
        enviada=true;
        const r=await enviar('guardar',{ref:orden.ref,archivoBase64:raw});
        if(vigente())comprobar(r);
      }catch(e){
        if(!vigente())return;
        if(!enviada||e.rechazada)aviso(e.message,true);
        else comprobar(null);
      }finally{ocupada=false;pintar();}
    };
    pintar();
  }

  window.addEventListener('storage',e=>{
    if(e.key===null||e.key===claveIngreso||e.key==='usuario'||e.key==='perfil')montar();
  });
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',observar,{once:true});
  else observar();
})();
