// node --test 'tests/**/*.test.mjs'
// Paso Fuentes del asistente de modos (#417, PR 2): el árbol de 16-fuentes.js
// sobre el borrador, sin escribir nada hasta guardar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { leerAplicacion } from '../soporte/frontend.mjs';
import { crearDocumento } from '../soporte/dom-minimo.mjs';
import { normalizarRegla } from '../../shared/busqueda/reglas.js';
import { compilarTemas } from '../../shared/busqueda/temas.js';
import { normalize, tokenizeQuery } from '../../shared/parser.js';
import { I18N, traducir } from '../../front/idiomas/index.js';

const codigo = leerAplicacion();
function cargar(ctx, ...nombres){
  for (const nombre of nombres){
    const inicio = codigo.indexOf(`function ${nombre}(`);
    assert.ok(inicio >= 0, nombre);
    runInNewContext(codigo.slice(inicio, codigo.indexOf('\n}', inicio) + 2), ctx);
  }
  return ctx;
}
function cargarConstante(ctx, nombre){
  const inicio = codigo.indexOf(`const ${nombre} =`);
  assert.ok(inicio >= 0, nombre);
  runInNewContext(codigo.slice(inicio).match(/^const \w+ = [\s\S]*?;[^\n]*\n/)[0], ctx);
}

const CATALOGO = [
  { dominio: 'faro.es', medio: 'Faro de Vigo', grupo: 'Regional · Galicia', lang: 'es' },
  { dominio: 'laregion.es', medio: 'La Región', grupo: 'Regional · Galicia', lang: 'es' },
  { dominio: 'elpais.com', medio: 'El País', grupo: 'Nacional', lang: 'es' },
  { dominio: 'eldiario.es', medio: 'elDiario.es', grupo: 'Nacional', lang: 'es' },
  { dominio: 'marca.com', medio: 'Marca', grupo: 'Deportes', lang: 'es' },
];

// El formulario del asistente sobre el DOM mínimo. Asignar innerHTML hace lo
// que el navegador: quita lo anterior (el árbol queda fuera y pierde el foco)
// y crea un nodo nuevo por cada id del HTML, con el valor del buscador.
function escenario(borrador = {}){
  const document = crearDocumento();
  const proto = Object.getPrototypeOf(document.createElement('div'));
  proto.closest = function(sel){
    for (let n = this; n; n = n.parentNode) if (n.tagName === sel.toUpperCase()) return n;
    return null;
  };
  // Como en el navegador, todo elemento tiene dataset (lo lee el clic del formulario).
  Object.defineProperty(proto, 'dataset', { get(){ return this._dataset ||= {}; }, set(v){ this._dataset = v; } });
  const nodos = new Map();
  const nodo = (id, tag = 'div') => {
    const n = document.createElement(tag);
    Object.assign(n, { id, dataset: {} });
    nodos.set('#' + id, n);
    return n;
  };
  const form = nodo('asistente-modo', 'form');
  nodo('btn-asistente-modo', 'button');
  nodo('btn-as-modo', 'button');
  nodos.set('#panel-ajustes .aj-cuerpo', document.createElement('div'));
  const s = { document, nodos, pintados: 0 };
  Object.defineProperty(form, 'innerHTML', {
    get: () => '',
    set(html){
      s.pintados++;
      if (form.contains(document.activeElement)) document.activeElement = null;
      form.replaceChildren();
      for (const [, id] of html.matchAll(/id="([^"]+)"/g)){
        const n = nodo(id, id === 'as-buscar' ? 'input' : 'div');
        if (id === 'as-buscar') n.value = html.match(/id="as-buscar" type="search" value="([^"]*)"/)[1];
        form.append(n);
      }
    },
  });
  s.ctx = {
    document, $: sel => nodos.get(sel), MEDIOS_UNICOS: CATALOGO.map(m => ({ ...m })), ACCES: { lang: 'es' },
    t: (k, v) => traducir(s.ctx.ACCES.lang, k, v), tn: (k, n) => traducir(s.ctx.ACCES.lang, n === 1 ? k + '1' : k, { n }),
    normalize, normalizarRegla, compilarTemas, tokenizeQuery,
    ico: () => '<svg></svg>', PRESETS: { lista: [] }, pintarPruebaAsistente(){}, abrirAsistenteModo(){},
    ASISTENTE_MODO: { paso: 1, tipo: 'medios', fuentes: 'elegidas', grupos: [], overrides: {},
      textoTemas: '', nombre: '', ...borrador },
    ASISTENTE_ARBOL: null, _asArbolCont: null,
  };
  s.ctx._asFiltrar = () => s.ctx.filtrarFuentesAsistente();
  cargarConstante(s.ctx, 'ORDEN_SUPER');
  cargarConstante(s.ctx, 'FUENTES_FUERA');
  cargarConstante(s.ctx, 'FUENTES_GENERALES');
  cargar(s.ctx, 'superGrupo', 'ordenSuper', 'bucketPorSuper', 'ordenarGruposPorIdioma', 'getOverride',
    'overrideIncluye', 'medioPorDefecto', 'medioActivoEnModo', 'transicionMedio', 'mediosDelPanel',
    'ordenFuentes', 'resumenFuentes', 'etiquetaGrupoFuentes', 'fuGrupoDe', 'fuCoincide', 'crearArbolFuentes',
    'fuConstruir', 'fuCrear', 'fuSeccion', 'fuGrupo', 'fuGrupoPara', 'fuAnadirMedio', 'fuMover', 'fuPintarCuerpo',
    'fuCrearFila', 'fuAbierto', 'fuVista', 'fuFila', 'fuBuscar', 'fuFiltrar', 'fuAlternar', 'fuActualizar',
    'fuMostrar', 'fuAplicar', 'fuNodo', 'fuCerrarMenu', 'fuCablear',
    'escapeHtml', 'parseLista', 'normalizarDominioInput', 'pasosAsistente', 'modoAsistente', 'errorAsistente',
    'avanzarAsistente', 'pintarAsistenteModo', 'modeloFuentesAsistente', 'montarFuentesAsistente',
    'cambioFuentesAsistente', 'refrescarFuentesAsistente', 'filtrarFuentesAsistente',
    'dominioParaAnadirAsistente', 'anadirDominioAsistente', 'pintarResumenFuentesAsistente', 'wireAsistenteModo');
  s.ctx.wireAsistenteModo();
  s.ctx.pintarAsistenteModo();
  s.b = () => s.ctx.ASISTENTE_MODO;
  s.el = sel => nodos.get(sel);
  s.cont = () => s.ctx._asArbolCont;
  s.grupo = nombre => s.cont().todos('fu-grupo').find(g => g.todos('fu-cab-nombre')[0].textContent === nombre);
  s.abrir = nombre => document.disparar(s.grupo(nombre).todos('fu-cab')[0], 'click');
  s.fila = dominio => s.cont()._fuentes.medios.get(dominio).fila;
  s.todo = nombre => s.grupo(nombre).todos('fu-todo')[0];
  s.secciones = () => s.cont().todos('fu-seccion').filter(x => x.visible)
    .map(x => x.todos('fu-seccion-tit')[0].textContent);
  s.resumen = () => [s.el('#as-resumen-sel').textContent, s.el('#as-resumen-n').textContent];
  s.buscar = texto => { s.el('#as-buscar').value = texto; s.document.disparar(s.el('#as-buscar'), 'input'); };
  return s;
}

