'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

function entorno() {
  const selector = {value: 'HERRAMIENTAS'};
  const panel = {dataset: {}};
  const campos = {ckTipoChecklist: selector, ckFormularioTipo: panel};
  const consultas = [], envios = [], avisos = [];
  const ctx = vm.createContext({
    console: {log() {}, warn() {}}, setTimeout, clearTimeout, AbortController,
    localStorage: {getItem: k => k === 'perfil' ? 'TECNICO' : 'PRUEBA'},
    document: {getElementById: id => campos[id] || null},
    alert: msg => avisos.push(msg),
    mv336ApiGet: async (_, p) => {
      assert.equal(p.accion, 'obtenerCatalogoHerramientasChecklist');
      return new Promise(resolve => consultas.push(herramienta => resolve({herramientas: [{herramienta}]})));
    },
    fetch: async (_, opts) => {
      envios.push(JSON.parse(opts.body));
      return {ok: true, text: async () => '{"ok":true}'};
    }
  });
  ctx.window = ctx;
  for (const js of ['checklist_almacen.js', 'checklist_confirmacion_v398.js']) {
    vm.runInContext(readFileSync(join(__dirname, '..', 'js', js), 'utf8'), ctx);
  }
  function elegir(tipo) {
    selector.value = tipo;
    return ctx.ckCambioTipoChecklist();
  }
  return {ctx, campos, consultas, envios, avisos, panel, elegir};
}

test('una respuesta tardía no reemplaza Documentación ni los datos escritos', async () => {
  const {ctx, panel, elegir, consultas} = entorno();
  const solicitud = elegir('HERRAMIENTAS');
  await elegir('DOCUMENTACION');
  assert.match(panel.innerHTML, /ckLicFrente/);
  assert.match(panel.innerHTML, /ckSoatArchivo/);
  assert.doesNotMatch(panel.innerHTML, /ckHerramientasLista|ckParrilla/);
  panel.innerHTML += '<span>Edición en curso</span>';
  const editado = panel.innerHTML;
  consultas[0]('TALADRO');
  await solicitud;
  assert.equal(panel.innerHTML, editado);
  assert.deepEqual(Array.from(ctx.ckTiposPermitidosPerfilV141('TECNICO')),
    ['HERRAMIENTAS', 'UNIDAD VEHICULAR', 'DOCUMENTACION', 'EPP']);
});

test('al volver a Herramientas solo se usa la última solicitud y se espera al catálogo', async () => {
  const {ctx, panel, elegir, consultas, avisos, envios} = entorno();
  const anterior = elegir('HERRAMIENTAS');
  await elegir('DOCUMENTACION');
  const reciente = elegir('HERRAMIENTAS');
  await ctx.ckGuardar();
  assert.equal(envios.length, 0);
  assert.match(avisos[0], /cargar la lista/);
  consultas[1]('EQUIPO NUEVO');
  await reciente;
  consultas[0]('EQUIPO ANTERIOR');
  await anterior;
  assert.match(panel.innerHTML, /EQUIPO NUEVO/);
  assert.match(ctx.ckHerramientasHtml(), /EQUIPO NUEVO/);
  assert.doesNotMatch(panel.innerHTML, /EQUIPO ANTERIOR/);
});

test('si falla el lector principal se abre la imagen por URL y se liberan los recursos', async () => {
  const {ctx} = entorno();
  let revocada, tamano;
  ctx.createImageBitmap = async () => { throw Error('The source image could not be decoded.'); };
  ctx.URL = {createObjectURL: () => 'blob:prueba', revokeObjectURL: url => { revocada = url; }};
  ctx.Image = class {
    set src(valor) { this.width = 3200; this.height = 2400; this.onload(); }
  };
  ctx.document.createElement = () => ({
    getContext: () => ({fillRect() {}, drawImage: (_, x, y, w, h) => { tamano = [w, h]; }}),
    toBlob: cb => cb({size: 3})
  });
  ctx.FileReader = class {
    readAsDataURL() { this.result = 'data:image/jpeg;base64,QUJD'; this.onload(); }
  };
  const foto = await ctx.ckFileData({name: 'foto.png', size: 100});
  assert.equal(revocada, 'blob:prueba');
  assert.deepEqual(tamano, [1280, 960]);
  assert.deepEqual({...foto}, {nombre: 'foto.jpg', mime: 'image/jpeg', base64: 'QUJD'});
});

