/* MI VISUAL V657 · Lecturas de datos automáticos del técnico.
   Una petición por fuente. El formulario maneja el respaldo y el reintento
   manual. Guardado, permisos y otras acciones pasan por la API original. */
(function(){
  "use strict";
  if(window.MV544_ACTAS_TECNICO_RESILIENTE_OK)return;
  window.MV544_ACTAS_TECNICO_RESILIENTE_OK=true;
  window.MV543_ACTAS_TECNICO_RESILIENTE_OK=true;

  const enCursoAuto=new Map();
  const lecturas=new Set(["consultarDatosAutomaticosActa","buscarOrdenFinalizadaActaWinV517D"]);

  function txt(v){return String(v==null?"":v).trim();}
  function norm(v){
    return txt(v).toUpperCase().normalize("NFD")
      .replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim();
  }
  function esTecnico(){return norm(localStorage.getItem("perfil"))==="TECNICO";}
  async function getDirecto(payload,tiempoMs){
    const base=window.API_ACTAS||window.MI_VISUAL_API_URL;
    if(!base)throw new Error("API de Gestión de Actas no disponible");
    const p=Object.assign({},payload||{});
    delete p.__forzar;
    p._v657=Date.now()+"-"+Math.random().toString(36).slice(2);

    if(typeof window.mv336ApiGet==="function"){
      return await window.mv336ApiGet(base,p,{intentos:1,tiempoMs:tiempoMs});
    }

    const u=new URL(base);
    Object.entries(p).forEach(([k,v])=>{
      if(v!==undefined&&v!==null&&v!=="")u.searchParams.set(k,typeof v==="object"?JSON.stringify(v):String(v));
    });
    const c=typeof AbortController==="function"?new AbortController():null;
    const timer=c?setTimeout(()=>c.abort(),tiempoMs):null;
    try{
      const r=await fetch(u.toString(),{
        method:"GET",cache:"no-store",redirect:"follow",
        headers:{"Accept":"application/json"},signal:c?c.signal:undefined
      });
      const raw=(await r.text()).trim();
      if(!r.ok)throw new Error("HTTP "+r.status);
      if(!raw||/<!doctype|<html|accounts\.google|google drive/i.test(raw))throw new Error("Respuesta inválida");
      const d=JSON.parse(raw);
      if(!d||d.ok===false)throw new Error((d&&d.error)||"No se pudo consultar los datos automáticos");
      return d;
    }finally{if(timer)clearTimeout(timer);}
  }

  function consultarAutoRapido(p){
    // __forzar exige una lectura actual, pero no dos peticiones simultáneas.
    const clave=JSON.stringify([p.accion,p.usuario,localStorage.getItem("cuadrilla"),
      localStorage.getItem("sede"),p.codigoOrden,p.codigoPedido,p.identificador]);
    if(enCursoAuto.has(clave))return enCursoAuto.get(clave);
    const tiempoMs=p.accion==="consultarDatosAutomaticosActa"?25000:30000;
    const tarea=getDirecto(p,tiempoMs).finally(()=>enCursoAuto.delete(clave));
    enCursoAuto.set(clave,tarea);
    return tarea;
  }

  function instalar(){
    if(!esTecnico())return false;
    if(typeof window.apiActas!=="function")return false;
    if(window.apiActas.__mv544Auto)return true;

    const original=window.apiActas;
    const apiV544=async function(payload){
      const p=Object.assign({},payload||{});
      if(esTecnico()&&lecturas.has(p.accion)){
        return await consultarAutoRapido(p);
      }
      return await original(p);
    };
    apiV544.__mv544Auto=true;
    apiV544.__base=original;
    window.apiActas=apiV544;
    try{apiActas=apiV544;}catch(_){}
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
    const timer=setInterval(function(){if(instalar())clearInterval(timer);},700);
    setTimeout(function(){try{clearInterval(timer);}catch(_){}},15000);
  }
})();