test('las casillas, «Todo el grupo» y el menú ⋯ escriben solo en el borrador', () => {
  const s = escenario();
  assert.equal(s.pintados, 1);
  assert.ok(s.el('#asistente-modo').contains(s.cont()), 'el árbol está en el paso');
  assert.deepEqual(s.resumen(), ['Ningún medio elegido', '']);
  s.abrir('Galicia');
  s.document.pulsarCasilla(s.todo('Galicia').children[0]);
  s.abrir('Nacional');
  s.document.pulsarCasilla(s.fila('elpais.com').casilla);
  s.document.disparar(s.fila('faro.es').bloquear, 'click');
  s.document.disparar(s.fila('eldiario.es').destacar, 'click');
  assert.deepEqual(s.b().grupos, ['Regional · Galicia']);
  assert.deepEqual({ ...s.b().overrides }, { 'elpais.com': 'include', 'faro.es': 'ignore', 'eldiario.es': 'first' });
  // Mismo modo que se guardará; nada fuera del borrador.
  const modo = s.ctx.modoAsistente();
  assert.deepEqual([...modo.grupos], ['Regional · Galicia']);
  assert.deepEqual({ ...modo.regla }, { v: 1, fuentes: 'elegidas' });
  assert.deepEqual(s.ctx.PRESETS.lista, []);
  assert.equal(s.fila('eldiario.es').etiqueta.textContent, '★');
  // El árbol ve el grupo nuevo del borrador: cabecera y casillas al día.
  assert.equal(s.grupo('Galicia').todos('fu-cab-n')[0].textContent, '1/2 · todo el grupo');
  assert.equal(s.fila('laregion.es').casilla.checked, true);
  assert.deepEqual(s.resumen(), ['Regional · Galicia (sin 1) · El País · elDiario.es', '3 medios · 1 bloqueado · 1 destacado']);
  assert.equal(s.ctx.errorAsistente('fuentes'), '');
  assert.equal(s.pintados, 1, 'ningún cambio rehace el formulario');
});

