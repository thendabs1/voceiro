import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { leerAplicacion } from '../soporte/frontend.mjs';
import { normalizarRegla } from '../../shared/busqueda/reglas.js';
import { huella, huellaModo } from '../../shared/sync/fusion.js';
import { traducir } from '../../front/idiomas/index.js';

const codigo = leerAplicacion();
function cargar(ctx, ...nombres){
  for (const nombre of nombres){
    const inicio = codigo.indexOf(`function ${nombre}(`);
    assert.ok(inicio >= 0, nombre);
    runInNewContext(codigo.slice(inicio, codigo.indexOf('\n}', inicio) + 2), ctx);
  }
}

test('el catálogo y los dominios propios se pueden gestionar juntos sin duplicados', () => {
  const ctx = {
    MEDIOS_UNICOS: [{ dominio: 'diario.es', medio: 'Diario', grupo: 'Nacional' }],
    t: k => k,
  };
  cargar(ctx, 'mediosDelPanel');
  const medios = ctx.mediosDelPanel({ overrides: { 'diario.es': 'first', 'propio.es': 'ignore' } });
  assert.deepEqual(Array.from(medios, m => m.dominio), ['diario.es', 'propio.es']);
  assert.equal(medios[0].medio, 'Diario');
  assert.equal(medios[1].medio, 'propio.es');
  assert.equal(medios[1].fuera, true);
  assert.equal(medios[0].fuera, undefined);
  assert.equal(ctx.mediosDelPanel(null).length, 1);
});

test('un dominio del catálogo no se ofrece como medio nuevo aunque la búsqueda no lo muestre', () => {
  const elementos = {
    '#filtro-medio': { value: 'diario.es' },
    '#filtro-medio-add': { hidden: false }, '#filtro-medio-add-label': {},
  };
  const ctx = {
    $: s => elementos[s], MEDIOS_UNICOS: [{ dominio: 'diario.es' }],
    modoEnPanel: () => ({ overrides: {} }),
  };
  cargar(ctx, 'normalizarDominioInput', 'actualizarAddBar');
  ctx.actualizarAddBar(0);
  assert.equal(elementos['#filtro-medio-add'].hidden, true);
});

test('cambiar de editor guarda los temas pendientes en su modo antes de abrir otro', () => {
  const primero = { id: 'a', palabras: [] }, segundo = { id: 'b', palabras: ['deportes'] };
  const elementos = Object.fromEntries(['#ov-pegar', '#aj-bloque-temas'].map(k => [k, { value: 'anterior' }]));
  elementos['#aj-temas'] = { dataset: { modoId: 'a' }, value: 'cultura\nciencia' };
  let guardados = 0, pintados = 0;
  const ctx = {
    $: s => elementos[s], PRESETS: { lista: [primero, segundo] }, MODO_EDITADO: 'a',
    _ajTemasTimer: 123, clearTimeout() {},
    guardarPresets: () => guardados++, ajModoCambiado() {},
    ajRuta: () => 'modo', ajPintar: () => pintados++,
  };
  cargar(ctx, 'parseLista', 'ajGuardarTemas', 'ajEditarModo');
  ctx.ajEditarModo('b');
  assert.deepEqual(Array.from(primero.palabras), ['cultura', 'ciencia']);
  assert.deepEqual(segundo.palabras, ['deportes']);
  assert.equal(ctx.MODO_EDITADO, 'b');
  assert.equal(guardados, 1);
  assert.equal(pintados, 1);
  assert.equal(elementos['#ov-pegar'].value, '');
  assert.equal(elementos['#aj-bloque-temas'].open, true);
});

test('con todas las fuentes cuentan como activos los medios no bloqueados', () => {
  const ctx = { normalizarRegla };
  cargar(ctx, 'getOverride', 'overrideIncluye', 'medioPorDefecto', 'medioActivoEnModo');
  const modo = { regla: { v: 1, fuentes: 'todas' }, grupos: [], overrides: { 'b.es': 'ignore' } };
  assert.equal(ctx.medioActivoEnModo({ dominio: 'a.es', grupo: 'Nacional' }, modo), true);
  assert.equal(ctx.medioActivoEnModo({ dominio: 'b.es', grupo: 'Nacional' }, modo), false);
  // Sin regla o con fuentes elegidas, un medio sin grupo ni inclusión no cuenta.
  for (const regla of [undefined, { v: 1, fuentes: 'elegidas' }])
    assert.equal(ctx.medioActivoEnModo({ dominio: 'a.es', grupo: 'Nacional' }, { ...modo, regla }), false);
});

