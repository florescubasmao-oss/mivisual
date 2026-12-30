// MI VISUAL - Gestión de Actas V340: carga única, GET seguro, caché breve y error unificado

const API_ACTAS = (window.MI_VISUAL_API_URL || "https://script.google.com/macros/s/AKfycbwugGpuEMcJYFsDNS1hkcdZXJ92PUvXNv5ttpktyhZWv2fWB7ceCZNkfIFYxAs5wsgN/exec");
const ACTAS_CACHE_MS = 90 * 1000;
const ACTAS_CACHE_MEMORIA = new Map();
const ACTAS_PETICIONES_EN_CURSO = new Map();
let revisionLecturaActas = 0;
const ACTAS_LECTURAS_GET = new Set([
    "cargarGestionActas",
    "listarActasEscaneadas",
    "resumenActasEscaneadas",
    "listarCuadrillasActasFaltantes",
    "consultarDatosAutomaticosActa",
    "buscarOrdenFinalizadaActaWinV517D",
    "listarTiposPartidaActas",
    "listarCargosActas"
]);

function claveCacheActas(payload){
    const limpio = Object.assign({}, payload || {});
    delete limpio.__forzar;
    return JSON.stringify(Object.keys(limpio).sort().reduce((r,k)=>{r[k]=limpio[k];return r;},{}));
}

function limpiarCacheActas(){
    revisionLecturaActas++;
    ACTAS_CACHE_MEMORIA.clear();
}

// V662: un cambio en los datos permite renovar la lista. Un cambio de sesión no.
class LecturaActasDesactualizada extends Error {
    constructor(){
        super("Se actualizaron las actas. Vuelve a consultar la lista.");
    }
}

function contextoJefaturaActas(u){
    return JSON.stringify([u,localStorage.getItem("nivel"),localStorage.getItem("estado")]);
}

function usuarioActualActas(){
    return {
        usuario: localStorage.getItem("usuario") || "",
        perfil: normalizarActas(localStorage.getItem("perfil")),
        sede: normalizarActas(localStorage.getItem("sede")),
        cuadrilla: localStorage.getItem("cuadrilla") || ""
    };
}

function normalizarActas(txt){
    return (txt || "").toString().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}

function esJefaturaActas(perfil){
    const p = normalizarActas(perfil);
    return p === "JEFATURA" || p === "ADMIN" || p === "ADMINISTRADOR";
}

function esAlmacenActas(perfil){
    return normalizarActas(perfil) === "ALMACEN";
}

function esJefaturaAlmacenActas(perfil){
    return normalizarActas(perfil) === "JEFATURA ALMACEN";
}

function esPerfilConsultaActas(perfil){
    const p = normalizarActas(perfil);
    if(p === "SUPERVISOR") return true;
    if(p.includes("GERENCIA")) return true;
    if(p.includes("JEFATURA") && p !== "JEFATURA ALMACEN") return true;
    return p === "ADMIN" || p === "ADMINISTRADOR";
}

function esPerfilConsultaActasPorSedes(perfil){
    const p = normalizarActas(perfil);
    return esPerfilConsultaActas(p) && p !== "SUPERVISOR";
}

function esPerfilJefaturaFiltroActas(perfil){
    const p = normalizarActas(perfil);
    return p.includes("JEFATURA") || p.includes("GERENCIA") || p === "ADMIN" || p === "ADMINISTRADOR";
}

