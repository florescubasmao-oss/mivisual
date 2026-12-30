/* ============================================================
   MI VISUAL V661 - ACTAS TECNICO / INICIO RAPIDO SIN BLOQUEO

   Alcance:
   - SOLO perfil TECNICO.
   - Evita consultar automáticamente todo el historial al abrir Gestión de Actas.
   - El técnico puede subir PDF de inmediato.
   - "Actualizar vista" conserva la consulta vigente y fuerza historial.
   - Si ya existe historial cargado en memoria reciente, lo reutiliza.
   - NO modifica backend, Drive, guardado, validaciones, estados ni permisos.
============================================================ */
(function(){
  "use strict";
  if(window.MV593_ACTAS_TECNICO_INICIO_RAPIDO_OK)return;
  window.MV593_ACTAS_TECNICO_INICIO_RAPIDO_OK=true;

  const CACHE_MS=2*60*1000;
  let instalado=false;
  let ultimaCargaOk=0,ultimoContexto="",ultimoListado=null;

  // Las lecturas de otro usuario y las anteriores a una escritura no se reutilizan.
  function contexto(){
    return JSON.stringify([localStorage.getItem("usuario"),localStorage.getItem("perfil"),
      localStorage.getItem("sede"),localStorage.getItem("cuadrilla"),
      typeof revisionLecturaActas==="number"?revisionLecturaActas:0]);
  }

  function norm(v){
    return String(v==null?"":v).toUpperCase().normalize("NFD")
      .replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim();
  }

  function esTecnico(){
    return norm(localStorage.getItem("perfil"))==="TECNICO";
  }

  function pintarInicioRapido(){
    const lista=document.getElementById("actasLista");
    const resumen=document.getElementById("actasResumen");
    if(resumen)resumen.innerHTML="";
    if(!lista)return;
    lista.innerHTML=`
      <div class="actas-card" style="background:#eff6ff;border:1px solid #93c5fd;color:#1e3a8a;line-height:1.45">
        <span style="font-size:13px">Puedes subir tus PDF de inmediato. Para consultar actas anteriores, abre el historial.</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          <button class="actas-btn sec" type="button" onclick="cargarActas({forzar:true})">Ver historial</button>
        </div>
      </div>`;
  }

  function reutilizarHistorial(){
    const actas=Array.isArray(window._actasTodas)?window._actasTodas:null;
    if(!actas||!actas.length||actas!==ultimoListado||contexto()!==ultimoContexto||!ultimaCargaOk||Date.now()-ultimaCargaOk>CACHE_MS)return false;
    try{
      if(typeof window.construirFiltrosActas==="function")window.construirFiltrosActas(actas);
      if(typeof window.aplicarFiltrosActas==="function")window.aplicarFiltrosActas({});
      return true;
    }catch(_){
      return false;
    }
  }

  function instalar(){
    if(instalado||!esTecnico()||typeof window.cargarActas!=="function")return false;
    const base=window.cargarActas;
    if(base.__mv593)return true;
    // La instalación puede adelantarse al primer acceso del técnico.
    // V557 debe quedar disponible para «Ver historial» y «Actualizar vista».
    if(window.MV557_ACTAS_TECNICO_APERTURA_OK && !base.__mv557)return false;

    const nuevo=async function(opciones){
      const opts=opciones||{};
      if(!esTecnico())return await base.apply(this,arguments);

      if(!opts.forzar){
        if(reutilizarHistorial())return;
        window._actasTodas=null;
        ultimoListado=null;
        pintarInicioRapido();
        return {ok:true,omitidoInicio:true,version:"V593-ACTAS-TECNICO-INICIO-RAPIDO"};
      }

      const contextoInicial=contexto(),lista=document.getElementById("actasLista");
      const antes=window._actasTodas;
      ultimaCargaOk=0;
      const resultado=await base.apply(this,arguments);
      if(lista && document.getElementById("actasLista")===lista && contextoInicial===contexto() &&
         Array.isArray(window._actasTodas) && window._actasTodas!==antes){
        ultimoListado=window._actasTodas;
        ultimoContexto=contextoInicial;
        ultimaCargaOk=Date.now();
      }
      return resultado;
    };

    // El gancho de V557 se ejecuta también al entrar. Conservar su marca
    // evita que instale un segundo lector por encima del inicio rápido.
    nuevo.__mv557=!!base.__mv557;
    nuevo.__mv563=!!base.__mv563;
    nuevo.__mv593=true;
    nuevo.__base=base;
    window.cargarActas=nuevo;
    try{cargarActas=nuevo;}catch(_){}
    instalado=true;
    console.log("MI VISUAL V593: inicio rápido de Actas Técnico activo.");
    return true;
  }

  const previo=window.mv339Antes_mostrarGestionActas;
  window.mv339Antes_mostrarGestionActas=function(){
    if(typeof previo==="function"){
      try{previo.apply(this,arguments);}catch(_){}
    }
    instalar();
  };

  if(!instalar()){
    const timer=setInterval(function(){if(instalar())clearInterval(timer);},300);
    setTimeout(function(){try{clearInterval(timer);}catch(_){}},15000);
  }
})();