test('el resumen de un modo cuenta como medios solo los que suman fuentes', () => {
  const ctx = {
    normalizarRegla, presetTieneReglas: () => true, compilarTemas: p => p,
    t: (k, v) => traducir('es', k, v),
  };
  cargar(ctx, 'overrideIncluye', 'resumenModo');
  runInNewContext(codigo.match(/^const tn = .*$/m)[0], ctx);
  const overrides = { 'a.es': 'include', 'b.es': 'first', 'c.es': 'ignore' };
  assert.equal(ctx.resumenModo({ palabras: ['x'], grupos: ['G'], overrides }),
    '1 tema · 1 grupo · 2 medios · 1 bloqueado');
  assert.equal(ctx.resumenModo({ palabras: ['x', 'y'], grupos: ['G', 'H'], overrides: { 'a.es': 'include' } }),
    '2 temas · 2 grupos · 1 medio');
  assert.equal(ctx.resumenModo({ palabras: [], grupos: ['G'], overrides: {}, regla: { v: 1, fuentes: 'todas' } }),
    '0 temas · todas las fuentes');
});

// Ajustes con el modo «a» abierto y su caja de Temas vinculada. Usa la
// navegación y la fusión de modos de la sincronización reales.
function escenarioTemas(){
  const ta = { dataset: { modoId: 'a' }, value: 'viejo' };
  const panel = { dataset: {}, querySelectorAll: () => [], querySelector: () => null, setAttribute() {} };
  const titulo = { focus() {} };
  const s = { guardados: 0, ta };
  s.ctx = {
    $: sel => ({ '#aj-temas': ta, '#panel-ajustes': panel, '#aj-titulo-pagina': titulo, '#aj-titulo': titulo })[sel],
    PRESETS: { lista: [{ id: 'a', nombre: 'A', grupos: [], palabras: ['viejo'], overrides: {}, actualizado: 1 }],
      activo: 'a', borrados: {} },
    AJ_PILA: ['modos', 'modo'], AJ_SECCIONES: ['modos'], MODO_EDITADO: 'a', ASISTENTE_MODO: null,
    _ajTemasTimer: 0, clearTimeout() {}, localStorage: { setItem() {} }, document: { activeElement: null },
    guardarPresets: () => s.guardados++, ajModoCambiado() {},
    ajEsMovil: () => false, ajSeccionGuardada: () => 'modos', ajVaciarLector() {}, ajRefrescar() {},
    normalizarRegla, huella, huellaModo, huellasDeModos: () => new Map(),
    recompilarPreset() {}, actualizarBotonPreset() {},
  };
  cargar(s.ctx, 'ajRuta', 'ajAbierto', 'modoEnPanel', 'parseLista', 'ajGuardarTemas', 'ajSoltarTemas', 'ajPintar',
    'normalizarPreset', 'volcarModos');
  // Otro dispositivo cambia los temas del modo: llega un objeto nuevo.
  s.sincronizar = () => s.ctx.volcarModos({ borrados: {}, lista: [
    { id: 'a', nombre: 'A', grupos: [], palabras: ['nuevo'], overrides: {}, actualizado: 2 }] }, false);
  return s;
}

test('la caja de Temas oculta no pisa los temas que llegan por sincronización', () => {
  const s = escenarioTemas();
  s.ctx.AJ_PILA.pop();          // Atrás: de la página del modo a Modos
  s.ctx.ajPintar();
  assert.equal(s.ta.dataset.modoId, undefined);
  s.sincronizar();
  s.ctx.ajGuardarTemas();       // lo que hacen volver al modo o cerrar Ajustes
  assert.deepEqual(Array.from(s.ctx.PRESETS.lista[0].palabras), ['nuevo']);
  assert.equal(s.guardados, 0);

  // Sin desvincular (el fallo de antes), el texto viejo pisaba lo recibido.
  const antes = escenarioTemas();
  antes.sincronizar();
  antes.ctx.ajGuardarTemas();
  assert.deepEqual(Array.from(antes.ctx.PRESETS.lista[0].palabras), ['viejo']);
});

test('al salir de la página del modo se guarda lo escrito antes de desvincular la caja', () => {
  const s = escenarioTemas();
  s.ta.value = 'viejo\nescrito';
  s.ctx.AJ_PILA.pop();
  s.ctx.ajPintar();
  assert.deepEqual(Array.from(s.ctx.PRESETS.lista[0].palabras), ['viejo', 'escrito']);
  assert.equal(s.guardados, 1);
  assert.equal(s.ta.dataset.modoId, undefined);
  // En la propia página del modo la caja sigue vinculada.
  const quieto = escenarioTemas();
  quieto.ctx.ajPintar();
  assert.equal(quieto.ta.dataset.modoId, 'a');
});
