import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { leerAplicacion } from '../soporte/frontend.mjs';
import { I18N } from '../../front/idiomas/index.js';
import { normalizarRegla } from '../../shared/busqueda/reglas.js';
import { huella, huellaModo } from '../../shared/sync/fusion.js';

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
  assert.equal(ctx.mediosDelPanel(null).length, 1);
});

test('las categorías y sus filas priorizan los medios activos del modo', () => {
  const medios = [
    { dominio: 'nacional-a.es', medio: 'A', grupo: 'Nacional' },
    { dominio: 'nacional-b.es', medio: 'B', grupo: 'Nacional' },
    { dominio: 'galicia-a.es', medio: 'A', grupo: 'Regional · Galicia' },
    { dominio: 'galicia-b.es', medio: 'B', grupo: 'Regional · Galicia' },
    { dominio: 'galicia-c.es', medio: 'C', grupo: 'Regional · Galicia' },
  ];
  const modo = {
    grupos: ['Regional · Galicia'],
    overrides: { 'galicia-b.es': 'ignore', 'nacional-b.es': 'first' },
  };
  const ctx = { normalizarRegla };
  cargar(ctx, 'getOverride', 'overrideIncluye', 'medioPorDefecto', 'medioActivoEnModo', 'ordenarCategoriasMedios');
  const { categorias, grupos, activos } = ctx.ordenarCategoriasMedios(medios, modo);
  assert.deepEqual(Array.from(grupos), ['Regional · Galicia', 'Nacional']);
  assert.equal(activos.get('Regional · Galicia'), 2);
  assert.equal(activos.get('Nacional'), 1);
  assert.deepEqual(Array.from(categorias.get('Regional · Galicia'), m => m.dominio),
    ['galicia-a.es', 'galicia-c.es', 'galicia-b.es']);
  assert.deepEqual(Array.from(categorias.get('Nacional'), m => m.dominio),
    ['nacional-b.es', 'nacional-a.es']);
});

test('buscar medios combina nombre, grupo y comportamiento del modo editado', () => {
  const filas = [
    { dataset: { dominio: 'uno.es', buscar: 'diario uno', grupo: 'Nacional' }, style: {} },
    { dataset: { dominio: 'dos.es', buscar: 'diario dos', grupo: 'Regional' }, style: {} },
    { dataset: { dominio: 'tres.es', buscar: 'revista tres', grupo: 'Nacional' }, style: {} },
  ];
  const categorias = [
    { dataset: { cat: 'Nacional' }, style: {}, open: false, querySelectorAll: () => [filas[0], filas[2]] },
    { dataset: { cat: 'Regional' }, style: {}, open: false, querySelectorAll: () => [filas[1]] },
  ];
  const elementos = {
    '#filtro-medio': { value: '' }, '#filtro-grupo-medio': { value: '' },
    '#filtro-estado-medio': { value: 'configurados' }, '#medios-vacio': {},
  };
  let visibles;
  const ctx = {
    $: s => elementos[s], normalize: s => s,
    document: { querySelectorAll: s => s.endsWith('.medio-fila') ? filas : s.endsWith('.medio-cat') ? categorias : [] },
    MEDIOS_CATS_ABIERTAS: new Set(),
    modoEnPanel: () => ({ overrides: { 'uno.es': 'first', 'dos.es': 'ignore' } }),
    actualizarResumen: n => { visibles = n; }, actualizarAddBar() {},
  };
  cargar(ctx, 'getOverride', 'filtrarMedios');
  ctx.filtrarMedios();
  assert.equal(visibles, 2);
  assert.equal(categorias[0].open, true);
  assert.equal(categorias[1].open, true);
  elementos['#filtro-grupo-medio'].value = 'Nacional';
  ctx.filtrarMedios();
  assert.equal(visibles, 1);
  assert.equal(filas[0].style.display, '');
  elementos['#filtro-estado-medio'].value = 'ignore';
  ctx.filtrarMedios();
  assert.equal(visibles, 0);
  assert.equal(elementos['#medios-vacio'].hidden, false);
  elementos['#filtro-grupo-medio'].value = '';
  elementos['#filtro-estado-medio'].value = '';
  elementos['#filtro-medio'].value = 'revista';
  ctx.filtrarMedios();
  assert.equal(visibles, 1);
  assert.equal(filas[2].style.display, '');
  assert.equal(categorias[0].open, true);
  assert.equal(categorias[1].style.display, 'none');
  elementos['#filtro-medio'].value = '';
  ctx.filtrarMedios();
  assert.equal(categorias[0].open, false);
  assert.equal(categorias[1].open, false);
});