test('un error señala el campo, conserva el formulario y permite reemplazar solo la foto dañada', async () => {
  const {ctx, campos, elegir, envios, avisos} = entorno();
  await elegir('DOCUMENTACION');
  for (const id of ['ckLicVence', 'ckSoatVence', 'ckRevVence']) campos[id] = {value: '2027-04-01'};
  campos.ckObsDoc = {value: 'Se conserva'};
  for (const id of ['ckLicFrente', 'ckLicReverso', 'ckSoatArchivo', 'ckRevArchivo']) {
    const pdf = !id.startsWith('ckLic');
    const aviso = {};
    campos[id] = {
      files: [{name: pdf ? 'prueba.pdf' : 'prueba.jpg', size: 10, type: pdf ? 'application/pdf' : 'image/jpeg'}],
      accept: pdf ? 'image/*,application/pdf' : 'image/*',
      parentElement: {querySelector: () => aviso}, aviso,
      setAttribute() {}, removeAttribute() {}, scrollIntoView() {}
    };
  }
  let lecturas = 0;
  ctx.ckFileData = async file => {
    lecturas++;
    if (!file.size) throw Error('The source image could not be decoded.');
    return {base64: 'QUJD', nombre: file.name, mime: 'image/jpeg'};
  };
  ctx.FileReader = class {
    readAsDataURL() { this.result = 'data:application/pdf;base64,JVBERi0xLjQK'; this.onload(); }
  };
  const dorso = campos.ckLicReverso;
  dorso.files = [{name: 'error.jpg', size: 0}];
  await ctx.ckGuardar();
  assert.match(avisos[0], /licencia por detrás.*error\.jpg/);
  assert.match(dorso.aviso.textContent, /JPG/);
  assert.equal(envios.length, 0);
  dorso.files = [{name: 'nueva.jpg', size: 20}];
  await ctx.ckPrepararAdjunto(dorso);
  assert.equal(dorso.aviso.textContent, '');
  await Promise.all([ctx.ckGuardar(), ctx.ckGuardar()]);
  assert.equal(lecturas, 3);
  assert.equal(envios.length, 1);
  assert.equal(envios[0].tipoChecklist, 'DOCUMENTACION');
  assert.equal(envios[0].observacionDocumentacion, 'Se conserva');
  assert.equal(envios[0].licenciaFotoReverso.nombre, 'nueva.jpg');
  assert.equal(envios[0].soatArchivo.mime, 'application/pdf');
  assert.equal(envios[0].revisionTecnicaArchivo.base64, 'JVBERi0xLjQK');
});

test('una confirmación anterior no cierra el nuevo formulario de Documentación', async () => {
  const {ctx, elegir, panel} = entorno();
  let confirmar, enviar, cierres = 0;
  const iniciado = new Promise(resolve => { enviar = resolve; });
  ctx.ckConstruirPayloadTipo = async tipoChecklist => ({tipoChecklist});
  ctx.ckToggleNuevoChecklist = () => { cierres++; };
  ctx.ckApi = async () => new Promise(resolve => { confirmar = resolve; enviar(); });
  await elegir('UNIDAD VEHICULAR');
  const guardando = ctx.ckGuardar();
  await iniciado;
  await elegir('DOCUMENTACION');
  confirmar({ok: true});
  await guardando;
  assert.equal(cierres, 0);
  assert.match(panel.innerHTML, /ckLicFrente/);
});

test('un error tardío de una foto reemplazada no afecta a la nueva', async () => {
  const {ctx} = entorno();
  const aviso = {};
  const input = {
    accept: 'image/*', files: [{name: 'anterior.jpg'}],
    parentElement: {querySelector: () => aviso}, setAttribute() {}, removeAttribute() {}
  };
  let fallar;
  ctx.ckFileData = file => file.name === 'anterior.jpg'
    ? new Promise((_, reject) => { fallar = reject; })
    : Promise.resolve({nombre: file.name});
  const anterior = ctx.ckPrepararAdjunto(input);
  input.files = [{name: 'nueva.jpg'}];
  const nueva = await ctx.ckPrepararAdjunto(input);
  fallar(Error('No disponible'));
  await assert.rejects(anterior);
  assert.equal(aviso.textContent, '');
  assert.equal(await ctx.ckPrepararAdjunto(input), nueva);
});