test('elegir todas o elegidas actualiza el árbol en su sitio y conserva los grupos del borrador', () => {
  const s = escenario({ grupos: ['Nacional'] });
  s.abrir('Nacional');
  const filas = s.grupo('Nacional').todos('fu-fila'), casilla = s.fila('elpais.com').casilla;
  casilla.focus();
  const radio = s.document.createElement('input');
  Object.assign(radio, { name: 'as-fuentes', value: 'todas', dataset: {} });
  s.el('#asistente-modo').append(radio);
  s.document.disparar(radio, 'change');
  assert.equal(s.b().fuentes, 'todas');
  assert.deepEqual(s.grupo('Nacional').todos('fu-fila'), filas);
  assert.equal(s.document.activeElement, casilla);
  assert.equal(s.todo('Nacional').hidden, true);
  assert.equal(s.grupo('Deportes').todos('fu-cab-n')[0].textContent, '1/1');
  assert.equal(s.el('#as-leyenda').textContent, traducir('es', 'fuLeyendaTodas'));
  assert.deepEqual(s.resumen(), ['Todos los medios', '']);
  // Con todas, modoAsistente guarda grupos: [] pero el borrador los conserva.
  assert.deepEqual([...s.ctx.modoAsistente().grupos], []);
  radio.value = 'elegidas';
  s.document.disparar(radio, 'change');
  assert.deepEqual(s.b().grupos, ['Nacional']);
  assert.equal(s.todo('Nacional').hidden, false);
  assert.equal(s.el('#as-leyenda').textContent, traducir('es', 'fuLeyendaElegidas'));
  assert.equal(s.pintados, 1);
});

test('los datos nuevos (ajRefrescar y capas) se pintan en su sitio sin perder foco, búsqueda ni grupos', () => {
  const s = escenario({ overrides: { 'faro.es': 'include' } });
  s.abrir('Nacional');
  s.buscar('diario');
  s.abrir('Nacional');   // cerrado a mano durante la búsqueda
  const casilla = s.fila('eldiario.es').casilla;
  casilla.focus();
  s.ctx.MEDIOS_UNICOS.push({ dominio: 'eldiariodeocio.es', medio: 'Diario de Ocio', grupo: 'Regional · Galicia', lang: 'es' });
  s.ctx.pintarAsistenteModo();   // lo que hace ajRefrescar
  assert.equal(s.pintados, 1);
  assert.equal(s.document.activeElement, casilla);
  assert.equal(s.el('#as-buscar').value, 'diario');
  assert.equal(s.grupo('Nacional').todos('fu-cuerpo')[0].hidden, true);
  // Capas: el despachador de Ajustes avisa al paso.
  cargar(s.ctx, 'ajMediosNuevos');
  Object.assign(s.ctx, { ajRuta: () => 'asistente', modoEnPanel: () => null });
  s.ctx.MEDIOS_UNICOS.push({ dominio: 'diariodevigo.es', medio: 'Diario de Vigo', grupo: 'Regional · Galicia', lang: 'es' });
  s.ctx.ajMediosNuevos();
  const galicia = s.cont()._fuentes.grupos.get('Regional · Galicia').medios;
  assert.deepEqual([...galicia.slice(-2)], ['eldiariodeocio.es', 'diariodevigo.es'], 'los nuevos, al final de su grupo');
  assert.equal(s.document.activeElement, casilla);
  assert.equal(s.pintados, 1);
});

test('un cambio de idioma rehace los textos del paso y conserva el árbol, la búsqueda y el foco', () => {
  const s = escenario();
  s.buscar('faro');
  const cont = s.cont(), casilla = s.fila('faro.es').casilla;
  casilla.focus();
  s.ctx.ACCES.lang = 'gl';
  s.ctx.pintarAsistenteModo();
  assert.equal(s.pintados, 2);
  assert.equal(s.cont(), cont);
  assert.ok(s.el('#as-fuentes-sitio').contains(cont), 'el mismo árbol, en el formulario nuevo');
  assert.equal(s.el('#as-buscar').value, 'faro');
  assert.equal(s.fila('faro.es').casilla, casilla);
  assert.equal(casilla.visible, true);
  assert.equal(s.document.activeElement, casilla);
  assert.equal(s.el('#as-leyenda').textContent, traducir('gl', 'fuLeyendaElegidas'));
  assert.equal(s.el('#as-resumen-sel').textContent, traducir('gl', 'fuNinguno'));
});