test('un dominio del catálogo oculto por los filtros no se ofrece como medio nuevo', () => {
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
  const elementos = Object.fromEntries([
    '#filtro-medio', '#filtro-grupo-medio', '#filtro-estado-medio', '#ov-pegar',
    '#aj-bloque-temas', '#aj-bloque-medios', '#aj-bloque-grupos',
  ].map(k => [k, { value: 'anterior' }]));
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
  assert.equal(elementos['#filtro-estado-medio'].value, '');
  assert.equal(elementos['#aj-bloque-medios'].open, false);
});

test('las ayudas de Medios y Grupos explican la regla del modo editado', () => {
  const ctx = {};
  cargar(ctx, 'clavePistaRegla');
  const reglas = [null, { v: 1, fuentes: 'elegidas' }, { v: 1, fuentes: 'todas' }];
  for (const base of ['cfgMediosHint', 'cfgGruposHint']){
    const claves = reglas.map(r => ctx.clavePistaRegla(base, r));
    assert.deepEqual(claves, [base, base + 'Elegidas', base + 'Todas']);
    for (const [idioma, textos] of Object.entries(I18N)){
      for (const clave of claves) assert.ok(textos[clave], `${idioma}: ${clave}`);
    }
  }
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

test('con todas las fuentes los grupos se desactivan sin perder lo marcado', () => {
  const lista = { innerHTML: '', querySelectorAll: () => [] };
  const ctx = {
    $: () => lista, normalizarRegla, escapeHtml: s => s,
    MEDIOS_UNICOS: [{ grupo: 'Regional · Galicia' }, { grupo: 'Regional · Asturias' }],
    ordenarGruposPorIdioma: g => g, gruposAfinesAlIdioma: () => new Set(),
    bucketPorSuper: g => ({ buckets: new Map([['Regional', g]]), supers: ['Regional'] }),
  };
  cargar(ctx, 'renderListaGrupos');
  const modo = { grupos: ['Regional · Galicia'], regla: { v: 1, fuentes: 'todas' } };
  ctx.renderListaGrupos(modo);
  assert.equal(lista.innerHTML.match(/\bdisabled\b/g).length, 3);
  assert.match(lista.innerHTML, /data-grupo="Regional · Galicia" checked/);
  ctx.renderListaGrupos({ ...modo, regla: { v: 1, fuentes: 'elegidas' } });
  assert.doesNotMatch(lista.innerHTML, /\bdisabled\b/);
});

test('el resumen de un modo cuenta como medios solo los que suman fuentes', () => {
  const ctx = {
    normalizarRegla, presetTieneReglas: () => true, compilarTemas: p => p,
    t: (k, v = {}) => k + JSON.stringify(v),
  };
  cargar(ctx, 'overrideIncluye', 'resumenModo');
  const overrides = { 'a.es': 'include', 'b.es': 'first', 'c.es': 'ignore' };
  assert.equal(ctx.resumenModo({ palabras: ['x'], grupos: ['G'], overrides }),
    'ajResumenModo{"t":1,"g":1,"m":2}ajResumenBloqueados{"n":1}');
  assert.equal(ctx.resumenModo({ palabras: [], grupos: ['G'], overrides: {}, regla: { v: 1, fuentes: 'todas' } }),
    'ajResumenModoTodas{"t":0}');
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
    _ajTemasTimer: 0, clearTimeout() {}, localStorage: { setItem() {} },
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