function fechaIsoFiltroActas(valor){
    if(!valor) return "";
    const txt = valor.toString().trim();
    if(/^\d{4}-\d{2}-\d{2}$/.test(txt)) return txt;
    if(/^\d{2}\/\d{2}\/\d{4}$/.test(txt)){
        const [d,m,y] = txt.split("/");
        return `${y}-${m}-${d}`;
    }
    const d = new Date(txt);
    if(isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Lima",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
}

// V612: filtro de solo lectura basado en los estados de la tarjeta.
function estadoDetalleFiltroActas(a){
    if(esActaFaltantePendiente(a)) return "FALTANTE";
    const jef = normalizarActas(a.resultadoJefatura);
    const alm = normalizarActas(a.resultadoAlmacen);
    if(estaFinalizadaActa(a)) return "FINALIZADA";
    if(jef === "OBSERVADO") return "OBSERVADA_JEFATURA";
    if(alm === "OBSERVADO" || normalizarActas(a.estadoVisibleTecnico) === "OBSERVADO") return "OBSERVADA_ALMACEN";
    if(alm === "CORRECTO") return "PENDIENTE_JEFATURA";
    return "PENDIENTE_ALMACEN";
}
function estadoFiltroActas(a){
    const detalle = estadoDetalleFiltroActas(a);
    if(detalle.startsWith("OBSERVADA_")) return "OBSERVADA";
    if(detalle.startsWith("PENDIENTE_")) return "PENDIENTE";
    return detalle;
}
function coincideEstadoFiltroActas(a, filtro){
    if(!filtro) return true;
    const detalle = estadoDetalleFiltroActas(a);
    if(filtro === "ENTREGADA_FISICA") return normalizarActas(a.estadoEntregaFisica) === "ENTREGADA";
    if(filtro === "PENDIENTE_ENTREGA_FISICA") return normalizarActas(a.estadoEntregaFisica) !== "ENTREGADA";
    return filtro === detalle || filtro === estadoFiltroActas(a);
}

function limpiarHtmlActas(txt){
    return (txt || "").toString()
        .replace(/&/g,"&amp;")
        .replace(/</g,"&lt;")
        .replace(/>/g,"&gt;")
        .replace(/"/g,"&quot;")
        .replace(/'/g,"&#039;");
}


const TIPOS_INSTALACION_ACTAS = [
    "INSTALACION Y ACTIVACION DE ABONADOS EN CONDOMINIOS",
    "INSTALACION Y ACTIVACION DE ABONADOS EN RESIDENCIALES"
];

function esPartidaInstalacionActas(tipo){
    const t = normalizarActas(tipo);
    return TIPOS_INSTALACION_ACTAS.includes(t);
}

function inferirTipoEjecucionActas(){
    const u = usuarioActualActas();
    const cuad = normalizarActas(u.cuadrilla);
    if(cuad.includes("SGA") || cuad.includes("VISITA TECNICA") || cuad.includes("VISITA TÉCNICA")) return "VISITA TECNICA";
    return "INSTALACION";
}

function etiquetaValidacionActas(valor, tipo){
    const v = normalizarActas(valor);
    if(v === "CORRECTO") return `<span class="actas-badge actas-fin">CORRECTO</span>`;
    if(v === "OBSERVADO") return `<span class="actas-badge actas-obs">OBSERVADO</span>`;
    return `<span class="actas-badge actas-pend">PENDIENTE</span>`;
}

function etiquetaEntregaFisicaActas(valor){
    const v = normalizarActas(valor || "PENDIENTE");
    if(v === "ENTREGADA") return `<span class="actas-badge actas-fin">ENTREGADA</span>`;
    return `<span class="actas-badge actas-pend">PENDIENTE</span>`;
}

function fechaVisibleActas(valor){
    if(!valor) return "-";
    const txt = valor.toString().trim();
    if(/^\d{4}-\d{2}-\d{2}$/.test(txt)){
        const p = txt.split("-");
        return `${p[2]}/${p[1]}/${p[0]}`;
    }
    if(txt.includes("T")){
        const d = new Date(txt);
        if(!isNaN(d.getTime())) return new Intl.DateTimeFormat("es-PE",{timeZone:"America/Lima",day:"2-digit",month:"2-digit",year:"numeric"}).format(d);
    }
    return txt;
}

function estadoGeneralActas(a){
    if(estaFinalizadaActa(a)) return `<span class="actas-badge actas-fin">FINALIZADO</span>`;
    if(estaObservadaActa(a)) return `<span class="actas-badge actas-obs">OBSERVADO</span>`;
    return `<span class="actas-badge actas-pend">PENDIENTE</span>`;
}

async function apiActas(payload){
    const solicitud = Object.assign({}, payload || {});
    const forzar = !!solicitud.__forzar;
    delete solicitud.__forzar;
    const esLectura = ACTAS_LECTURAS_GET.has(solicitud.accion);
    const jefatura = esLectura && esJefaturaAlmacenActas(usuarioActualActas().perfil);
    const consultaGestion = jefatura && solicitud.accion === "cargarGestionActas";
    const lecturaAmplia = consultaGestion || (jefatura && ["listarActasEscaneadas","listarCargosActas"].includes(solicitud.accion));
    // La lectura de la hoja puede superar 30 s. Dejarla terminar en lugar de iniciar otra igual.
    const tiempoMs = lecturaAmplia ? 90000 : 30000;
    const revision = revisionLecturaActas;
    const sesionLectura = lecturaAmplia ? contextoJefaturaActas(usuarioActualActas()) : "";
    const contexto = lecturaAmplia ? JSON.stringify([sesionLectura,revision]) : "";
    const clave = esLectura ? contexto + claveCacheActas(solicitud) : "";
    const ahora = Date.now();
    const cacheado = esLectura ? ACTAS_CACHE_MEMORIA.get(clave) : null;

    if(esLectura && !forzar && cacheado && ahora - cacheado.fecha < ACTAS_CACHE_MS){
        return cacheado.data;
    }
    if(esLectura && (!forzar || consultaGestion) && ACTAS_PETICIONES_EN_CURSO.has(clave)){
        return ACTAS_PETICIONES_EN_CURSO.get(clave);
    }

    const ejecutarLectura = async function(){
        try{
            let data;
            if(typeof mv336ApiGet === "function"){
                try{
                    data = await mv336ApiGet(API_ACTAS, solicitud, {intentos:lecturaAmplia ? 1 : 2, tiempoMs});
                }catch(error){
                    // Solo Actas: ultimo intento GET ante 404 con URL nueva.
                    if(!/\(404\)/.test(String(error && error.message || "")))throw error;
                    const nuevaConsulta=Object.assign({},solicitud,{
                        _actasConsulta:Date.now()+"-"+Math.random().toString(36).slice(2)
                    });
                    data = await mv336ApiGet(API_ACTAS, nuevaConsulta, {intentos:1, tiempoMs});
                }
            }else{
                const parametros = new URLSearchParams();
                Object.entries(solicitud).forEach(([k,v])=>{
                    if(v !== undefined && v !== null && v !== "") parametros.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
                });
                const url = API_ACTAS + (API_ACTAS.includes("?") ? "&" : "?") + parametros.toString();
                const controlador = typeof AbortController === "function" ? new AbortController() : null;
                const temporizador = controlador ? setTimeout(()=>controlador.abort(),tiempoMs) : null;
                try{
                    const res = await fetch(url,{method:"GET",cache:"no-store",redirect:"follow",headers:{"Accept":"application/json"},signal:controlador?controlador.signal:undefined});
                    const texto = (await res.text()).trim();
                    if(!res.ok) throw new Error(`No se pudo conectar con Gestión de Actas (${res.status}).`);
                    if(/^MI VISUAL API OK$/i.test(texto)) throw new Error("La versión publicada de Apps Script aún no reconoce la lectura de Actas.");
                    if(/<!doctype|<html|google drive|accounts\.google/i.test(texto)) throw new Error("Google devolvió una página externa en lugar de los datos.");
                    try{ data=JSON.parse(texto); }catch(_){ throw new Error("Gestión de Actas devolvió una respuesta inválida."); }
                }finally{
                    if(temporizador) clearTimeout(temporizador);
                }
            }
            if(!data || data.ok === false) throw new Error((data && data.error) || "No se pudo completar la consulta de Actas.");
            if(lecturaAmplia && sesionLectura !== contextoJefaturaActas(usuarioActualActas())){
                throw new Error("Cambió la sesión. Vuelve a abrir Gestión de Actas.");
            }
            if(consultaGestion && (!Array.isArray(data.actas) || data.ok !== true || data.__cacheVencida ||
                (data.perfil && !esJefaturaAlmacenActas(data.perfil)) ||
                (data.registros != null && Number(data.registros) !== data.actas.length))){
                throw new Error("No se pudo confirmar el listado de actas. Actualiza la vista.");
            }
            if(lecturaAmplia && revision !== revisionLecturaActas) throw new LecturaActasDesactualizada();
            ACTAS_CACHE_MEMORIA.set(clave,{fecha:Date.now(),data});
            return data;
        }catch(error){
            // Ante una falla breve, conserva la última vista disponible en memoria.
            if(!lecturaAmplia && cacheado && cacheado.data) return Object.assign({},cacheado.data,{__cacheVencida:true});
            if(error && error.name === "AbortError") throw new Error("La consulta de Actas tardó demasiado. Pulse Actualizar vista.");
            throw error;
        }finally{
            ACTAS_PETICIONES_EN_CURSO.delete(clave);
        }
    };

    if(esLectura){
        const promesa = ejecutarLectura();
        ACTAS_PETICIONES_EN_CURSO.set(clave,promesa);
        return promesa;
    }

    const controlador = typeof AbortController === "function" ? new AbortController() : null;
    const temporizador = controlador ? setTimeout(() => controlador.abort(), 60000) : null;
    try{
        const res = await fetch(API_ACTAS, {
            method: "POST",
            headers:{"Content-Type":"text/plain;charset=UTF-8","Accept":"application/json"},
            body: JSON.stringify(solicitud),
            cache:"no-store",
            redirect:"follow",
            signal: controlador ? controlador.signal : undefined
        });
        const texto = (await res.text()).trim();
        if(!res.ok) throw new Error("La API de Gestión de Actas no está disponible temporalmente.");
        if(/^MI VISUAL API OK$/i.test(texto)) throw new Error("No se recibió la confirmación de la operación. Revise la lista antes de repetirla.");
        if(/<!doctype|<html|google drive|accounts\.google/i.test(texto)) throw new Error("Google devolvió una página externa. Revise la lista antes de repetir la operación.");
        let data;
        try{ data = JSON.parse(texto); }catch(_){ throw new Error("La API devolvió una respuesta inválida. Revise la lista antes de repetir la operación."); }
        if(!data.ok) throw new Error(data.error || "Error en Gestión de Actas");
        limpiarCacheActas();
        return data;
    }catch(error){
        if(error && error.name === "AbortError") throw new Error("La operación tardó demasiado. Revise la lista antes de repetirla.");
        throw error;
    }finally{
        if(temporizador) clearTimeout(temporizador);
    }
}

function estiloActas(){
    return `<style id="styleActas">
        .actas-wrap{max-width:1100px;margin:0 auto;padding:14px;}
        .actas-head{background:linear-gradient(135deg,#0f172a,#1d4ed8);color:white;border-radius:18px;padding:18px;margin-bottom:14px;box-shadow:0 10px 24px rgba(15,23,42,.20);}
        .actas-head h2{margin:0 0 6px;font-size:22px;}
        .actas-head p{margin:0;opacity:.92;font-size:13px;line-height:1.4;}
        .actas-actions{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0;}
        .actas-alcance{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;padding:12px 14px;border-radius:12px;background:#e0f2fe;color:#0c4a6e;font-size:13px;}
        .actas-alcance strong{display:block;font-size:15px;margin-bottom:3px;}
        .actas-wrap[data-vista="pendientes"] #actasResumen,
        .actas-wrap[data-vista="pendientes"] #mv480BtnDescargar,
        .actas-wrap[data-vista="pendientes"] .mv480-descarga-titulo,
        .actas-wrap[data-vista="pendientes"] #mv480ConteoActas{display:none!important}
        .actas-btn{border:0;border-radius:12px;padding:10px 13px;font-weight:900;cursor:pointer;box-shadow:0 4px 12px rgba(15,23,42,.12);text-decoration:none;display:inline-block;font-size:13px;}
        .actas-btn.ok{background:#16a34a;color:white;}
        .actas-btn.warn{background:#f59e0b;color:#111827;}
        .actas-btn.sec{background:#e5e7eb;color:#111827;}
        .actas-btn.danger{background:#dc2626;color:white;}
        .actas-btn.blue{background:#1d4ed8;color:white;}
        .actas-btn:disabled{opacity:.55;cursor:not-allowed;}
        .actas-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}
        .actas-field label{display:block;font-size:13px;font-weight:900;color:#ffffff;margin-bottom:5px;text-shadow:0 1px 2px rgba(0,0,0,.25);}
        .actas-field input,.actas-field select,.actas-field textarea{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:12px;padding:10px;font-size:14px;background:#ffffff;color:#111827;font-weight:700;}
        .actas-field input:disabled{background:#f8fafc;color:#0f172a;opacity:1;}
        .actas-field select option{color:#111827;background:#ffffff;}
        .actas-card{background:white;border:1px solid #e5e7eb;border-radius:16px;padding:14px;margin-bottom:12px;box-shadow:0 6px 16px rgba(15,23,42,.08);color:#111827;}
        .actas-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:12px;}
        .actas-kpi{background:#f8fafc;border:1px solid #e5e7eb;border-radius:14px;padding:12px;text-align:center;}
        .actas-kpi b{display:block;font-size:22px;color:#0f172a;}
        .actas-kpi span{font-size:12px;color:#64748b;font-weight:900;}
        .actas-table{width:100%;border-collapse:collapse;font-size:13px;background:white;border-radius:14px;overflow:hidden;}
        .actas-table th{background:#0f172a;color:#ffffff;text-align:left;padding:10px 9px;font-size:13px;font-weight:900;}
        .actas-table td{border-bottom:1px solid #e5e7eb;padding:10px 9px;vertical-align:top;color:#111827;background:#ffffff;}
        .actas-table a{color:#1d4ed8;font-weight:900;}
        .actas-empty{text-align:center;color:#64748b;font-weight:900;padding:16px;background:#f8fafc;}
        .actas-badge{display:inline-block;padding:4px 8px;border-radius:999px;font-size:11px;font-weight:900;margin:1px;}
        .actas-pend{background:#fef3c7;color:#92400e;}
        .actas-fin{background:#dcfce7;color:#166534;}
        .actas-obs{background:#fee2e2;color:#991b1b;}
        .actas-okalm{background:#dbeafe;color:#1e40af;}
        .actas-msg{padding:10px;border-radius:12px;margin:10px 0;font-weight:800;line-height:1.35;}
        .actas-msg.ok{background:#dcfce7;color:#166534;}
        .actas-msg.err{background:#fee2e2;color:#991b1b;}
        .actas-msg.info{background:#e0f2fe;color:#075985;}
        .actas-small{font-size:12px;color:#64748b;font-weight:700;line-height:1.35;}
        .actas-dual{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0;}
        .actas-statebox{border:1px solid #e5e7eb;border-radius:12px;padding:9px;background:#f8fafc;}
        .actas-statebox b{display:block;font-size:11px;color:#64748b;margin-bottom:5px;text-transform:uppercase;letter-spacing:.3px;}
        .actas-sede{border:1px solid #cbd5e1;border-radius:16px;background:#fff;margin:0 0 12px;overflow:hidden;box-shadow:0 6px 16px rgba(15,23,42,.07);}
        .actas-sede>summary{cursor:pointer;list-style:none;padding:14px 16px;background:#0f172a;color:#fff;font-weight:900;display:flex;justify-content:space-between;align-items:center;gap:10px;}
        .actas-sede>summary::-webkit-details-marker,.actas-proceso>summary::-webkit-details-marker{display:none;}
        .actas-sede>summary:after,.actas-proceso>summary:after{content:'▾';font-size:14px;}
        .actas-sede:not([open])>summary:after,.actas-proceso:not([open])>summary:after{content:'▸';}
        .actas-sede-body{padding:12px;}
        .actas-proceso{border:1px solid #e5e7eb;border-radius:14px;background:#f8fafc;margin-bottom:10px;overflow:hidden;}
        .actas-proceso>summary{cursor:pointer;list-style:none;padding:12px 14px;font-weight:900;color:#0f172a;display:flex;justify-content:space-between;align-items:center;gap:10px;background:#e2e8f0;}
        .actas-proceso-body{padding:10px;}
        .actas-count{background:#dbeafe;color:#1e40af;border-radius:999px;padding:3px 8px;font-size:11px;font-weight:900;}
        .actas-process-card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:8px;margin-bottom:7px;}
        .actas-process-head{display:flex;justify-content:space-between;align-items:flex-start;gap:6px;margin-bottom:4px;}
        .actas-process-head .mv614-check{display:inline-flex;align-items:center;gap:6px;padding:6px 8px;margin-bottom:5px;border-radius:8px;background:#dbeafe;color:#1e3a8a;font-size:12px;font-weight:800;cursor:pointer;}
        .actas-process-head .mv614-checkbox{width:18px;height:18px;margin:0;accent-color:#166534;cursor:pointer;}
        .actas-process-head .mv614-check:has(:checked){background:#dcfce7;color:#166534;}
        .actas-process-head .mv658-directa{display:inline-block;font-size:11px;color:#854d0e;margin:0 0 5px 6px;}
        .actas-process-meta{font-size:10px;color:#64748b;line-height:1.25;}
        .actas-card-title{font-size:12px;font-weight:900;color:#0f172a;}
        .actas-unified-states{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:6px 0;}
        .actas-unified-state{background:#f8fafc;border:1px solid #e5e7eb;border-radius:9px;padding:6px 7px;min-height:42px;}
        .actas-unified-state b{display:block;font-size:9px;color:#64748b;text-transform:uppercase;margin-bottom:3px;}
        .actas-action-label{font-size:9px;font-weight:900;color:#475569;text-transform:uppercase;margin:0 0 4px;}
        .actas-compact-actions{display:flex;gap:4px;flex-wrap:wrap;align-items:center;}
        .actas-compact-actions .actas-btn{padding:6px 8px;border-radius:8px;font-size:10px;line-height:1.05;}
        .actas-validation-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px;align-items:start;}
        .actas-validation-col{border:1px dashed #cbd5e1;border-radius:9px;padding:6px;background:#fff;min-height:52px;}
        .actas-primary-actions{margin-top:5px;}
        .actas-faltante{border:2px solid #f59e0b!important;background:#fff7ed!important;box-shadow:0 6px 16px rgba(245,158,11,.18)!important;}
        .actas-faltante .actas-unified-state,.actas-faltante .actas-statebox{background:#fffbeb;border-color:#fdba74;}
        .actas-faltante-tag{display:inline-block;background:#f97316;color:#fff;border-radius:999px;padding:4px 8px;font-size:10px;font-weight:900;margin-bottom:5px;}
        .actas-btn.orange{background:#f97316;color:#fff;}
        .actas-status-green{border:2px solid #22c55e!important;background:#f0fdf4!important;box-shadow:0 6px 16px rgba(34,197,94,.13)!important;}
        .actas-status-yellow{border:2px solid #f59e0b!important;background:#fffbeb!important;box-shadow:0 6px 16px rgba(245,158,11,.13)!important;}
        .actas-status-red{border:2px solid #ef4444!important;background:#fef2f2!important;box-shadow:0 6px 16px rgba(239,68,68,.13)!important;}
        .actas-status-orange{border:2px solid #f97316!important;background:#fff7ed!important;box-shadow:0 6px 16px rgba(249,115,22,.16)!important;}
        .actas-read-card{border-radius:12px;padding:10px 12px;margin-bottom:8px;}
        .actas-read-main{display:grid;grid-template-columns:minmax(120px,1.1fr) minmax(110px,1fr) minmax(90px,.8fr);gap:8px;align-items:center;}
        .actas-read-main b{font-size:12px;color:#0f172a;}
        .actas-read-main span{font-size:11px;color:#475569;}
        .actas-read-cuadrilla{margin-top:8px;padding:8px 10px;border:1px solid rgba(148,163,184,.35);border-radius:9px;background:rgba(255,255,255,.78);}
        .actas-read-cuadrilla span{display:block;font-size:9px;font-weight:900;color:#64748b;text-transform:uppercase;margin-bottom:3px;}
        .actas-read-cuadrilla b{display:block;font-size:12px;line-height:1.3;color:#0f172a;}
        .actas-read-states{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:7px;}
        .actas-read-state{border:1px solid rgba(148,163,184,.35);border-radius:9px;padding:6px 8px;background:rgba(255,255,255,.72);}
        .actas-read-state small{display:block;font-size:9px;font-weight:900;color:#64748b;text-transform:uppercase;margin-bottom:2px;}
        .actas-read-action{display:flex;justify-content:flex-end;gap:6px;flex-wrap:wrap;margin-top:8px;}
        .actas-read-action .actas-btn{min-width:150px;text-align:center;}
        .actas-btn.is-disabled{background:#e2e8f0;color:#64748b;box-shadow:none;cursor:not-allowed;}
        .actas-fecha-note{margin-top:7px;padding:7px 9px;border-radius:9px;font-size:10px;font-weight:900;line-height:1.3;}
        .actas-fecha-note.pendiente{background:#fff7ed;color:#9a3412;border:1px solid #fdba74;}
        .actas-fecha-note.requiere{background:#fef2f2;color:#991b1b;border:1px solid #fca5a5;}

        @media(max-width:520px){.actas-validation-grid{grid-template-columns:1fr}.actas-unified-states{grid-template-columns:1fr 1fr}.actas-compact-actions .actas-btn{font-size:9px;padding:6px 7px;}}
        .actas-readonly{background:#f1f5f9;color:#475569;border-radius:10px;padding:8px 10px;font-size:12px;font-weight:800;margin-top:8px;}
        .actas-auto-card{grid-column:1/-1;background:linear-gradient(135deg,#0f172a,#1e3a5f);border:1px solid rgba(255,255,255,.18);border-radius:16px;padding:12px;color:#fff;}
        .actas-auto-title{font-size:12px;font-weight:900;text-transform:uppercase;letter-spacing:.35px;margin-bottom:9px;color:#bae6fd;}
        .actas-auto-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;}
        .actas-auto-item{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.10);border-radius:11px;padding:8px 9px;min-height:48px;}
        .actas-auto-item span{display:block;font-size:9px;font-weight:900;text-transform:uppercase;color:#cbd5e1;margin-bottom:3px;}
        .actas-auto-item b{display:block;font-size:12px;line-height:1.2;color:#fff;word-break:break-word;}
        .actas-auto-status{margin-top:8px;font-size:11px;font-weight:800;color:#dbeafe;}
        .actas-auto-status.ok{color:#bbf7d0;}
        .actas-auto-status.warn{color:#fde68a;}
        .actas-auto-status .actas-btn{display:block;margin-top:8px;min-height:44px;}
        .actas-filters{background:#ffffff;border:1px solid #cbd5e1;border-radius:16px;padding:12px;margin:0 0 12px;box-shadow:0 6px 16px rgba(15,23,42,.07);color:#111827;}
        .actas-filters-title{font-size:13px;font-weight:900;color:#0f172a;margin:0 0 9px;display:flex;align-items:center;gap:6px;}
        .actas-filters-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;align-items:end;}
        .actas-filters-grid.tech{grid-template-columns:repeat(3,minmax(0,1fr));}
        .actas-filter-field label{display:block;font-size:10px;font-weight:900;color:#475569;text-transform:uppercase;letter-spacing:.25px;margin-bottom:4px;}
        .actas-filter-field input,.actas-filter-field select{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:10px;padding:9px 10px;background:#fff;color:#0f172a;font-size:12px;font-weight:800;}
        .actas-filter-actions{display:flex;align-items:end;}
        .actas-filter-actions .actas-btn{width:100%;padding:9px 10px;}
        .actas-filter-result{margin-top:8px;font-size:11px;color:#475569;font-weight:800;}
        .actas-upload-layout{display:block;}
        .actas-upload-main{min-width:0;}
        .actas-code-guide{background:#fff;border:1px solid #cbd5e1;border-radius:16px;padding:0;overflow:hidden;box-shadow:0 6px 16px rgba(15,23,42,.08);color:#111827;} .actas-code-guide-top{margin:0 0 12px;}
        .actas-code-guide>summary{cursor:pointer;list-style:none;padding:11px 12px;background:#e0f2fe;color:#075985;font-size:12px;font-weight:900;display:flex;justify-content:space-between;align-items:center;gap:8px;}
        .actas-code-guide>summary::-webkit-details-marker{display:none;}
        .actas-code-guide>summary:after{content:'▾';font-size:13px;}
        .actas-code-guide:not([open])>summary:after{content:'▸';}
        .actas-code-guide-body{padding:10px;}
        .actas-code-guide img{display:block;width:100%;height:auto;border-radius:10px;border:1px solid #e2e8f0;background:#fff;}
        .actas-code-guide p{margin:8px 0 0;font-size:11px;line-height:1.35;color:#475569;font-weight:700;}
        .actas-mobile{display:none;}
        @media(max-width:900px){.actas-filters-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
        @media(max-width:760px){.actas-grid,.actas-kpis{grid-template-columns:1fr 1fr}.actas-table{display:none}.actas-mobile{display:block}.actas-card{font-size:13px}.actas-head h2{font-size:20px}.actas-filters-grid,.actas-filters-grid.tech{grid-template-columns:repeat(2,minmax(0,1fr))}}
        @media(max-width:760px){.actas-auto-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
        .actas-masiva-card{background:#fff;border:1px solid #dbeafe;border-radius:16px;padding:14px;color:#111827;box-shadow:0 6px 16px rgba(15,23,42,.08);}
        .actas-masiva-summary{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin:10px 0;}
        .actas-masiva-kpi{border-radius:12px;padding:10px;text-align:center;background:#f8fafc;border:1px solid #e5e7eb;}
        .actas-masiva-kpi b{display:block;font-size:20px}.actas-masiva-kpi span{font-size:10px;font-weight:900;color:#64748b;}
        .actas-status-valida{color:#166534;font-weight:900}.actas-status-error{color:#991b1b;font-weight:900}.actas-status-info{color:#1d4ed8;font-weight:900}.actas-status-warn{color:#9a3412;font-weight:900}
        .actas-cargo-result{background:#ecfdf5;border:1px solid #86efac;border-radius:14px;padding:14px;margin-top:12px;color:#14532d;}
        .actas-cargos-history{background:#fff;border:1px solid #cbd5e1;border-radius:16px;margin:12px 0;overflow:hidden;color:#111827;}
        .actas-cargos-history>summary{cursor:pointer;list-style:none;padding:13px 15px;background:#e2e8f0;font-weight:900;display:flex;justify-content:space-between;align-items:center;}
        .actas-cargos-history>summary::-webkit-details-marker{display:none}.actas-cargos-history>summary:after{content:'▸'}.actas-cargos-history[open]>summary:after{content:'▾'}
        .actas-cargos-body{padding:12px}.actas-cargos-filtros{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-bottom:10px;}
        .actas-cargo-card{border:1px solid #e5e7eb;border-radius:12px;padding:10px;margin-bottom:8px;background:#f8fafc;display:grid;grid-template-columns:1.2fr 1.4fr .8fr auto;gap:8px;align-items:center;}
        @media(max-width:760px){.actas-masiva-summary{grid-template-columns:repeat(2,minmax(0,1fr))}.actas-cargos-filtros{grid-template-columns:repeat(2,minmax(0,1fr))}.actas-cargo-card{grid-template-columns:1fr}}
        @media(max-width:480px){.actas-grid,.actas-kpis,.actas-auto-grid,.actas-filters-grid,.actas-filters-grid.tech{grid-template-columns:1fr}}
    </style>`;
}

function mostrarGestionActas(){
    const u = usuarioActualActas();
    if(u.perfil === "TECNICO" && typeof window.mv519aPrepararIngresoActasTecnico === "function"){
        window.mv519aPrepararIngresoActasTecnico();
    }
    let subtitulo = "Registro y control documental de actas escaneadas.";
    if(u.perfil === "TECNICO") subtitulo = "Sube tus actas en PDF. Si son observadas, podrás reemplazar el archivo corregido.";
    if(u.perfil === "ALMACEN") subtitulo = "Carga de nuevas actas, corrección de PDF observados y primera validación documental de tu sede.";
    if(u.perfil === "SUPERVISOR") subtitulo = "Consulta de actas de tu sede: escaneo y entrega física. Solo lectura.";
    if(esJefaturaActas(u.perfil)) subtitulo = "Consulta general de actas: escaneo y entrega física. Solo lectura.";
    if(esPerfilConsultaActasPorSedes(u.perfil)) subtitulo = "Consulta general de actas agrupadas por sede. Solo lectura.";
    if(esJefaturaAlmacenActas(u.perfil)) subtitulo = "Gestión por sede: escaneo y entrega física en una sola tarjeta por acta.";

    mostrarPantalla(`
        ${estiloActas()}
        <div class="actas-wrap" ${esJefaturaAlmacenActas(u.perfil) ? 'id="actasGestionJefatura" data-vista="pendientes"' : ""}>
            <div class="actas-head">
                <h2>📄 Gestión de Actas</h2>
                <p>${subtitulo}</p>
            </div>
            ${esJefaturaAlmacenActas(u.perfil) ? `<div class="actas-alcance">
                <div id="actasAlcance" role="status"></div>
                <button type="button" class="actas-btn blue" id="actasCambiarVista" onclick="cargarActas({cambiarVista:true,forzar:true})">Ver todas las actas</button>
            </div>` : ""}
            <div class="actas-actions">
                ${(u.perfil === "TECNICO" || esAlmacenActas(u.perfil)) ? `<button class="actas-btn ok" onclick="mostrarFormularioActa()">+ Subir Acta PDF</button>` : ""}
                ${u.perfil === "TECNICO" ? `<button class="actas-btn blue" type="button" onclick="window.mv613MostrarLoteActas()">📄 Subir hasta 5 PDF</button>` : ""}
                ${(esAlmacenActas(u.perfil) || esJefaturaAlmacenActas(u.perfil)) ? `<button class="actas-btn orange" onclick="mostrarFormularioActaFaltante()">⚠ Registrar acta faltante</button>` : ""}
                ${(esAlmacenActas(u.perfil) || esJefaturaAlmacenActas(u.perfil)) ? `<button class="actas-btn ok" onclick="mostrarRecepcionMasivaActas()">📦 Recibir varias actas</button>` : ""}
                ${(esAlmacenActas(u.perfil) || esJefaturaAlmacenActas(u.perfil)) ? `<button class="actas-btn blue" onclick="actualizarDatosAutomaticosActasFrontend(this)">🧩 Actualizar datos automáticos</button>` : ""}
                <button id="actasActualizarVista" class="actas-btn sec" onclick="cargarActas({forzar:true})">🔄 Actualizar vista</button>
            </div>
            <div id="actasResumen"></div>
            <div id="actasFiltros"></div>
            <div id="actasLista">Cargando...</div>
            <div id="actasCargosHistorial"></div>
        </div>
    `);
    cargarActas();
    if(esJefaturaAlmacenActas(u.perfil)) prepararHistorialCargosActas();
    else if(esAlmacenActas(u.perfil)) cargarHistorialCargosActas();
}

async function actualizarDatosAutomaticosActasFrontend(btn){
    const u = usuarioActualActas();
    const estadoVista = obtenerEstadoVistaActas();
    try{
        if(btn){ btn.disabled = true; btn.textContent = "Actualizando..."; }
        const data = await apiActas({accion:"actualizarDatosAutomaticosActas", usuario:u.usuario});
        const fechas = await apiActas({accion:"procesarFechasPendientesActas", usuario:u.usuario});
        alert(`✅ Actualización terminada\n\nActas actualizadas: ${data.actasActualizadas || 0}\nCampos completados: ${data.camposActualizados || 0}\nActas aún pendientes de datos: ${data.pendientes || 0}\nFechas ubicadas: ${fechas.ubicadas || 0}\nFechas que requieren confirmación: ${fechas.requierenConfirmacion || 0}`);
        await cargarActas(estadoVista);
    }catch(err){
        alert("❌ " + err.message);
    }finally{
        if(btn){ btn.disabled = false; btn.textContent = "🧩 Actualizar datos automáticos"; }
    }
}

function construirFiltrosActas(actas){
    const cont = document.getElementById("actasFiltros");
    if(!cont) return;
    const u = usuarioActualActas();
    const prev = {
        codigoPedido:document.getElementById("filtroActaCodigoPedido")?.value || "",
        numeroActa:document.getElementById("filtroActaNumero")?.value || "",
        fecha:document.getElementById("filtroActaFecha")?.value || "",
        cuadrilla:document.getElementById("filtroActaCuadrilla")?.value || "",
        sede:document.getElementById("filtroActaSede")?.value || "",
        estado:document.getElementById("filtroActaEstado")?.value || ""
    };
    if(u.perfil === "TECNICO"){
        const selectorPeriodo = typeof window.mv519aSelectorActasTecnicoHtml === "function"
            ? window.mv519aSelectorActasTecnicoHtml()
            : "";
        cont.innerHTML = `<div class="actas-filters">
            ${selectorPeriodo}
            <div class="actas-filters-title">🔎 Filtros de mis actas</div>
            <div class="actas-filters-grid tech">
                <div class="actas-filter-field"><label>Código de pedido / cliente</label><input id="filtroActaCodigoPedido" value="${limpiarHtmlActas(prev.codigoPedido)}" placeholder="Buscar código" oninput="aplicarFiltrosActas()"></div>
                <div class="actas-filter-field"><label>Número de acta</label><input id="filtroActaNumero" value="${limpiarHtmlActas(prev.numeroActa)}" placeholder="Buscar número" oninput="aplicarFiltrosActas()"></div>
                <div class="actas-filter-actions"><button class="actas-btn sec" type="button" onclick="limpiarFiltrosActas()">Limpiar filtros</button></div>
            </div>
            <div id="actasFiltroResultado" class="actas-filter-result"></div>
        </div>`;
        return;
    }
    const cuadrillas = [...new Set((actas||[]).map(a => (a.cuadrilla || "").toString().trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"es"));
    const sedes = [...new Set((actas||[]).map(a => (a.sede || "").toString().trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"es"));
    const mostrarSede = esPerfilJefaturaFiltroActas(u.perfil);
    cont.innerHTML = `<div class="actas-filters">
        <div class="actas-filters-title">🔎 Filtros de Gestión de Actas</div>
        <div class="actas-filters-grid">
            <div class="actas-filter-field"><label>Código de pedido / cliente</label><input id="filtroActaCodigoPedido" value="${limpiarHtmlActas(prev.codigoPedido)}" placeholder="Buscar código" oninput="aplicarFiltrosActas()"></div>
            <div class="actas-filter-field"><label>Número de acta</label><input id="filtroActaNumero" value="${limpiarHtmlActas(prev.numeroActa)}" placeholder="Buscar número" oninput="aplicarFiltrosActas()"></div>
            <div class="actas-filter-field"><label>Fecha</label><input type="date" id="filtroActaFecha" value="${limpiarHtmlActas(prev.fecha)}" onchange="aplicarFiltrosActas()"></div>
            ${mostrarSede ? `<div class="actas-filter-field"><label>Sede</label><select id="filtroActaSede" onchange="actualizarCuadrillasFiltroActas();aplicarFiltrosActas()"><option value="">Todas</option>${sedes.map(x=>`<option value="${limpiarHtmlActas(x)}" ${normalizarActas(prev.sede)===normalizarActas(x)?"selected":""}>${limpiarHtmlActas(x)}</option>`).join("")}</select></div>` : ""}
            <div class="actas-filter-field"><label>Cuadrilla</label><select id="filtroActaCuadrilla" onchange="aplicarFiltrosActas()"><option value="">Todas</option>${cuadrillas.map(x=>`<option value="${limpiarHtmlActas(x)}" ${normalizarActas(prev.cuadrilla)===normalizarActas(x)?"selected":""}>${limpiarHtmlActas(x)}</option>`).join("")}</select></div>
            <div class="actas-filter-field"><label>Estado del acta</label><select id="filtroActaEstado" onchange="aplicarFiltrosActas()"><option value="">Todos</option>${[["PENDIENTE","Pendientes (todos)"],["PENDIENTE_ALMACEN","Pendiente de Almacén"],["PENDIENTE_JEFATURA","OK Almacén / Pendiente Jefatura"],["OBSERVADA","Observadas (todas)"],["OBSERVADA_ALMACEN","Observada por Almacén"],["OBSERVADA_JEFATURA","Observada por Jefatura"],["FINALIZADA","Finalizadas"],["FALTANTE","Acta faltante"],["ENTREGADA_FISICA","Entrega física confirmada"],["PENDIENTE_ENTREGA_FISICA","Pendiente de entrega física"]].map(([x,label])=>`<option value="${x}" ${prev.estado===x?"selected":""}>${label}</option>`).join("")}</select></div>
            <div class="actas-filter-actions"><button class="actas-btn sec" type="button" onclick="limpiarFiltrosActas()">Limpiar filtros</button></div>
        </div>
        <div id="actasFiltroResultado" class="actas-filter-result"></div>
    </div>`;
    actualizarCuadrillasFiltroActas(true);
    if(document.getElementById("actasGestionJefatura")?.dataset.vista === "pendientes"){
        const selector = document.getElementById("filtroActaEstado");
        selector?.querySelector('option[value="FINALIZADA"]')?.remove();
        if(selector) selector.options[0].textContent = "Todas las pendientes de cierre";
    }
}

function actualizarCuadrillasFiltroActas(conservarSeleccion){
    const sel = document.getElementById("filtroActaCuadrilla");
    if(!sel) return;
    const actual = conservarSeleccion ? sel.value : "";
    const sede = normalizarActas(document.getElementById("filtroActaSede")?.value || "");
    const cuadrillas = [...new Set((window._actasTodas || [])
        .filter(a => !sede || normalizarActas(a.sede) === sede)
        .map(a => (a.cuadrilla || "").toString().trim()).filter(Boolean))]
        .sort((a,b)=>a.localeCompare(b,"es"));
    sel.innerHTML = `<option value="">Todas</option>` + cuadrillas.map(x=>`<option value="${limpiarHtmlActas(x)}">${limpiarHtmlActas(x)}</option>`).join("");
    if(cuadrillas.some(x => normalizarActas(x) === normalizarActas(actual))) sel.value = actual;
}

function limpiarFiltrosActas(){
    ["filtroActaCodigoPedido","filtroActaNumero","filtroActaFecha","filtroActaCuadrilla","filtroActaSede","filtroActaEstado"].forEach(id => {
        const el = document.getElementById(id);
        if(el) el.value = "";
    });
    actualizarCuadrillasFiltroActas();
    aplicarFiltrosActas();
}

function aplicarFiltrosActas(opciones){
    const todas = window._actasTodas || [];
    const codigoPedido = normalizarActas(document.getElementById("filtroActaCodigoPedido")?.value || "");
    const numeroActa = normalizarActas(document.getElementById("filtroActaNumero")?.value || "");
    const fecha = document.getElementById("filtroActaFecha")?.value || "";
    const cuadrilla = normalizarActas(document.getElementById("filtroActaCuadrilla")?.value || "");
    const sede = normalizarActas(document.getElementById("filtroActaSede")?.value || "");
    const estado = normalizarActas(document.getElementById("filtroActaEstado")?.value || "");
    const filtradas = todas.filter(a => {
        if(codigoPedido && !normalizarActas(a.codigoPedido).includes(codigoPedido)) return false;
        if(numeroActa && !normalizarActas(a.numeroActa).includes(numeroActa)) return false;
        if(fecha && fechaIsoFiltroActas(a.fechaGestion || a.fechaRegistro) !== fecha) return false;
        if(cuadrilla && normalizarActas(a.cuadrilla) !== cuadrilla) return false;
        if(sede && normalizarActas(a.sede) !== sede) return false;
        if(!coincideEstadoFiltroActas(a, estado)) return false;
        return true;
    });
    const resultado = document.getElementById("actasFiltroResultado");
    if(resultado) resultado.textContent = `${filtradas.length} de ${todas.length} actas visibles.` +
        (document.getElementById("actasGestionJefatura")?.dataset.vista === "pendientes" ? "" : " Los indicadores superiores muestran el total del periodo, sin aplicar el filtro.");
    renderActasFiltradas(filtradas, opciones || {});
}

function renderActasFiltradas(actas, opciones){
    seleccionLoteActasV614.clear();
    const u = usuarioActualActas();
    const lista = document.getElementById("actasLista");
    if(!lista) return;
    if(actas.length === 0){
        lista.innerHTML = `<div class="actas-card actas-empty">No hay actas que coincidan con los filtros.</div>`;
        return;
    }
    if(esJefaturaAlmacenActas(u.perfil)){
        lista.innerHTML = barraLoteActasV614() + vistaJefaturaAlmacenPorSedes(actas);
        restaurarEstadoVistaActas(opciones);
        return;
    }
    if(esAlmacenActas(u.perfil)){
        lista.innerHTML = barraLoteActasV614() + vistaResponsableAlmacenPorProcesos(actas, u.sede);
        restaurarEstadoVistaActas(opciones);
        return;
    }
    if(u.perfil === "TECNICO"){
        lista.innerHTML = `
            <table class="actas-table">
                <thead><tr><th>Fecha</th><th>N.º Acta</th><th>Código pedido</th><th>Cuadrilla / Sede</th><th>Ejecución</th><th>Escaneo</th><th>Entrega física</th><th>PDF</th><th>Detalle</th></tr></thead>
                <tbody>${actas.map(a => filaActaLecturaHtml(a)).join("")}</tbody>
            </table>
            <div class="actas-mobile">${actas.map(a => cardActaLecturaHtml(a)).join("")}</div>
        `;
    }else if(esPerfilConsultaActasPorSedes(u.perfil)){
        lista.innerHTML = vistaConsultaActasPorSedes(actas);
    }else{
        lista.innerHTML = `<div>${actas.map(a => cardActaSoloEstadoHtml(a)).join("")}</div>`;
    }
    restaurarEstadoVistaActas(opciones);
}

// V659: el alcance pertenece a esta pantalla. Al validar un lote se recarga
// la misma vista. Una respuesta tardía no debe pintar otra pantalla o sesión.
function prepararLecturaJefatura(gestion, opciones){
    if(opciones.cambiarVista){
        gestion.dataset.vista = gestion.dataset.vista === "pendientes" ? "todas" : "pendientes";
        const estado = document.getElementById("filtroActaEstado");
        if(estado) estado.value = "";
        // El mes elegido en el historial puede no tener pendientes.
        delete document.getElementById("actasLista").dataset.mv519aPeriodoInicial;
    }
    const pendientes = gestion.dataset.vista === "pendientes";
    const cambio = document.getElementById("actasCambiarVista");
    const actualizar = document.getElementById("actasActualizarVista");
    const alcance = document.getElementById("actasAlcance");
    const filtros = document.getElementById("actasFiltros");
    cambio.textContent = pendientes ? "Ver todas las actas" : "Ver solo pendientes";
    alcance.innerHTML = pendientes
        ? "<strong>Pendientes de cierre</strong>Incluye observadas y faltantes. Para consultar finalizadas o descargar el mes, pulsa «Ver todas las actas»."
        : "<strong>Todas las actas</strong>Consulta y descarga por período.";
    actualizar.disabled = cambio.disabled = true;
    gestion.setAttribute("aria-busy","true");
    filtros.hidden = true;
    document.getElementById("mv480DescargaActas")?.remove();
    window._actasTodas = null;
    limpiarSeleccionLoteActasV614();
    return {pendientes, terminar(){
        gestion.removeAttribute("aria-busy");
        actualizar.disabled = cambio.disabled = false;
        filtros.hidden = !Array.isArray(window._actasTodas);
    }};
}

async function cargarActas(opciones){
    const u = usuarioActualActas();
    opciones = opciones || {};
    const lista = document.getElementById("actasLista");
    const resumen = document.getElementById("actasResumen");
    const gestion = document.getElementById("actasGestionJefatura");
    if(gestion && (!esJefaturaAlmacenActas(u.perfil) || procesandoLoteActas || gestion.hasAttribute("aria-busy"))) return;
    const contexto = gestion ? contextoJefaturaActas(u) : JSON.stringify(u);
    const vista = gestion && prepararLecturaJefatura(gestion,opciones);
    const mismaVista = () => lista === document.getElementById("actasLista") &&
        (!gestion || (gestion === document.getElementById("actasGestionJefatura") &&
            gestion.dataset.vista === (vista.pendientes ? "pendientes" : "todas")));
    const vigente = () => mismaVista() &&
        (gestion ? contextoJefaturaActas(usuarioActualActas()) : JSON.stringify(usuarioActualActas())) === contexto;
    const solicitud = {accion:"cargarGestionActas", usuario:u.usuario, __forzar:!!opciones.forzar};
    if(vista?.pendientes) solicitud.estado = "PENDIENTE";
    if(gestion && resumen) resumen.innerHTML = "";
    if(lista) lista.innerHTML = `<div class="actas-card actas-empty">⏳ Cargando actas...</div>`;
    const espera = gestion && setTimeout(()=>{
        if(vigente()) lista.innerHTML = '<div class="actas-card actas-empty" role="status">La consulta sigue en curso. Se mostrará la lista al terminar.</div>';
    },10000);
    if(resumen && !resumen.innerHTML.trim()) resumen.innerHTML = `<div class="actas-card actas-empty">Preparando resumen...</div>`;
    try{
        // Renovar una sola vez el GET de esta pantalla, sin volver a alternar la vista
        // ni ejecutar la operación que cambió las actas.
        let data;
        for(let intento=0; intento<2; intento++){
            const revision = revisionLecturaActas;
            try{
                data = await apiActas(intento ? {...solicitud,__forzar:true} : solicitud);
                if(!vigente()) return;
                if(gestion && revision !== revisionLecturaActas) throw new LecturaActasDesactualizada();
                break;
            }catch(error){
                if(!gestion || !(error instanceof LecturaActasDesactualizada) || intento || procesandoLoteActas || !vigente()) throw error;
                clearTimeout(espera);
                lista.innerHTML = '<div class="actas-card actas-empty" role="status">Se actualizaron las actas. Consultando la lista más reciente…</div>';
            }
        }
        const actas = vista?.pendientes ? data.actas.filter(a=>normalizarActas(a.estado)==="PENDIENTE" && !estaFinalizadaActa(a)) : data.actas || [];
        window._actasTodas = actas;
        if(!vista?.pendientes) pintarResumenActas(data.resumen || data);
        construirFiltrosActas(actas);
        if(data.__cacheVencida && resumen){
            resumen.insertAdjacentHTML("afterbegin",`<div class="actas-msg" style="background:#fffbeb;color:#92400e;border:1px solid #f59e0b;margin-bottom:8px;">Mostrando la última información disponible mientras se restablece la conexión.</div>`);
        }
        if(actas.length === 0){
            if(lista) lista.innerHTML = `<div class="actas-card actas-empty">${vista?.pendientes ? "No hay actas pendientes de cierre." : "No hay actas registradas."}</div>`;
            const resultado = document.getElementById("actasFiltroResultado");
            if(resultado) resultado.textContent = "0 actas visibles.";
            return;
        }
        aplicarFiltrosActas(opciones);
    }catch(err){
        if(!vigente()) return;
        if(gestion) window._actasTodas = null;
        if(resumen) resumen.innerHTML = "";
        const mensaje = gestion && /tardó demasiado|timeout|abort/i.test(err.message)
            ? (vista.pendientes ? "No se recibió la lista de pendientes a tiempo. Puedes reintentar la consulta." : "No se recibió el historial completo a tiempo. Puedes volver a las pendientes o reintentar.")
            : err.message;
        if(lista) lista.innerHTML = `<div class="actas-msg err">❌ ${limpiarHtmlActas(mensaje)}<br><button class="actas-btn sec" style="margin-top:10px" onclick="cargarActas({forzar:true})">Reintentar</button></div>`;
    }finally{
        if(gestion){
            clearTimeout(espera);
            if(vigente()) vista.terminar();
            else if(mismaVista()){
                gestion.removeAttribute("aria-busy");
                if(resumen) resumen.innerHTML = "";
                if(lista) lista.innerHTML = '<div class="actas-msg" role="status">Cambió la sesión. Vuelve a abrir Gestión de Actas desde el menú.</div>';
            }
        }
    }
}
function obtenerEstadoVistaActas(){
    const sedesAbiertas = Array.from(document.querySelectorAll("details.actas-sede[open]"))
        .map(x => normalizarActas(x.dataset.sede || ""))
        .filter(Boolean);
    return { sedesAbiertas, scrollY: window.scrollY || 0 };
}

function restaurarEstadoVistaActas(opciones){
    const abiertas = (opciones && opciones.sedesAbiertas) || [];
    if(abiertas.length){
        document.querySelectorAll("details.actas-sede").forEach(d => {
            d.open = abiertas.includes(normalizarActas(d.dataset.sede || ""));
        });
    }
    if(opciones && Number.isFinite(opciones.scrollY)){
        requestAnimationFrame(() => window.scrollTo({top: opciones.scrollY, behavior:"auto"}));
    }
}

function badgeActa(a){
    const estado = normalizarActas(a.estado);
    const estadoVisible = normalizarActas(a.estadoVisibleTecnico || "");
    const resAlm = normalizarActas(a.resultadoAlmacen);
    const resJef = normalizarActas(a.resultadoJefatura);

    if(estado === "FINALIZADO" || resJef === "CORRECTO" || estadoVisible === "CORRECTO") return `<span class="actas-badge actas-fin">FINALIZADO</span>`;
    if(resJef === "OBSERVADO") return `<span class="actas-badge actas-obs">OBSERVADO JEFATURA</span>`;
    if(resAlm === "OBSERVADO") return `<span class="actas-badge actas-obs">OBSERVADO ALMACÉN</span>`;
    if(resAlm === "CORRECTO") return `<span class="actas-badge actas-okalm">OK ALMACÉN</span><br><span class="actas-badge actas-pend">PENDIENTE JEFATURA</span>`;
    return `<span class="actas-badge actas-pend">PENDIENTE</span>`;
}

function estadoFechaCarpetaActa(a){
    const estado = normalizarActas(a?.estadoFechaCarpeta || "");
    if(estado) return estado;
    return a?.linkActa && a?.fechaGestion ? "CONFIRMADA" : "";
}

function fechaAtencionVisibleActa(a){
    const estado = estadoFechaCarpetaActa(a);
    if(estado === "PENDIENTE_MAPA" || estado === "REQUIERE_CONFIRMACION") return "Pendiente de fecha";
    return fechaVisibleActas(a?.fechaGestion || a?.fechaRegistro);
}

function avisoFechaCarpetaActa(a){
    const estado = estadoFechaCarpetaActa(a);
    if(estado === "PENDIENTE_MAPA") return `<div class="actas-fecha-note pendiente">🕒 Buscando fecha real en Mapa Operativo durante 24 horas.</div>`;
    if(estado === "REQUIERE_CONFIRMACION") return `<div class="actas-fecha-note requiere">⚠ No se encontró la orden en 24 horas. Se debe confirmar la fecha real de atención.</div>`;
    return "";
}

function puedeConfirmarFechaActa(a){
    const perfil = normalizarActas(usuarioActualActas().perfil || "");
    return estadoFechaCarpetaActa(a) === "REQUIERE_CONFIRMACION" && ["SUPERVISOR","ALMACEN","JEFATURA ALMACEN"].includes(perfil);
}

function botonConfirmarFechaActa(a){
    if(!puedeConfirmarFechaActa(a)) return "";
    const id = (a.id || "").replace(/'/g,"\\'");
    return `<button class="actas-btn warn" onclick="confirmarFechaAtencionActaFrontend('${id}')">Confirmar fecha de atención</button>`;
}

function motivoVisibleActa(a){
    return a.motivoJefatura || a.motivoAlmacen || a.motivoObservacion || "";
}

function estaObservadaActa(a){
    return normalizarActas(a.resultadoJefatura) === "OBSERVADO" || normalizarActas(a.resultadoAlmacen) === "OBSERVADO" || normalizarActas(a.estadoVisibleTecnico) === "OBSERVADO";
}

function estaFinalizadaActa(a){
    return normalizarActas(a.estado) === "FINALIZADO" || normalizarActas(a.resultadoJefatura) === "CORRECTO" || normalizarActas(a.estadoVisibleTecnico) === "CORRECTO";
}

function botonDetalleActa(a){
    const id = (a.id || "").replace(/'/g,"\\'");
    return `<button class="actas-btn sec" onclick="verDetalleActa('${id}')">Ver detalle</button>`;
}

function botonPdfActa(a){
    return a.linkActa ? `<a class="actas-btn blue" href="${a.linkActa}" target="_blank" rel="noopener">Ver PDF</a>` : "";
}

function botonVisualizarActaConsulta(a){
    if(!a.linkActa) return `<span class="actas-btn is-disabled" aria-disabled="true">Acta no disponible</span>`;
    return `<a class="actas-btn blue" href="${limpiarHtmlActas(a.linkActa)}" target="_blank" rel="noopener">Visualizar acta</a>`;
}

function botonesEscaneoActa(a){
    const u = usuarioActualActas();
    const id = (a.id || "").replace(/'/g,"\\'");
    let html = `${botonDetalleActa(a)} ${botonPdfActa(a)}`;
    if(esAlmacenActas(u.perfil) && !estaFinalizadaActa(a)){
        html += ` <button class="actas-btn ok" onclick="validarActa('${id}','CORRECTO')">Correcto</button>`;
        html += ` <button class="actas-btn warn" onclick="validarActa('${id}','OBSERVADO')">Observado</button>`;
        if(estaObservadaActa(a) && a.linkActa && normalizarActas(a.sede)===normalizarActas(u.sede)){
            html += ` <button class="actas-btn danger" onclick="mv387AbrirCorreccionActa('${limpiarHtmlActas(a.id||"")}','OBSERVADA')">Corregir PDF observado</button>`;
        }
    }
    if(esJefaturaAlmacenActas(u.perfil) && !estaFinalizadaActa(a)){
        html += ` <button class="actas-btn ok" onclick="validarActa('${id}','CORRECTO')">Finalizar correcto</button>`;
        html += ` <button class="actas-btn warn" onclick="validarActa('${id}','OBSERVADO')">Observado</button>`;
    }
    // V650: Jefatura puede corregir una aprobación errónea usando la validación existente.
    if(esJefaturaAlmacenActas(u.perfil) && estaFinalizadaActa(a)){
        html += ` <button class="actas-btn warn" onclick="observarActaFinalizadaV650('${id}')">Marcar como observada</button>`;
    }
    return html;
}

function botonesEntregaActa(a){
    const u = usuarioActualActas();
    const id = (a.id || "").replace(/'/g,"\\'");
    const entrega = normalizarActas(a.estadoEntregaFisica || "PENDIENTE");
    let html = `${botonDetalleActa(a)} ${botonPdfActa(a)}`;
    if((esAlmacenActas(u.perfil) || esJefaturaAlmacenActas(u.perfil)) && entrega !== "ENTREGADA"){
        html += ` <button class="actas-btn blue" onclick="cambiarEntregaFisicaActa('${id}','ENTREGADA')">Confirmar entrega física</button>`;
    }
    if(esJefaturaAlmacenActas(u.perfil) && entrega === "ENTREGADA"){
        html += ` <button class="actas-btn danger" onclick="cambiarEntregaFisicaActa('${id}','PENDIENTE')">Regresar a pendiente</button>`;
    }
    return html;
}

function botonesLecturaActa(a){
    const u = usuarioActualActas();
    let html = `${botonDetalleActa(a)} ${botonPdfActa(a)}`;
    if(u.perfil === "TECNICO" && esActaFaltantePendiente(a)){
        html += ` <button class="actas-btn orange" onclick="mostrarFormularioActa('${limpiarHtmlActas(a.codigoPedido || "")}')">Completar acta faltante</button>`;
    }else if(u.perfil === "TECNICO" && estaObservadaActa(a) && !estaFinalizadaActa(a)){
        html += ` <button class="actas-btn danger" onclick="mostrarFormularioActa('${limpiarHtmlActas(a.codigoPedido || "")}')">Reemplazar PDF</button>`;
    }
    return html;
}
function esActaFaltantePendiente(a){
    return normalizarActas(a.origenRegistro) === "ALMACEN" && !a.linkActa;
}

function claseEstadoMarcoActa(a){
    if(esActaFaltantePendiente(a)) return "actas-status-orange";
    const observado = estaObservadaActa(a) || !!(a.motivoReversionFisica || "").toString().trim();
    if(observado) return "actas-status-red";
    const escaneoOk = estaFinalizadaActa(a);
    const entregaOk = normalizarActas(a.estadoEntregaFisica) === "ENTREGADA";
    if(escaneoOk && entregaOk) return "actas-status-green";
    return "actas-status-yellow";
}

function cardActaSoloEstadoHtml(a){
    return `<div class="actas-read-card ${claseEstadoMarcoActa(a)}">
        <div class="actas-read-main">
            <div><span>N.º de acta</span><br><b>${limpiarHtmlActas(a.numeroActa || "-")}</b></div>
            <div><span>Código</span><br><b>${limpiarHtmlActas(a.codigoPedido || "-")}</b></div>
            <div><span>Fecha atención</span><br><b>${fechaAtencionVisibleActa(a)}</b></div>
        </div>
        <div class="actas-read-cuadrilla"><span>Cuadrilla</span><b>${limpiarHtmlActas(a.cuadrilla || "-")}</b></div>
        <div class="actas-read-states">
            <div class="actas-read-state"><small>Escaneo</small>${badgeActa(a)}</div>
            <div class="actas-read-state"><small>Entrega física</small>${etiquetaEntregaFisicaActas(a.estadoEntregaFisica)}</div>
        </div>
        ${avisoFechaCarpetaActa(a)}
        <div class="actas-read-action">${botonVisualizarActaConsulta(a)} ${botonConfirmarFechaActa(a)}</div>
    </div>`;
}

function vistaConsultaActasPorSedes(actas){
    const grupos = new Map();
    (actas || []).forEach(a => {
        const sede = normalizarActas(a.sede || "SIN SEDE") || "SIN SEDE";
        if(!grupos.has(sede)) grupos.set(sede, []);
        grupos.get(sede).push(a);
    });
    const ordenBase = ["CHICLAYO","PIURA","TRUJILLO"];
    const otras = [...grupos.keys()].filter(s => !ordenBase.includes(s)).sort((a,b)=>a.localeCompare(b,"es"));
    return [...ordenBase, ...otras]
        .filter(sede => grupos.has(sede))
        .map(sede => `<details class="actas-sede" data-sede="${limpiarHtmlActas(sede)}">
            <summary><span>📍 ${limpiarHtmlActas(sede)}</span><span class="actas-count">${grupos.get(sede).length} actas</span></summary>
            <div class="actas-sede-body">${grupos.get(sede).map(a => cardActaSoloEstadoHtml(a)).join("")}</div>
        </details>`).join("");
}

function filaActaLecturaHtml(a){
    return `<tr ${esActaFaltantePendiente(a) ? `style="background:#fff7ed"` : ""}>
        <td>${fechaAtencionVisibleActa(a)}${avisoFechaCarpetaActa(a)}</td>
        <td><b>${limpiarHtmlActas(a.numeroActa || "-")}</b></td>
        <td><b>${limpiarHtmlActas(a.codigoPedido || "-")}</b><br><small>Orden: ${limpiarHtmlActas(a.codigoOrden || "-")}</small></td>
        <td>${limpiarHtmlActas(a.cuadrilla || "-")}<br><small>${limpiarHtmlActas(a.sede || "-")}</small></td>
        <td>${limpiarHtmlActas(a.tipoEjecucion || "-")}</td>
        <td>${badgeActa(a)}</td>
        <td>${etiquetaEntregaFisicaActas(a.estadoEntregaFisica)}</td>
        <td>${a.linkActa ? `<a href="${a.linkActa}" target="_blank" rel="noopener">Ver PDF</a>` : "-"}</td>
        <td>${botonesLecturaActa(a)}</td>
    </tr>`;
}

function cardActaLecturaHtml(a){
    const motivo = motivoVisibleActa(a);
    return `<div class="actas-card ${claseEstadoMarcoActa(a)}">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
            <div>${esActaFaltantePendiente(a) ? `<span class="actas-faltante-tag">ACTA FALTANTE</span><br>` : ""}<b>ACTA N.º ${limpiarHtmlActas(a.numeroActa || "-")}</b><br><small>${fechaAtencionVisibleActa(a)}</small></div>
            <small>${limpiarHtmlActas(a.sede || "-")}</small>
        </div>
        <div class="actas-small" style="margin-top:7px;"><b>Código:</b> ${limpiarHtmlActas(a.codigoPedido || "-")} · <b>Cuadrilla:</b> ${limpiarHtmlActas(a.cuadrilla || "-")}</div>
        <div class="actas-small"><b>Tipo:</b> ${limpiarHtmlActas(a.tipoEjecucion || "-")}</div>
        <div class="actas-dual">
            <div class="actas-statebox"><b>Validación de escaneo</b>${badgeActa(a)}</div>
            <div class="actas-statebox"><b>Entrega física</b>${etiquetaEntregaFisicaActas(a.estadoEntregaFisica)}</div>
        </div>
        ${avisoFechaCarpetaActa(a)}
        ${motivo ? `<div class="actas-msg err">${limpiarHtmlActas(motivo)}</div>` : ""}
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">${botonesLecturaActa(a)}</div>
    </div>`;
}

function accionesEscaneoCompactas(a){
    if(esActaFaltantePendiente(a)) return "";
    const u = usuarioActualActas();
    const id = (a.id || "").replace(/'/g,"\\'");
    let html = "";
    if(esAlmacenActas(u.perfil) && !estaFinalizadaActa(a)){
        html += `<button class="actas-btn ok" onclick="validarActa('${id}','CORRECTO')">Correcto</button>`;
        html += `<button class="actas-btn warn" onclick="validarActa('${id}','OBSERVADO')">Observado</button>`;
        if(estaObservadaActa(a) && a.linkActa && normalizarActas(a.sede)===normalizarActas(u.sede)){
            html += ` <button class="actas-btn danger" onclick="mv387AbrirCorreccionActa('${limpiarHtmlActas(a.id||"")}','OBSERVADA')">Corregir PDF observado</button>`;
        }
    }
    if(esJefaturaAlmacenActas(u.perfil) && !estaFinalizadaActa(a)){
        html += `<button class="actas-btn ok" onclick="validarActa('${id}','CORRECTO')">Finalizar correcto</button>`;
        html += `<button class="actas-btn warn" onclick="validarActa('${id}','OBSERVADO')">Observado</button>`;
    }
    // V650: Jefatura puede corregir una aprobación errónea usando la validación existente.
    if(esJefaturaAlmacenActas(u.perfil) && estaFinalizadaActa(a)){
        html += ` <button class="actas-btn warn" onclick="observarActaFinalizadaV650('${id}')">Marcar como observada</button>`;
    }
    return html;
}

function accionesEntregaCompactas(a){
    if(esActaFaltantePendiente(a)) return "";
    const u = usuarioActualActas();
    const id = (a.id || "").replace(/'/g,"\\'");
    const entrega = normalizarActas(a.estadoEntregaFisica || "PENDIENTE");
    let html = "";
    if((esAlmacenActas(u.perfil) || esJefaturaAlmacenActas(u.perfil)) && entrega !== "ENTREGADA"){
        html += `<button class="actas-btn blue" onclick="cambiarEntregaFisicaActa('${id}','ENTREGADA')">Confirmar entrega</button>`;
    }
    if(esJefaturaAlmacenActas(u.perfil) && entrega === "ENTREGADA"){
        html += `<button class="actas-btn danger" onclick="cambiarEntregaFisicaActa('${id}','PENDIENTE')">Regresar a pendiente</button>`;
    }
    return html;
}

function tarjetaActaGestionUnificada(a){
    const elegible = elegibleLoteActasV614(a);
    const directa = elegible && esJefaturaAlmacenActas(usuarioActualActas().perfil) && !normalizarActas(a.resultadoAlmacen);
    const selectorLote = elegible ? `<label class="mv614-check">
        <input type="checkbox" class="mv614-checkbox" data-id="${limpiarHtmlActas(a.id)}"
            aria-label="Seleccionar acta ${limpiarHtmlActas(a.numeroActa || a.id)} para OK" onchange="cambioSeleccionLoteActasV614(this)">
        Seleccionar para OK</label>${directa ? '<span class="mv658-directa">Sin OK previo de Almacén</span>' : ''}` : "";
    const escaneoBtns = accionesEscaneoCompactas(a);
    const entregaBtns = accionesEntregaCompactas(a);
    return `<div class="actas-process-card ${claseEstadoMarcoActa(a)}" data-acta-id="${limpiarHtmlActas(a.id || "")}">
        <div class="actas-process-head">
            <div>${selectorLote}
                ${esActaFaltantePendiente(a) ? `<span class="actas-faltante-tag">ACTA FALTANTE · PENDIENTE DEL TÉCNICO</span>` : ""}
                <div class="actas-card-title">Acta N.º ${limpiarHtmlActas(a.numeroActa || "-")}</div>
                <div class="actas-process-meta">
                    Pedido: ${limpiarHtmlActas(a.codigoPedido || "-")} · ${limpiarHtmlActas(a.tipoEjecucion || "-")}<br>
                    ${limpiarHtmlActas(a.cuadrilla || "-")} · ${fechaAtencionVisibleActa(a)}
                </div>
            </div>
        </div>
        <div class="actas-unified-states">
            <div class="actas-unified-state"><b>Escaneo</b>${badgeActa(a)}</div>
            <div class="actas-unified-state"><b>Entrega física</b>${etiquetaEntregaFisicaActas(a.estadoEntregaFisica)}</div>
        </div>
        ${avisoFechaCarpetaActa(a)}
        <div class="actas-compact-actions actas-primary-actions">${botonDetalleActa(a)} ${botonPdfActa(a)} ${botonConfirmarFechaActa(a)}</div>
        ${(escaneoBtns || entregaBtns) ? `<div class="actas-validation-grid">
            <div class="actas-validation-col">
                <div class="actas-action-label">Validar escaneo</div>
                <div class="actas-compact-actions">${escaneoBtns || `<span class="actas-small">Sin acciones pendientes</span>`}</div>
            </div>
            <div class="actas-validation-col">
                <div class="actas-action-label">Entrega física</div>
                <div class="actas-compact-actions">${entregaBtns || `<span class="actas-small">Sin acciones pendientes</span>`}</div>
            </div>
        </div>` : ""}
    </div>`;
}

function bloqueSedeActas(sede, actas, abierto){
    const nombre = normalizarActas(sede);
    return `<details class="actas-sede" data-sede="${limpiarHtmlActas(nombre)}" ${abierto ? "open" : ""}>
        <summary><span>📍 ${limpiarHtmlActas(nombre)}</span><span class="actas-count">${actas.length} actas</span></summary>
        <div class="actas-sede-body">
            ${actas.length ? actas.map(a => tarjetaActaGestionUnificada(a)).join("") : `<div class="actas-empty">No hay actas registradas en esta sede.</div>`}
        </div>
    </details>`;
}

function vistaJefaturaAlmacenPorSedes(actas){
    const sedes = ["CHICLAYO","PIURA","TRUJILLO"];
    return sedes.map((sede, i) => bloqueSedeActas(sede, actas.filter(a => normalizarActas(a.sede) === sede), i === 0)).join("");
}

function vistaResponsableAlmacenPorProcesos(actas, sedeUsuario){
    const sede = normalizarActas(sedeUsuario || "SIN SEDE");
    const propias = actas.filter(a => normalizarActas(a.sede) === sede);
    return bloqueSedeActas(sede, propias, true);
}

function pintarResumenActas(data){
    const u = usuarioActualActas();
    const cont = document.getElementById("actasResumen");
    if(!cont) return;
    const g = (data && data.general) || {};
    cont.innerHTML = `<div class="actas-kpis">
        <div class="actas-kpi"><b>${g.escaneadas || 0}</b><span>Escaneadas</span></div>
        <div class="actas-kpi"><b>${g.finalizadas || 0}</b><span>Finalizadas</span></div>
        <div class="actas-kpi"><b>${g.observadas || 0}</b><span>Observadas</span></div>
        <div class="actas-kpi"><b>${g.pendientes || 0}</b><span>Pendientes escaneo</span></div>
        <div class="actas-kpi"><b>${g.entregadasFisicas || 0}</b><span>Entregadas físicas</span></div>
        <div class="actas-kpi"><b>${g.pendientesEntregaFisica || 0}</b><span>Pendientes de entrega</span></div>
        <div class="actas-kpi"><b>${g.pendientesFecha || 0}</b><span>Buscando fecha</span></div>
        <div class="actas-kpi"><b>${g.requierenConfirmacionFecha || 0}</b><span>Confirmar fecha</span></div>
    </div>
    ${(esPerfilConsultaActasPorSedes(u.perfil) || esJefaturaAlmacenActas(u.perfil)) ? resumenTablasActas(data || {}) : ""}`;
}

async function cargarResumenActas(dataPrecargada){
    const u = usuarioActualActas();
    if(dataPrecargada){
        pintarResumenActas(dataPrecargada);
        return dataPrecargada;
    }
    const data = await apiActas({accion:"resumenActasEscaneadas", usuario:u.usuario});
    pintarResumenActas(data);
    return data;
}

function resumenTablasActas(data){
    const sedes = (data.sedes || []).map(x => `<tr><td>${limpiarHtmlActas(x.sede)}</td><td>${x.escaneadas}</td><td>${x.finalizadas}</td><td>${x.observadas}</td><td>${x.pendientes}</td></tr>`).join("") || `<tr><td colspan="5" class="actas-empty">No existen actas registradas por sede.</td></tr>`;
    const cuadrillas = (data.cuadrillas || []).map(x => `<tr><td>${limpiarHtmlActas(x.sede)}</td><td>${limpiarHtmlActas(x.cuadrilla)}</td><td>${x.escaneadas}</td><td>${x.finalizadas}</td><td>${x.observadas}</td><td>${x.pendientes}</td></tr>`).join("") || `<tr><td colspan="6" class="actas-empty">No existen actas registradas por cuadrilla.</td></tr>`;
    const estiloResumen = `cursor:pointer;font-weight:900;display:flex;align-items:center;justify-content:space-between;gap:10px;list-style:none;`;
    return `<details class="actas-card actas-resumen-desplegable">
        <summary style="${estiloResumen}"><span>📍 Resumen por sede</span><span style="font-size:12px;opacity:.7;">Ver detalle ▾</span></summary>
        <div style="margin-top:8px;overflow-x:auto;">
            <table class="actas-table" style="display:table;margin-top:0;"><thead><tr><th>Sede</th><th>Escaneadas</th><th>Finalizadas</th><th>Observadas</th><th>Pendientes</th></tr></thead><tbody>${sedes}</tbody></table>
        </div>
    </details>
    <details class="actas-card actas-resumen-desplegable">
        <summary style="${estiloResumen}"><span>👥 Resumen por cuadrilla</span><span style="font-size:12px;opacity:.7;">Ver detalle ▾</span></summary>
        <div style="margin-top:8px;overflow-x:auto;">
            <table class="actas-table" style="display:table;margin-top:0;"><thead><tr><th>Sede</th><th>Cuadrilla</th><th>Escaneadas</th><th>Finalizadas</th><th>Observadas</th><th>Pendientes</th></tr></thead><tbody>${cuadrillas}</tbody></table>
        </div>
    </details>`;
}

function fechaHoyLimaActas(){
    const partes = new Intl.DateTimeFormat("en-CA", {timeZone:"America/Lima", year:"numeric", month:"2-digit", day:"2-digit"}).formatToParts(new Date());
    const mapa = {};
    partes.forEach(p => mapa[p.type] = p.value);
    return `${mapa.year}-${mapa.month}-${mapa.day}`;
}

function valorAutomaticoVisibleActa(valor){
    return valor ? limpiarHtmlActas(valor) : "Pendiente de actualización";
}

function pintarDatosAutomaticosActa(datos, estadoTexto, clase){
    const ids = {
        sede:"actaAutoSede", cuadrilla:"actaAutoCuadrilla", fechaGestion:"actaAutoFecha",
        tipoEjecucion:"actaAutoTipoEjecucion", tipoPartida:"actaAutoTipoPartida",
        dni:"actaAutoDni", cliente:"actaAutoCliente"
    };
    Object.keys(ids).forEach(k => {
        const el = document.getElementById(ids[k]);
        if(!el) return;
        const valor = k === "fechaGestion" ? fechaVisibleActas(datos[k]) : datos[k];
        el.innerHTML = valorAutomaticoVisibleActa(valor);
    });
    const estado = document.getElementById("actaAutoEstado");
    if(estado){
        estado.className = `actas-auto-status ${clase || ""}`;
        estado.textContent = estadoTexto || "Los datos se completarán automáticamente al ingresar los códigos.";
    }
}

let temporizadorDatosAutomaticosActa = null;
let secuenciaDatosAutomaticosActa = 0;
let consultaActaEnCurso = null;
const consultasCompletasActa = new WeakMap();

function programarConsultaDatosAutomaticosActa(){
    clearTimeout(temporizadorDatosAutomaticosActa);
    const form = document.getElementById("formActa");
    ++secuenciaDatosAutomaticosActa;
    window._actaAutomaticosActuales = {};
    pintarDatosAutomaticosActa({}, "Verificando los códigos…", "");
    temporizadorDatosAutomaticosActa = setTimeout(() => {
        if(form && document.getElementById("formActa") === form) consultarDatosAutomaticosFormularioActa();
    }, 450);
}

function claveCodigoActaV561_(valor){
    return normalizarActas(valor || "").replace(/[^A-Z0-9]/g,"");
}

function sincronizarSesionActasV561_(automaticos){
    // V561.1: una orden histórica o una atención reasignada NO debe modificar
    // la sesión del técnico. La sesión se gobierna por USUARIOS/login.
    // Los datos de la orden solo se pintan dentro de Gestión de Actas.
    return automaticos || null;
}

async function consultarFuenteVivaActaV561_(codigoOrden,codigoPedido){
    const u = usuarioActualActas();
    const identificador = codigoOrden || codigoPedido;
    if(!identificador) return null;

    const respuesta = await apiActas({
        accion:"buscarOrdenFinalizadaActaWinV517D",
        usuario:u.usuario,
        identificador:identificador,
        __forzar:true
    });

    const ordenes = Array.isArray(respuesta && respuesta.ordenes) ? respuesta.ordenes : [];
    if(!ordenes.length) return null;

    const ordenClave = claveCodigoActaV561_(codigoOrden);
    const pedidoClave = claveCodigoActaV561_(codigoPedido);
    const candidatos = ordenes.filter(x =>
        (!ordenClave || claveCodigoActaV561_(x.codigoOrden) === ordenClave) &&
        (!pedidoClave || claveCodigoActaV561_(x.codigoPedido) === pedidoClave)
    );

    // Un cliente puede tener varias órdenes. No relajar el cruce si se ingresaron ambos códigos.
    if(candidatos.length !== 1) return null;

    const item = candidatos[0] || {};
    const a = Object.assign({}, item.automaticos || {});
    if(!a.sede) a.sede = item.sede || "";
    if(!a.cuadrilla) a.cuadrilla = item.cuadrilla || "";
    if(!a.fechaGestion) a.fechaGestion = item.fecha || item.fechaVisible || "";
    if(!a.tipoEjecucion) a.tipoEjecucion = item.tipoEjecucion || "";
    if(!a.tipoPartida) a.tipoPartida = item.tipoPartida || "";
    if(!a.dni) a.dni = item.dni || "";
    if(!a.cliente) a.cliente = item.cliente || "";
    a.encontradoMapa = true;
    a.encontradoProduccion = !!a.tipoPartida;
    a.fuenteMapa = a.fuenteMapa || "MAPA_ORDENES";
    return a;
}

async function consultarDatosAutomaticosFormularioActa(){
    clearTimeout(temporizadorDatosAutomaticosActa);
    const form = document.getElementById("formActa");
    if(!form) return;
    const leer = id => document.getElementById(id)?.value.trim() || "";
    const codigoOrden = leer("actaCodigoOrden");
    const codigoPedido = leer("actaCodigoPedido");
    const identificador = leer("mv455Identificador");
    const u = usuarioActualActas();
    const base = window._actaAutomaticosBase || {};

    // Input y blur de la misma ficha comparten también la verificación en WIN.
    if(consultaActaEnCurso?.vigente()) return consultaActaEnCurso.tarea;
    const anterior = consultasCompletasActa.get(form);
    if(anterior && anterior.vigente() && Date.now() - anterior.fecha < 15000) return;
    const numeroConsulta = ++secuenciaDatosAutomaticosActa;
    function vigente(){
        const actual = usuarioActualActas();
        const visible = leer("mv455Identificador");
        // Validar pendientes completa el campo visible después de fijar orden y pedido.
        const mismoCliente = visible === identificador || (!identificador && visible === codigoPedido);
        return numeroConsulta === secuenciaDatosAutomaticosActa &&
            document.getElementById("formActa") === form &&
            leer("actaCodigoOrden") === codigoOrden && leer("actaCodigoPedido") === codigoPedido &&
            mismoCliente &&
            actual.usuario === u.usuario && actual.perfil === u.perfil &&
            actual.sede === u.sede && actual.cuadrilla === u.cuadrilla;
    }

    if(!codigoOrden && !codigoPedido){
        window._actaAutomaticosActuales = {};
        pintarDatosAutomaticosActa({}, "Ingrese el código de orden o el código de pedido para consultar los datos automáticos.", "warn");
        return;
    }

    const esOriginal = codigoPedido === base.codigoPedidoOriginal && codigoOrden === base.codigoOrdenOriginal;
    const inicial = esOriginal ? Object.assign({},base) : {};
    function mostrar(datos, mensaje, clase, reintentar=false){
        if(!vigente()) return;
        window._actaAutomaticosActuales = datos;
        pintarDatosAutomaticosActa(datos, mensaje, clase);
        const estado = document.getElementById("actaAutoEstado");
        if(!estado || !reintentar) return;
        const boton = document.createElement("button");
        boton.type = "button";
        boton.className = "actas-btn sec";
        boton.textContent = "Volver a consultar";
        boton.onclick = () => {
            if(!vigente() || boton.disabled) return;
            boton.disabled = true;
            return consultarDatosAutomaticosFormularioActa();
        };
        estado.appendChild(boton);
    }

    async function consultar(){
        mostrar(inicial, "Consultando Mapa Operativo y Producción…", "");
        let datos = {};
        let error;
        try{
            const respuesta = await apiActas({
                accion:"consultarDatosAutomaticosActa", usuario:u.usuario,
                codigoOrden, codigoPedido, __forzar:true
            });
            if(!vigente()) return;
            datos = Object.assign({}, respuesta.automaticos || {});
        }catch(err){
            if(!vigente()) return;
            error = err;
            if(/permiso|otra cuadrilla|no autoriz|acceso denegado|sesión|\b40[13]\b/i.test(err.message)){
                mostrar(inicial, err.message, "warn");
                return;
            }
        }

        if(!datos.encontradoMapa || !datos.cuadrilla || !datos.fechaGestion || !datos.dni || !datos.cliente){
            mostrar(inicial, "Verificando la orden en WIN…", "");
            try{
                const vivo = await consultarFuenteVivaActaV561_(codigoOrden,codigoPedido);
                if(!vigente()) return;
                if(vivo){
                    datos = Object.assign({}, datos, vivo);
                    error = null;
                }
            }catch(err){
                if(!vigente()) return;
                error = err;
            }
        }

        if(esOriginal){
            for(const k of ["sede","cuadrilla","fechaGestion","tipoEjecucion","tipoPartida","dni","cliente"]){
                if(!datos[k] && base[k]) datos[k] = base[k];
            }
        }
        sincronizarSesionActasV561_(datos);
        if(error){
            mostrar(datos, "No se pudo completar la consulta. Revisa los códigos y vuelve a consultar antes de guardar.", "warn", true);
        }else if(datos.encontradoMapa && datos.encontradoProduccion){
            if(datos.cliente && datos.dni && datos.cuadrilla && datos.fechaGestion){
                consultasCompletasActa.set(form, {vigente, fecha:Date.now()});
            }
            mostrar(datos, "Datos actuales encontrados en Mapa Operativo y Producción.", "ok");
        }else if(datos.encontradoMapa){
            mostrar(datos, "Mapa Operativo encontrado. La partida queda pendiente hasta que Producción tenga una coincidencia válida.", "warn");
        }else{
            mostrar(datos, "No se encontró la orden. Verifica los códigos y la actualización del Mapa Operativo.", "warn");
        }
    }

    const enCurso = {vigente, tarea:consultar()};
    consultaActaEnCurso = enCurso;
    try{ await enCurso.tarea; }
    finally{ if(consultaActaEnCurso === enCurso) consultaActaEnCurso = null; }
}

async function mostrarFormularioActa(codigoPedidoPrefill, idActaPrefill){
    const u = usuarioActualActas();
    let actaPrefill = null;
    if(codigoPedidoPrefill){
        try{
            const data = await apiActas({accion:"listarActasEscaneadas", usuario:u.usuario});
            actaPrefill = (data.actas || []).find(a => idActaPrefill ? String(a.id||"")===String(idActaPrefill) : (a.codigoPedido || "").toString() === codigoPedidoPrefill.toString()) || null;
        }catch(e){}
    }
    const esFaltante = !!(actaPrefill && esActaFaltantePendiente(actaPrefill));
    // V651: Almacén carga nuevas actas y reemplaza únicamente sus actas observadas.
    // Los técnicos conservan sus permisos originales y las actas aprobadas se protegen.
    const puedeSubir = u.perfil === "TECNICO" || esAlmacenActas(u.perfil);
    if(!puedeSubir){
        alert("Tu perfil no tiene permiso para cargar actas PDF.");
        return;
    }
    if(codigoPedidoPrefill && !actaPrefill){
        alert("No se encontró el acta para corregir. Actualiza Gestión de Actas.");
        return;
    }
    if(esAlmacenActas(u.perfil) && actaPrefill){
        if(normalizarActas(actaPrefill.sede) !== normalizarActas(u.sede)){
            alert("Almacén solo puede corregir actas de su propia sede.");
            return;
        }
        if(!estaObservadaActa(actaPrefill) || estaFinalizadaActa(actaPrefill) || !actaPrefill.linkActa){
            alert("Solo se permite reemplazar PDF de actas observadas y no finalizadas.");
            return;
        }
    }
    // V561: en un acta nueva no se pinta cuadrilla/fecha desde localStorage.
    // Esos datos deben venir de la orden vigente en Mapa Operativo.
    window._actaAutomaticosBase = {
        sede:actaPrefill?.sede || "",
        cuadrilla:actaPrefill?.cuadrilla || "",
        fechaGestion:actaPrefill?.fechaGestion || "",
        tipoEjecucion:actaPrefill?.tipoEjecucion || "",
        tipoPartida:actaPrefill?.tipoPartida || "",
        dni:actaPrefill?.dni || "",
        cliente:actaPrefill?.cliente || "",
        codigoPedidoOriginal:(actaPrefill?.codigoPedido || codigoPedidoPrefill || "").toString(),
        codigoOrdenOriginal:(actaPrefill?.codigoOrden || "").toString()
    };
    window._actaAutomaticosActuales = Object.assign({}, window._actaAutomaticosBase);
    mostrarPantalla(`
        ${estiloActas()}
        <div class="actas-wrap">
            <div class="actas-head"><h2>📄 ${esFaltante ? "Completar Acta Faltante" : (codigoPedidoPrefill ? "Reemplazar Acta Observada" : "Subir Acta Escaneada")}</h2><p>Ingresa los códigos, el número de acta y adjunta el PDF. Los demás datos se completan automáticamente.</p></div>
            <form id="formActa" onsubmit="event.preventDefault(); guardarActa(this.querySelector('[data-guardar]'))">
                <details id="guiaCodigosActa" class="actas-code-guide actas-code-guide-top">
                    <summary>¿Dónde encuentro los códigos?</summary>
                    <div class="actas-code-guide-body">
                        <img src="./img/guia_codigos_acta.png?v=V268" alt="Guía para ubicar el código de orden y el código de pedido">
                        <p><b>Código de orden:</b> aparece junto a “Orden N.°”.<br><b>Código de pedido:</b> aparece junto a “Seguimiento Cliente”.</p>
                    </div>
                </details>
                <div class="actas-upload-layout">
                    <div class="actas-upload-main">
                        <div class="actas-grid">
                            <div class="actas-field"><label>Código de orden</label><input id="actaCodigoOrden" value="${limpiarHtmlActas(actaPrefill?.codigoOrden || "")}" required oninput="programarConsultaDatosAutomaticosActa()" onblur="consultarDatosAutomaticosFormularioActa()"></div>
                            <div class="actas-field"><label>Código de pedido</label><input id="actaCodigoPedido" value="${limpiarHtmlActas(codigoPedidoPrefill || actaPrefill?.codigoPedido || "")}" ${codigoPedidoPrefill ? "readonly" : ""} required oninput="programarConsultaDatosAutomaticosActa()" onblur="consultarDatosAutomaticosFormularioActa()"></div>
                            <div class="actas-field" style="grid-column:1/-1"><label>Número de acta</label><input id="actaNumeroActa" value="${limpiarHtmlActas(actaPrefill?.numeroActa || "")}" placeholder="Ej.: 00015487" required></div>
                            <div class="actas-auto-card">
                                <div class="actas-auto-title">Datos automáticos</div>
                                <div class="actas-auto-grid">
                                    <div class="actas-auto-item"><span>Sede</span><b id="actaAutoSede"></b></div>
                                    <div class="actas-auto-item"><span>Cuadrilla</span><b id="actaAutoCuadrilla"></b></div>
                                    <div class="actas-auto-item"><span>Fecha de gestión</span><b id="actaAutoFecha"></b></div>
                                    <div class="actas-auto-item"><span>Tipo de ejecución</span><b id="actaAutoTipoEjecucion"></b></div>
                                    <div class="actas-auto-item"><span>Tipo de partida</span><b id="actaAutoTipoPartida"></b></div>
                                    <div class="actas-auto-item"><span>DNI</span><b id="actaAutoDni"></b></div>
                                    <div class="actas-auto-item"><span>Cliente</span><b id="actaAutoCliente"></b></div>
                                </div>
                                <div id="actaAutoEstado" class="actas-auto-status"></div>
                            </div>
                            <div class="actas-field" style="grid-column:1/-1"><label>Acta escaneada PDF</label><input type="file" id="actaPdf" accept="application/pdf,.pdf" required></div>
                        </div>
                        <div id="actaMsg"></div>
                        <div class="actas-actions">
                            <button class="actas-btn ok" data-guardar type="submit">${esFaltante ? "Completar acta" : (codigoPedidoPrefill ? "Reemplazar PDF" : "Guardar Acta")}</button>
                            <button class="actas-btn sec" type="button" onclick="mostrarGestionActas()">Cancelar</button>
                        </div>
                    </div>
                </div>
            </form>
        </div>
    `);
    pintarDatosAutomaticosActa(window._actaAutomaticosBase, "Los datos se completarán automáticamente al validar los códigos.", "");
    if(document.getElementById("actaCodigoOrden")?.value || document.getElementById("actaCodigoPedido")?.value){
        consultarDatosAutomaticosFormularioActa();
    }
}


async function mostrarFormularioActaFaltante(){
    const u = usuarioActualActas();
    if(!(esAlmacenActas(u.perfil) || esJefaturaAlmacenActas(u.perfil))) return alert("No tiene permiso para registrar actas faltantes.");
    let cuadrillas = [];
    try{ cuadrillas = (await apiActas({accion:"listarCuadrillasActasFaltantes",usuario:u.usuario})).cuadrillas || []; }
    catch(err){ return alert("❌ "+err.message); }
    const sedes = [...new Set(cuadrillas.map(x=>x.sede).filter(Boolean))].sort();
    mostrarPantalla(`
        ${estiloActas()}
        <div class="actas-wrap">
            <div class="actas-head" style="background:linear-gradient(135deg,#c2410c,#f97316)"><h2>⚠ Registrar Acta Faltante</h2><p>La alerta aparecerá en color anaranjado al técnico de la cuadrilla para que complete el PDF y entregue el acta física.</p></div>
            <form onsubmit="event.preventDefault();guardarActaFaltante(this.querySelector('[data-guardar-faltante]'))">
                <div class="actas-grid">
                    <div class="actas-field"><label>Sede</label><select id="faltanteSede" required onchange="actualizarCuadrillasFaltantes()">${sedes.map(x=>`<option value="${limpiarHtmlActas(x)}">${limpiarHtmlActas(x)}</option>`).join("")}</select></div>
                    <div class="actas-field"><label>Cuadrilla</label><select id="faltanteCuadrilla" required></select></div>
                    <div class="actas-field"><label>Fecha de gestión</label><input type="date" id="faltanteFecha" required></div>
                    <div class="actas-field"><label>Tipo de ejecución</label><select id="faltanteTipoEjecucion" required onchange="cargarTiposPartidaFaltante()"><option value="INSTALACION">INSTALACIÓN</option><option value="VISITA TECNICA">VISITA TÉCNICA / POSTVENTA</option></select></div>
                    <div class="actas-field" style="grid-column:1/-1"><label>Tipo de partida</label><select id="faltanteTipoPartida" required></select></div>
                    <div class="actas-field"><label>Código de orden</label><input id="faltanteCodigoOrden" required></div>
                    <div class="actas-field"><label>Código de pedido</label><input id="faltanteCodigoPedido" required></div>
                    <div class="actas-field"><label>Número de acta (si se conoce)</label><input id="faltanteNumeroActa"></div>
                    <div class="actas-field" style="grid-column:1/-1"><label>Motivo del faltante</label><textarea id="faltanteMotivo" rows="3" required placeholder="Ej.: Acta física no entregada al almacén"></textarea></div>
                </div>
                <div id="faltanteMsg"></div>
                <div class="actas-actions"><button class="actas-btn orange" data-guardar-faltante type="submit">Registrar faltante</button><button class="actas-btn sec" type="button" onclick="mostrarGestionActas()">Cancelar</button></div>
            </form>
        </div>`);
    window._cuadrillasFaltantesActas = cuadrillas;
    const sedeSel=document.getElementById("faltanteSede");
    if(esAlmacenActas(u.perfil) && sedeSel){ sedeSel.value=u.sede; sedeSel.disabled=true; }
    document.getElementById("faltanteFecha").value=new Date().toISOString().slice(0,10);
    actualizarCuadrillasFaltantes();
    cargarTiposPartidaFaltante();
}

function actualizarCuadrillasFaltantes(){
    const sede=normalizarActas(document.getElementById("faltanteSede")?.value||"");
    const sel=document.getElementById("faltanteCuadrilla");
    const lista=(window._cuadrillasFaltantesActas||[]).filter(x=>normalizarActas(x.sede)===sede);
    if(sel) sel.innerHTML=`<option value="">Seleccione...</option>`+lista.map(x=>`<option value="${limpiarHtmlActas(x.cuadrilla)}">${limpiarHtmlActas(x.cuadrilla)}</option>`).join("");
}

async function cargarTiposPartidaFaltante(){
    const tipo=document.getElementById("faltanteTipoEjecucion")?.value||"INSTALACION";
    const sel=document.getElementById("faltanteTipoPartida");
    if(!sel) return;
    try{
        const data=await apiActas({accion:"listarTiposPartidaActas",tipoEjecucion:tipo});
        sel.innerHTML=`<option value="">Seleccione...</option>`+(data.tipos||[]).map(t=>`<option value="${limpiarHtmlActas(t)}">${limpiarHtmlActas(t)}</option>`).join("");
    }catch(e){sel.innerHTML=`<option value="">Error</option>`;}
}

async function guardarActaFaltante(btn){
    const u=usuarioActualActas(), msg=document.getElementById("faltanteMsg");
    try{
        if(btn){btn.disabled=true;btn.textContent="Guardando...";}
        await apiActas({accion:"registrarActaFaltante",usuario:u.usuario,cuadrilla:document.getElementById("faltanteCuadrilla").value,fechaGestion:document.getElementById("faltanteFecha").value,tipoEjecucion:document.getElementById("faltanteTipoEjecucion").value,tipoPartida:document.getElementById("faltanteTipoPartida").value,codigoOrden:document.getElementById("faltanteCodigoOrden").value,codigoPedido:document.getElementById("faltanteCodigoPedido").value,numeroActa:document.getElementById("faltanteNumeroActa").value,motivoActaFaltante:document.getElementById("faltanteMotivo").value});
        if(msg) msg.innerHTML=`<div class="actas-msg ok">✅ Acta faltante registrada. El técnico ya puede visualizarla.</div>`;
        setTimeout(mostrarGestionActas,900);
    }catch(err){if(msg)msg.innerHTML=`<div class="actas-msg err">❌ ${limpiarHtmlActas(err.message)}</div>`;}
    finally{if(btn){btn.disabled=false;btn.textContent="Registrar faltante";}}
}

async function cargarTiposPartidaActas(){
    const sel = document.getElementById("actaTipoPartida");
    const tipo = document.getElementById("actaTipoEjecucion")?.value || "INSTALACION";
    if(!sel) return;
    try{
        const data = await apiActas({accion:"listarTiposPartidaActas", tipoEjecucion:tipo});
        let tipos = data.tipos || [];

        // Seguridad adicional en frontend: si el Apps Script devuelve todo el catálogo,
        // aquí se vuelve a filtrar para que el técnico no elija una partida incorrecta.
        if(normalizarActas(tipo) === "INSTALACION"){
            tipos = (data.instalaciones && data.instalaciones.length ? data.instalaciones : tipos.filter(esPartidaInstalacionActas));
        }else{
            tipos = (data.visitaTecnica && data.visitaTecnica.length ? data.visitaTecnica : tipos.filter(t => !esPartidaInstalacionActas(t)));
        }

        sel.innerHTML = `<option value="">Seleccione...</option>` + tipos.map(t => `<option value="${limpiarHtmlActas(t)}">${limpiarHtmlActas(t)}</option>`).join("");
    }catch(err){
        sel.innerHTML = `<option value="">Error al cargar catálogo</option>`;
    }
}

function leerPdfActa(file){
    return new Promise((resolve,reject)=>{
        if(!file) return reject(new Error("Debe seleccionar un PDF"));
        if(file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return reject(new Error("Solo se permite PDF"));
        const reader = new FileReader();
        reader.onload = () => resolve({
            base64: reader.result.split(",")[1],
            nombre: file.name,
            mime: file.type || "application/pdf"
        });
        reader.onerror = () => reject(new Error("No se pudo leer el PDF"));
        reader.readAsDataURL(file);
    });
}

async function guardarActa(btn){
    const u = usuarioActualActas();
    const msg = document.getElementById("actaMsg");
    try{
        if(btn){btn.disabled = true; btn.innerHTML = "Guardando...";}
        const pdf = await leerPdfActa(document.getElementById("actaPdf")?.files[0]);
        const payload = {
            accion:"registrarActaEscaneada",
            usuario:u.usuario,
            codigoOrden:document.getElementById("actaCodigoOrden").value,
            codigoPedido:document.getElementById("actaCodigoPedido").value,
            numeroActa:document.getElementById("actaNumeroActa").value,
            archivoBase64:pdf.base64,
            archivoNombre:pdf.nombre,
            archivoMimeType:pdf.mime
        };
        const data = await apiActas(payload);
        const pendientes = [];
        if(!data.tipoPartida) pendientes.push("tipo de partida");
        if(!data.dni) pendientes.push("DNI");
        if(!data.cliente) pendientes.push("cliente");
        const nota = pendientes.length ? `<br><small>Datos pendientes de actualización automática: ${limpiarHtmlActas(pendientes.join(", "))}.</small>` : "";
        const notaFecha = normalizarActas(data.estadoFechaCarpeta) === "PENDIENTE_MAPA"
            ? `<br><small>Fecha: PENDIENTE. El sistema buscará la fecha real en Mapa Operativo durante 24 horas.</small>`
            : `<br><small>Fecha de atención: ${fechaVisibleActas(data.fechaCarpeta || data.datosAutomaticos?.fechaGestion || "")}</small>`;
        if(msg) msg.innerHTML = `<div class="actas-msg ok">✅ Acta registrada correctamente.<br>Archivo: ${limpiarHtmlActas(data.nombreArchivo)}<br>Estado: PENDIENTE<br>Versión: ${data.version || 1}${notaFecha}${nota}</div>`;
        setTimeout(mostrarGestionActas, 1200);
    }catch(err){
        if(msg) msg.innerHTML = `<div class="actas-msg err">❌ ${limpiarHtmlActas(err.message)}</div>`;
    }finally{
        if(btn){btn.disabled = false; btn.innerHTML = "Guardar Acta";}
    }
}


async function verDetalleActa(id){
    try{
        const u = usuarioActualActas();
        // El botón de detalle pertenece a la fila ya disponible. Validar o
        // modificar sigue exigiendo las comprobaciones originales del servidor.
        const local = esJefaturaAlmacenActas(u.perfil) && document.getElementById("actasGestionJefatura")
            && (window._actasTodas || []).find(x=>x.id===id);
        const a = local || (await apiActas({accion:"listarActasEscaneadas", usuario:u.usuario})).actas?.find(x=>x.id===id);
        if(!a) throw new Error("No se encontró el acta");
        alert(`DETALLE DE ACTA

Fecha registro: ${fechaVisibleActas(a.fechaRegistro)} ${formatearHoraPeruApp(a.horaRegistro || "", false)}
Fecha gestión: ${fechaVisibleActas(a.fechaGestion)}
Estado de fecha: ${a.estadoFechaCarpeta || "CONFIRMADA"}
Fecha de carpeta: ${fechaVisibleActas(a.fechaCarpeta || a.fechaGestion)}
Origen de fecha: ${a.origenFechaCarpeta || "REGISTRO ANTERIOR"}
Número de acta: ${a.numeroActa || "-"}
Código de pedido: ${a.codigoPedido || "-"}
Código de orden: ${a.codigoOrden || "-"}
Tipo de ejecución: ${a.tipoEjecucion || "-"}
Tipo de partida: ${a.tipoPartida || "-"}
DNI: ${a.dni || "-"}
Cliente: ${a.cliente || "-"}
Sede: ${a.sede || "-"}
Cuadrilla: ${a.cuadrilla || "-"}
Supervisor: ${a.supervisor || "-"}
Técnico: ${a.tecnico || "-"}

VALIDACIÓN DE ESCANEO
Estado: ${a.estadoVisibleTecnico || a.estado || "PENDIENTE"}
Resultado Almacén: ${a.resultadoAlmacen || "PENDIENTE"}
Motivo Almacén: ${a.motivoAlmacen || "-"}
Resultado Jefatura: ${a.resultadoJefatura || "PENDIENTE"}
Motivo Jefatura: ${a.motivoJefatura || "-"}

ENTREGA FÍSICA
Estado: ${a.estadoEntregaFisica || "PENDIENTE"}
Confirmado por: ${a.confirmadoFisicoPor || "-"}
Perfil: ${a.perfilConfirmacionFisica || "-"}
Fecha: ${fechaVisibleActas(a.fechaConfirmacionFisica)}
Hora: ${formatearHoraPeruApp(a.horaConfirmacionFisica || "", false) || "-"}
Motivo reversión: ${a.motivoReversionFisica || "-"}

ACTA FALTANTE
Origen registro: ${a.origenRegistro || "TECNICO"}
Motivo faltante: ${a.motivoActaFaltante || "-"}
Registrado por: ${a.registradoFaltantePor || "-"}
Fecha registro faltante: ${fechaVisibleActas(a.fechaRegistroFaltante)}
Hora registro faltante: ${formatearHoraPeruApp(a.horaRegistroFaltante || "", false) || "-"}

Versión PDF: ${a.version || 1}`);
    }catch(err){
        alert("❌ " + err.message);
    }
}

async function confirmarFechaAtencionActaFrontend(id){
    const fecha = (prompt("Ingrese la fecha real de atención en formato AAAA-MM-DD\nEjemplo: 2026-07-30") || "").trim();
    if(!fecha) return;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return alert("Ingrese la fecha con formato AAAA-MM-DD.");
    if(!confirm(`¿Confirmar ${fechaVisibleActas(fecha)} como fecha real de atención?\nEl PDF se moverá a esa carpeta.`)) return;
    const u = usuarioActualActas();
    try{
        await apiActas({accion:"confirmarFechaAtencionActa", usuario:u.usuario, id:id, fechaGestion:fecha});
        alert("✅ Fecha confirmada. El PDF fue movido a la carpeta correcta.");
        const vista = obtenerEstadoVistaActas();
        await cargarActas(vista);
    }catch(err){
        alert("❌ " + err.message);
    }
}

async function cambiarEntregaFisicaActa(id, estado){
    const u = usuarioActualActas();
    let motivo = "";
    if(estado === "PENDIENTE"){
        motivo = prompt("Ingrese el motivo para regresar la entrega física a pendiente:") || "";
        if(!motivo.trim()) return alert("Debe ingresar el motivo de reversión.");
    }else if(!confirm("¿Confirmar que el acta fue entregada físicamente al almacén?")){
        return;
    }
    try{
        await apiActas({accion:"actualizarEntregaFisicaActa", usuario:u.usuario, id, estado, motivoReversion:motivo});
        alert(estado === "ENTREGADA" ? "✅ Entrega física confirmada." : "✅ Entrega física regresada a pendiente.");
        const vista = obtenerEstadoVistaActas();
        await cargarActas(vista);
    }catch(err){
        alert("❌ " + err.message);
    }
}

async function validarActa(id, resultado){
    const u = usuarioActualActas();
    let motivo = "";
    if(resultado === "OBSERVADO"){
        motivo = prompt("Ingrese motivo de observación:") || "";
        if(!motivo.trim()) return alert("Debe ingresar el motivo.");
    }else{
        const texto = esJefaturaAlmacenActas(u.perfil) ? "¿Confirmar acta correcta y finalizar?" : "¿Confirmar primera validación correcta?";
        if(!confirm(texto)) return;
    }
    try{
        await apiActas({accion:"validarActaEscaneada", usuario:u.usuario, id, resultado, motivoObservacion:motivo});
        alert("✅ Validación registrada.");
        const vista = obtenerEstadoVistaActas();
        await cargarActas(vista);
    }catch(err){
        alert("❌ " + err.message);
    }
}


/* =========================
   RECEPCIÓN MASIVA Y CARGOS DE ACTAS - V265
========================= */

function etiquetaEstadoValidacionCargoActas(estado){
    const e=normalizarActas(estado);
    if(e==="VALIDA") return `<span class="actas-status-valida">✅ Registrada y escaneada</span>`;
    if(e==="YA_ENTREGADA") return `<span class="actas-status-info">🔵 Ya entregada</span>`;
    if(e==="OTRA_CUADRILLA") return `<span class="actas-status-warn">🟠 Otra cuadrilla</span>`;
    if(e==="DUPLICADA") return `<span class="actas-status-warn">⚪ Duplicada en la lista</span>`;
    if(e==="FECHA_PENDIENTE") return `<span class="actas-status-warn">🕒 Fecha de atención pendiente</span>`;
    return `<span class="actas-status-error">⚠️ No registrada / sin PDF</span>`;
}

async function mostrarRecepcionMasivaActas(){
    const u=usuarioActualActas();
    if(!(esAlmacenActas(u.perfil)||esJefaturaAlmacenActas(u.perfil))) return alert("No tiene permiso para recibir varias actas.");
    let cuadrillas=[];
    try{ cuadrillas=(await apiActas({accion:"listarCuadrillasActasFaltantes",usuario:u.usuario})).cuadrillas||[]; }
    catch(err){ return alert("❌ "+err.message); }
    const sedes=[...new Set(cuadrillas.map(x=>x.sede).filter(Boolean))].sort();
    window._cuadrillasRecepcionActas=cuadrillas;
    window._validacionRecepcionActas=null;
    mostrarPantalla(`
        ${estiloActas()}
        <div class="actas-wrap">
            <div class="actas-head" style="background:linear-gradient(135deg,#047857,#16a34a)"><h2>📦 Recibir varias actas</h2><p>Ingrese hasta 20 números. Solo se confirmarán actas previamente escaneadas por el técnico.</p></div>
            <div class="actas-masiva-card">
                <div class="actas-grid">
                    <div class="actas-field"><label>Sede</label><select id="cargoActasSede" onchange="actualizarCuadrillasRecepcionActas()">${sedes.map(s=>`<option value="${limpiarHtmlActas(s)}">${limpiarHtmlActas(s)}</option>`).join("")}</select></div>
                    <div class="actas-field"><label>Cuadrilla</label><select id="cargoActasCuadrilla" required></select></div>
                    <div class="actas-field" style="grid-column:1/-1"><label>Números de acta (máximo 20)</label><textarea id="cargoActasNumeros" rows="9" placeholder="00124567\n00124568\n00124569\nTambién puede separar por comas"></textarea></div>
                </div>
                <div class="actas-actions"><button class="actas-btn blue" id="btnValidarCargoActas" onclick="validarRecepcionMasivaActasFrontend(this)">Validar actas</button><button class="actas-btn sec" onclick="mostrarGestionActas()">Cancelar</button></div>
                <div id="cargoActasValidacion"></div>
            </div>
        </div>`);
    const sedeSel=document.getElementById("cargoActasSede");
    if(esAlmacenActas(u.perfil)&&sedeSel){sedeSel.value=u.sede;sedeSel.disabled=true;}
    actualizarCuadrillasRecepcionActas();
}

function actualizarCuadrillasRecepcionActas(){
    const sede=normalizarActas(document.getElementById("cargoActasSede")?.value||"");
    const sel=document.getElementById("cargoActasCuadrilla");
    const lista=(window._cuadrillasRecepcionActas||[]).filter(x=>normalizarActas(x.sede)===sede);
    if(sel) sel.innerHTML=`<option value="">Seleccione cuadrilla</option>`+lista.map(x=>`<option value="${limpiarHtmlActas(x.cuadrilla)}">${limpiarHtmlActas(x.cuadrilla)}</option>`).join("");
}

async function validarRecepcionMasivaActasFrontend(btn){
    const u=usuarioActualActas(),cuadrilla=document.getElementById("cargoActasCuadrilla")?.value||"",numeros=document.getElementById("cargoActasNumeros")?.value||"",cont=document.getElementById("cargoActasValidacion");
    if(!cuadrilla) return alert("Seleccione una cuadrilla.");
    if(!numeros.trim()) return alert("Ingrese los números de acta.");
    try{
        if(btn){btn.disabled=true;btn.textContent="Validando...";}
        const data=await apiActas({accion:"validarRecepcionMasivaActas",usuario:u.usuario,cuadrilla,numerosActa:numeros});
        window._validacionRecepcionActas=data;
        renderValidacionRecepcionMasivaActas(data,cont);
    }catch(err){ if(cont)cont.innerHTML=`<div class="actas-msg err">❌ ${limpiarHtmlActas(err.message)}</div>`; }
    finally{if(btn){btn.disabled=false;btn.textContent="Validar actas";}}
}

function renderValidacionRecepcionMasivaActas(data,cont){
    if(!cont) return;
    const r=data.resumen||{};
    const filas=(data.resultados||[]).map(x=>`<tr><td>${x.posicion}</td><td><b>${limpiarHtmlActas(x.numeroActa||x.numeroIngresado||"")}</b></td><td>${etiquetaEstadoValidacionCargoActas(x.estado)}</td><td>${limpiarHtmlActas(x.detalle||"")}</td><td>${fechaVisibleActas(x.fechaAtencion||"")}</td></tr>`).join("");
    cont.innerHTML=`
        <div class="actas-masiva-summary">
            <div class="actas-masiva-kpi"><b>${r.ingresadas||0}</b><span>INGRESADAS</span></div>
            <div class="actas-masiva-kpi"><b>${r.validas||0}</b><span>VÁLIDAS</span></div>
            <div class="actas-masiva-kpi"><b>${r.noRegistradas||0}</b><span>NO REGISTRADAS</span></div>
            <div class="actas-masiva-kpi"><b>${r.yaEntregadas||0}</b><span>YA ENTREGADAS</span></div>
            <div class="actas-masiva-kpi"><b>${(r.otraCuadrilla||0)+(r.duplicadas||0)}</b><span>OTRAS / DUPLICADAS</span></div>
            <div class="actas-masiva-kpi"><b>${r.fechasPendientes||0}</b><span>FECHA PENDIENTE</span></div>
        </div>
        <div style="overflow:auto"><table class="actas-table"><thead><tr><th>#</th><th>Número de acta</th><th>Resultado</th><th>Detalle</th><th>Fecha atención</th></tr></thead><tbody>${filas}</tbody></table></div>
        <div class="actas-msg info">Se recibirán únicamente <b>${r.validas||0}</b> actas válidas. Las demás permanecerán sin cambios.</div>
        ${(r.validas||0)>0?`<div class="actas-actions"><button class="actas-btn ok" id="btnConfirmarCargoActas" onclick="confirmarRecepcionMasivaActasFrontend(this)">Confirmar recepción y generar cargo</button></div>`:""}`;
}

async function confirmarRecepcionMasivaActasFrontend(btn){
    const u=usuarioActualActas(),cuadrilla=document.getElementById("cargoActasCuadrilla")?.value||"",numeros=document.getElementById("cargoActasNumeros")?.value||"",cont=document.getElementById("cargoActasValidacion");
    if(!confirm("¿Confirmar la recepción física de las actas válidas y generar el cargo A4?")) return;
    try{
        if(btn){btn.disabled=true;btn.textContent="Generando cargo...";}
        const data=await apiActas({accion:"confirmarRecepcionMasivaActas",usuario:u.usuario,cuadrilla,numerosActa:numeros});
        descargarPdfBase64CargoActas(data.pdfBase64,data.nombrePdf||`${data.idCargo}.pdf`);
        if(cont)cont.innerHTML=`<div class="actas-cargo-result"><h3 style="margin:0 0 7px">✅ Cargo generado</h3><div><b>${limpiarHtmlActas(data.idCargo)}</b> · ${data.totalActas||0} actas · ${limpiarHtmlActas(data.fechaVisible||"")} ${limpiarHtmlActas(formatearHoraPeruApp(data.horaVisible||"",false))} — Hora Perú</div><div class="actas-actions"><a class="actas-btn blue" href="${limpiarHtmlActas(data.linkPdf||data.descargaPdf||"")}" target="_blank" rel="noopener">Ver / imprimir cargo</a><button class="actas-btn sec" onclick="mostrarGestionActas()">Volver a Gestión de Actas</button></div></div>`;
    }catch(err){if(cont)cont.innerHTML+=`<div class="actas-msg err">❌ ${limpiarHtmlActas(err.message)}</div>`;}
    finally{if(btn){btn.disabled=false;btn.textContent="Confirmar recepción y generar cargo";}}
}

function descargarPdfBase64CargoActas(base64,nombre){
    if(!base64) return;
    const bin=atob(base64),bytes=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
    const a=document.createElement("a");a.href=url;a.download=nombre||"cargo_actas.pdf";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
}

function prepararHistorialCargosActas(){
    const cont = document.getElementById("actasCargosHistorial");
    if(!cont) return;
    window._cargosActas = [];
    cont.innerHTML = '<details class="actas-cargos-history"><summary>📚 Historial de cargos</summary><div class="actas-cargos-body"></div></details>';
    const panel = cont.querySelector("details");
    panel.ontoggle = () => {
        if(!panel.open) return;
        panel.ontoggle = null;
        cargarHistorialCargosActas();
    };
}

async function cargarHistorialCargosActas(){
    const cont=document.getElementById("actasCargosHistorial");
    if(!cont)return;
    const u=usuarioActualActas();
    const abierto=!!cont.querySelector("details")?.open;
    const vigente=()=>document.getElementById("actasCargosHistorial")===cont && JSON.stringify(usuarioActualActas())===JSON.stringify(u);
    cont.innerHTML=`<details class="actas-cargos-history" ${abierto?"open":""}><summary>📚 Historial de cargos</summary><div class="actas-cargos-body">Cargando historial...</div></details>`;
    try{
        const data=await apiActas({accion:"listarCargosActas",usuario:u.usuario});
        if(!vigente())return;
        window._cargosActas=data.cargos||[];
        renderHistorialCargosActas();
    }catch(err){
        if(!vigente())return;
        cont.querySelector(".actas-cargos-body").innerHTML=`<div class="actas-msg err">❌ ${limpiarHtmlActas(err.message)} <button type="button" class="actas-btn sec" onclick="cargarHistorialCargosActas()">Reintentar historial</button></div>`;
    }
}

function renderHistorialCargosActas(){
    const cont=document.getElementById("actasCargosHistorial");if(!cont)return;
    const lista=window._cargosActas||[];
    const sedes=[...new Set(lista.map(x=>x.sede).filter(Boolean))].sort();
    const cuadrillas=[...new Set(lista.map(x=>x.cuadrilla).filter(Boolean))].sort();
    cont.innerHTML=`<details class="actas-cargos-history" ${cont.querySelector("details")?.open?"open":""}><summary>📚 Historial de cargos <span class="actas-count">${lista.length}</span></summary><div class="actas-cargos-body">
        <div class="actas-cargos-filtros">
            <div class="actas-filter-field"><label>N.º cargo</label><input id="fCargoNumero" oninput="aplicarFiltrosCargosActas()" placeholder="Buscar cargo"></div>
            <div class="actas-filter-field"><label>Fecha entrega</label><input type="date" id="fCargoFecha" onchange="aplicarFiltrosCargosActas()"></div>
            <div class="actas-filter-field"><label>Sede</label><select id="fCargoSede" onchange="aplicarFiltrosCargosActas()"><option value="">Todas</option>${sedes.map(x=>`<option>${limpiarHtmlActas(x)}</option>`).join("")}</select></div>
            <div class="actas-filter-field"><label>Cuadrilla</label><select id="fCargoCuadrilla" onchange="aplicarFiltrosCargosActas()"><option value="">Todas</option>${cuadrillas.map(x=>`<option>${limpiarHtmlActas(x)}</option>`).join("")}</select></div>
            <div class="actas-filter-field"><label>Responsable</label><input id="fCargoResponsable" oninput="aplicarFiltrosCargosActas()" placeholder="Usuario que recibió"></div>
        </div><div id="listaCargosActas"></div></div></details>`;
    renderListaCargosActas(lista);
}

function fechaIsoCargoActas(valor){
    if(!valor)return"";const d=new Date(valor);if(!isNaN(d.getTime()))return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Lima",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);return fechaIsoFiltroActas(valor);
}

function aplicarFiltrosCargosActas(){
    const numero=normalizarActas(document.getElementById("fCargoNumero")?.value||""),fecha=document.getElementById("fCargoFecha")?.value||"",sede=normalizarActas(document.getElementById("fCargoSede")?.value||""),cuadrilla=normalizarActas(document.getElementById("fCargoCuadrilla")?.value||""),resp=normalizarActas(document.getElementById("fCargoResponsable")?.value||"");
    const lista=(window._cargosActas||[]).filter(x=>(!numero||normalizarActas(x.idCargo).includes(numero))&&(!fecha||fechaIsoCargoActas(x.fechaEntrega)===fecha)&&(!sede||normalizarActas(x.sede)===sede)&&(!cuadrilla||normalizarActas(x.cuadrilla)===cuadrilla)&&(!resp||normalizarActas(x.usuarioRecibe).includes(resp)));
    renderListaCargosActas(lista);
}

function renderListaCargosActas(lista){
    const cont=document.getElementById("listaCargosActas");if(!cont)return;
    if(!lista.length){cont.innerHTML=`<div class="actas-empty">No hay cargos para los filtros seleccionados.</div>`;return;}
    cont.innerHTML=lista.map(x=>`<div class="actas-cargo-card"><div><b>${limpiarHtmlActas(x.idCargo||"")}</b><br><small>${fechaVisibleActas(x.fechaEntrega)} ${limpiarHtmlActas(formatearHoraPeruApp(x.horaEntrega||"",false))} — Hora Perú</small></div><div><b>${limpiarHtmlActas(x.cuadrilla||"")}</b><br><small>${limpiarHtmlActas(x.sede||"")} · ${limpiarHtmlActas(x.plataforma||"")}</small></div><div><b>${x.totalActas||0} actas</b><br><small>${limpiarHtmlActas(x.usuarioRecibe||"")}</small></div><div><a class="actas-btn blue" href="${limpiarHtmlActas(x.linkPdf||"")}" target="_blank" rel="noopener">Ver / descargar PDF</a></div></div>`).join("");
}


/* V658: Jefatura puede finalizar el escaneo directamente, igual que en la validación individual. */
const seleccionLoteActasV614 = new Set();
let procesandoLoteActas = false;
function elegibleLoteActasV614(a){
 const u=usuarioActualActas();
 if(!a || !a.id || !String(a.linkActa||"").trim() || esActaFaltantePendiente(a) || estaFinalizadaActa(a) || estaObservadaActa(a))return false;
 const alm=normalizarActas(a.resultadoAlmacen);
 const jef=normalizarActas(a.resultadoJefatura);
 if(normalizarActas(a.estado)!=="PENDIENTE" || normalizarActas(a.estadoVisibleTecnico)==="FINALIZADO")return false;
 if(esAlmacenActas(u.perfil))return normalizarActas(a.sede)===normalizarActas(u.sede) && !alm && !jef;
 if(esJefaturaAlmacenActas(u.perfil))return (!alm || alm==="CORRECTO") && !jef;
 return false;
}
function barraLoteActasV614(){
 const ayuda=esJefaturaAlmacenActas(usuarioActualActas().perfil)
  ? "Puedes finalizar escaneos pendientes con o sin OK previo de Almacén."
  : "Se registrará la primera validación de Almacén.";
 return '<div class="actas-card" style="background:#f8fafc;color:#0f172a;border:1px solid #94a3b8;padding:12px;margin-bottom:12px;border-radius:12px">' +
 '<b style="color:#0f172a">✅ Validación por lote (máximo 40 actas)</b>' +
 '<p style="color:#334155;font-size:12px">'+ayuda+' Marca solo los PDF revisados. La entrega física se confirma por separado.</p>' +
 '<b id="mv614Cantidad" aria-live="polite" style="color:#0f172a">0 seleccionadas</b> ' +
 '<button type="button" class="actas-btn ok" id="mv614Ejecutar" onclick="confirmarLoteActasV614()" disabled>Validar OK seleccionadas</button>' +
 '<button type="button" class="actas-btn sec" onclick="limpiarSeleccionLoteActasV614()">Desmarcar</button></div>';
}
function cambioSeleccionLoteActasV614(el){
 const id=el.dataset.id;
 if(procesandoLoteActas){el.checked=seleccionLoteActasV614.has(id);return;}
 if(el.checked){
  if(seleccionLoteActasV614.size>=40){el.checked=false;alert("Máximo 40 actas por lote.");return;}
  const a=(window._actasTodas||[]).find(x=>String(x.id)===id);
  if(!elegibleLoteActasV614(a)){el.checked=false;return;}
  seleccionLoteActasV614.add(id);
 }else seleccionLoteActasV614.delete(id);
 const label=document.getElementById("mv614Cantidad");
 if(label)label.textContent=seleccionLoteActasV614.size===1?"1 seleccionada":seleccionLoteActasV614.size+" seleccionadas";
 const btn=document.getElementById("mv614Ejecutar");
 if(btn)btn.disabled=seleccionLoteActasV614.size===0;
}
function limpiarSeleccionLoteActasV614(){
 if(procesandoLoteActas)return;
 seleccionLoteActasV614.clear();
 document.querySelectorAll(".mv614-checkbox").forEach(x=>x.checked=false);
 const c=document.getElementById("mv614Cantidad");if(c)c.textContent="0 seleccionadas";
 const b=document.getElementById("mv614Ejecutar");if(b)b.disabled=true;
}
// El listado abierto puede haberse quedado atrás mientras otra persona revisaba actas.
// Una lectura para el lote de Jefatura evita usar un PDF reemplazado o ya observado.
async function revisarLoteJefaturaV658(u, actas){
 const sedes=new Set(actas.map(a=>normalizarActas(a.sede)));
 const consulta={accion:"listarActasEscaneadas",usuario:u.usuario,estado:"PENDIENTE",__forzar:true};
 if(sedes.size===1)consulta.sede=actas[0].sede;
 const datos=await apiActas(consulta);
 if(!datos || datos.ok!==true || datos.__cacheVencida || !Array.isArray(datos.actas) ||
    (datos.perfil && normalizarActas(datos.perfil)!==u.perfil)){
  throw new Error("No se pudo verificar la lista vigente. Actualiza la vista.");
 }
 const actuales=new Map();
 for(const a of datos.actas){
  const id=String(a.id);
  actuales.set(id,actuales.has(id)?null:a);
 }
 for(const a of actas){
  const actual=actuales.get(String(a.id));
  if(!elegibleLoteActasV614(actual) ||
     ["sede","linkActa","numeroActa","codigoOrden","codigoPedido","version","resultadoAlmacen"]
       .some(k=>String(actual[k]??"")!==String(a[k]??""))){
   throw new Error("Cambió el acta "+(a.numeroActa||a.id)+". Actualiza la vista y revisa el lote.");
  }
 }
}

async function confirmarLoteActasV614(){
 const u=usuarioActualActas();
 const jefatura=esJefaturaAlmacenActas(u.perfil);
 if(procesandoLoteActas || !(esAlmacenActas(u.perfil)||jefatura))return;
 const ids=[...seleccionLoteActasV614];
 if(!ids.length||ids.length>40)return;
 const buscar=id=>(window._actasTodas||[]).find(x=>String(x.id)===id);
 const actas=ids.map(buscar);
 if(!actas.every(elegibleLoteActasV614)){alert("Hay actas no elegibles. Actualiza el listado.");return;}
 const directas=jefatura ? actas.filter(a=>!normalizarActas(a.resultadoAlmacen)).length : 0;
 const etapa=jefatura?"finalizar el escaneo":"registrar el OK de Almacén";
 const cantidad=ids.length===1?"1 acta":ids.length+" actas";
 const aviso=directas?"\n"+directas+" sin OK previo de Almacén.":"";
 if(!confirm("¿Deseas "+etapa+" de "+cantidad+"?"+aviso+"\nLa entrega física se mantiene sin cambios."))return;
 const boton=document.getElementById("mv614Ejecutar");
 const mismaSesion=()=>{
  const actual=usuarioActualActas();
  return u.usuario===actual.usuario && u.perfil===actual.perfil && u.sede===actual.sede;
 };
 procesandoLoteActas=true;
 let correctas=0,errores=[],iniciado=false;
 try{
  if(boton){boton.disabled=true;boton.textContent="Verificando selección…";}
  if(jefatura)await revisarLoteJefaturaV658(u,actas);
  if(!mismaSesion() || boton!==document.getElementById("mv614Ejecutar") ||
     !ids.every(id=>seleccionLoteActasV614.has(id)&&elegibleLoteActasV614(buscar(id)))){
   throw new Error("Cambió la sesión o la selección. Revisa el lote.");
  }
  iniciado=true;
  for(const id of ids){
   if(!mismaSesion())break;
   if(boton)boton.textContent="Procesando "+(correctas+errores.length+1)+" / "+ids.length;
   try{
    if(!elegibleLoteActasV614(buscar(id)))throw new Error("El acta cambió. Revisa su estado.");
    const r=await apiActas({accion:"validarActaEscaneada",usuario:u.usuario,id,resultado:"CORRECTO",motivoObservacion:""});
    if(!r || r.ok!==true || (r.id && String(r.id)!==id))throw new Error("Validación sin confirmar. Revisa el estado.");
    correctas++;
   }catch(e){errores.push(id+": "+String(e.message||e));}
  }
 }catch(e){
  alert((iniciado?"Se interrumpió el lote. Revisa el estado antes de continuar. ":"No se envió el lote. ")+String(e.message||e));
 }finally{
  procesandoLoteActas=false;
  if(boton){boton.textContent="Validar OK seleccionadas";boton.disabled=!seleccionLoteActasV614.size;}
 }
 if(!iniciado || !mismaSesion())return;
 alert("Validación finalizada. OK: "+correctas+". Errores: "+errores.length+(errores.length?"\n"+errores.slice(0,6).join("\n"):""));
 if(!document.getElementById("actasLista"))return;
 const vista=obtenerEstadoVistaActas();limpiarSeleccionLoteActasV614();
 await cargarActas({...vista,forzar:true});
}

/* V650: reapertura de escaneo por Jefatura; conserva PDF y entrega física.
   validarActa abre el catálogo vigente de motivos y usa el POST único existente. */
async function observarActaFinalizadaV650(id){
    const u=usuarioActualActas();
    if(!esJefaturaAlmacenActas(u.perfil)){
        alert("Solo Jefatura de Logística / Almacén puede observar un acta finalizada.");
        return;
    }
    if(!confirm("¿Marcar este escaneo finalizado como OBSERVADO? Deberá indicar el motivo. El PDF y la entrega física se conservan."))return;
    return await validarActa(id,"OBSERVADO");
}