test('al volver al paso Fuentes el árbol empieza de nuevo, con lo elegido en «En este modo»', () => {
  const s = escenario();
  assert.deepEqual(s.secciones(), ['Generales', 'Regional']);
  s.abrir('Nacional');
  s.document.pulsarCasilla(s.fila('elpais.com').casilla);
  s.buscar('país');
  s.ctx.avanzarAsistente(1);
  assert.equal(s.b().paso, 2);
  assert.equal(s.ctx.ASISTENTE_ARBOL, null);
  s.ctx.avanzarAsistente(-1);
  assert.equal(s.b().paso, 1);
  assert.deepEqual(s.secciones(), ['En este modo', 'Generales', 'Regional']);
  assert.equal(s.el('#as-buscar').value, '');
  assert.ok(s.cont().todos('fu-cuerpo').every(c => c.hidden), 'grupos cerrados');
  assert.deepEqual({ ...s.b().overrides }, { 'elpais.com': 'include' });
  assert.equal(s.pintados, 3);
});

test('Siguiente sin fuentes avisa y no avanza; el resumen no avisa antes', () => {
  const s = escenario({ overrides: { 'marca.com': 'ignore' } });
  assert.deepEqual(s.resumen(), ['Ningún medio elegido', '1 bloqueado']);
  s.ctx.avanzarAsistente(1);
  assert.equal(s.b().paso, 1);
  assert.equal(s.el('#as-error').textContent, traducir('es', 'asSinFuentes'));
  // Marcar algo borra el error.
  s.abrir('Nacional');
  s.document.pulsarCasilla(s.fila('elpais.com').casilla);
  assert.equal(s.el('#as-error').textContent, '');
});

test('un dominio fuera del catálogo se puede añadir o bloquear desde el buscador', () => {
  const s = escenario({ overrides: { 'ya.es': 'include' } });
  s.buscar('https://www.nuevo.gal/portada');
  assert.equal(s.el('#as-anadir').hidden, false);
  assert.equal(s.el('#as-vacio').hidden, false);
  assert.match(s.el('#as-anadir-lbl').innerHTML, /<code>nuevo\.gal<\/code>/);
  // Intro en el buscador no envía el paso.
  assert.equal(s.document.disparar(s.el('#as-buscar'), 'keydown', { key: 'Enter' }).defaultPrevented, true);
  s.ctx.anadirDominioAsistente('include');
  // Ni en una casilla del árbol; en el menú ⋯ Enter sigue abriéndolo.
  assert.equal(s.document.disparar(s.fila('nuevo.gal').casilla, 'keydown', { key: 'Enter' }).defaultPrevented, true);
  assert.equal(s.document.disparar(s.fila('nuevo.gal').summary, 'keydown', { key: 'Enter' }).defaultPrevented, false);
  assert.equal(s.b().overrides['nuevo.gal'], 'include');
  assert.equal(s.el('#as-buscar').value, '');
  assert.equal(s.el('#as-anadir').hidden, true);
  assert.equal(s.document.activeElement, s.fila('nuevo.gal').casilla);
  assert.equal(s.fila('nuevo.gal').casilla.checked, true);
  assert.equal(s.cont()._fuentes.medios.get('nuevo.gal').g.id, '\u0000fuera', 'en «Fuera del catálogo»');
  // Ni uno del catálogo ni uno que ya tiene excepción.
  for (const texto of ['marca.com', 'ya.es', 'nuevo.gal']){
    s.buscar(texto);
    assert.equal(s.el('#as-anadir').hidden, true, texto);
  }
  // Si el texto cambia antes de filtrar, no se añade otro que el anunciado.
  s.buscar('anunciado.org');
  s.el('#as-buscar').value = 'otro.org';
  s.ctx.anadirDominioAsistente('include');
  assert.equal(Object.hasOwn(s.b().overrides, 'otro.org'), false);
  assert.match(s.el('#as-anadir-lbl').innerHTML, /otro\.org/, 'la barra se pone al día');
  s.el('#as-buscar').value = 'faro';   // con coincidencias no se añade nada
  s.ctx.anadirDominioAsistente('include');
  assert.equal(s.el('#as-anadir').hidden, true);
  s.buscar('bloqueado.net');
  s.ctx.anadirDominioAsistente('ignore');
  assert.equal(s.b().overrides['bloqueado.net'], 'ignore');
  assert.equal(s.fila('bloqueado.net').etiqueta.textContent, 'Bloqueado');
  assert.equal(s.pintados, 1);
});

test('los textos del asistente existen en los cinco idiomas', () => {
  const inicio = codigo.indexOf('let ASISTENTE_MODO'), fin = codigo.indexOf('function wireAsistenteModo(');
  const claves = new Set([...codigo.slice(inicio, fin).matchAll(/\bt\('(\w+)'/g)].map(m => m[1]));
  assert.ok(claves.has('fuBuscar') && claves.has('asDominioHint'));
  for (const lang of ['es', 'gl', 'ca', 'en', 'eu']){
    const faltan = [...claves].filter(k => !Object.hasOwn(I18N[lang], k));
    assert.deepEqual(faltan, [], lang);
  }
});
