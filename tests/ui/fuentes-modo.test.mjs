// node --test 'tests/**/*.test.mjs'
// Página Fuentes de un modo (#417): transiciones de las casillas y del menú ⋯.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { leerAplicacion } from '../soporte/frontend.mjs';
import { normalizarRegla } from '../../shared/busqueda/reglas.js';
import { normalize } from '../../shared/parser.js';
import { I18N, traducir } from '../../front/idiomas/index.js';
import { readFileSync } from 'node:fs';
import { crearDocumento } from '../soporte/dom-minimo.mjs';

const codigo = leerAplicacion();
function cargar(ctx, ...nombres){
  for (const nombre of nombres){
    const inicio = codigo.indexOf(`function ${nombre}(`);
    assert.ok(inicio >= 0, nombre);
    runInNewContext(codigo.slice(inicio, codigo.indexOf('\n}', inicio) + 2), ctx);
  }
  return ctx;
}
const transiciones = () => cargar({ normalizarRegla },
  'getOverride', 'overrideIncluye', 'medioActivoEnModo', 'medioPorDefecto', 'transicionMedio');

const SUMAR = undefined, ELEGIDAS = { v: 1, fuentes: 'elegidas' }, TODAS = { v: 1, fuentes: 'todas' };
const MEDIO = { dominio: 'a.es', grupo: 'Regional · Galicia' };

// Aplica una acción como lo hará la página y devuelve la excepción y la casilla.
function aplicar(ctx, modo, accion){
  const valor = ctx.transicionMedio(ctx.getOverride(MEDIO.dominio, modo), accion, ctx.medioPorDefecto(MEDIO, modo));
  const overrides = { ...modo.overrides };
  if (valor) overrides[MEDIO.dominio] = valor; else delete overrides[MEDIO.dominio];
  const nuevo = { ...modo, overrides };
  return { valor, marcado: ctx.medioActivoEnModo(MEDIO, nuevo), modo: nuevo };
}

test('sin regla y con elegidas: marcar incluye y desmarcar quita la excepción', () => {
  const ctx = transiciones();
  for (const regla of [SUMAR, ELEGIDAS]){
    const modo = { regla, grupos: [], overrides: {} };
    const marcado = aplicar(ctx, modo, 'marcar');
    assert.deepEqual([marcado.valor, marcado.marcado], ['include', true]);
    const desmarcado = aplicar(ctx, marcado.modo, 'desmarcar');
    assert.deepEqual([desmarcado.valor, desmarcado.marcado], ['', false]);
    // También desde destacado y desde bloqueado.
    assert.equal(aplicar(ctx, { ...modo, overrides: { 'a.es': 'first' } }, 'desmarcar').valor, '');
    const desbloqueado = aplicar(ctx, { ...modo, overrides: { 'a.es': 'ignore' } }, 'marcar');
    assert.deepEqual([desbloqueado.valor, desbloqueado.marcado], ['include', true]);
  }
});

test('con el grupo entero: desmarcar bloquea y volver a marcar quita la excepción', () => {
  const ctx = transiciones();
  for (const regla of [SUMAR, ELEGIDAS]){
    const modo = { regla, grupos: [MEDIO.grupo], overrides: {} };
    assert.equal(ctx.medioActivoEnModo(MEDIO, modo), true);
    const desmarcado = aplicar(ctx, modo, 'desmarcar');
    assert.deepEqual([desmarcado.valor, desmarcado.marcado], ['ignore', false]);
    const marcado = aplicar(ctx, desmarcado.modo, 'marcar');
    assert.deepEqual([marcado.valor, marcado.marcado], ['', true]);
    // Un `include` redundante (puesto desde una tarjeta) se conserva al marcar.
    assert.equal(aplicar(ctx, { ...modo, overrides: { 'a.es': 'include' } }, 'marcar').valor, 'include');
  }
});

test('con todas las fuentes: todo está marcado y desmarcar equivale a bloquear', () => {
  const ctx = transiciones();
  const modo = { regla: TODAS, grupos: [], overrides: {} };
  assert.equal(ctx.medioActivoEnModo(MEDIO, modo), true);
  const desmarcado = aplicar(ctx, modo, 'desmarcar');
  assert.deepEqual([desmarcado.valor, desmarcado.marcado], ['ignore', false]);
  const marcado = aplicar(ctx, desmarcado.modo, 'marcar');
  assert.deepEqual([marcado.valor, marcado.marcado], ['', true]);
  // Los grupos guardados no cambian nada con todas, pero tampoco estorban.
  assert.equal(aplicar(ctx, { ...modo, grupos: [MEDIO.grupo] }, 'desmarcar').valor, 'ignore');
});

test('destacar, quitar el destacado, bloquear y desbloquear según entre por defecto', () => {
  const ctx = transiciones();
  const casos = [
    // [regla, grupos, quitar destacado deja]
    [SUMAR, [], 'include'], [ELEGIDAS, [], 'include'],
    [SUMAR, [MEDIO.grupo], ''], [ELEGIDAS, [MEDIO.grupo], ''], [TODAS, [], ''],
  ];
  for (const [regla, grupos, sinDestacar] of casos){
    const modo = { regla, grupos, overrides: {} };
    const destacado = aplicar(ctx, modo, 'destacar');
    assert.deepEqual([destacado.valor, destacado.marcado], ['first', true]);
    const quitado = aplicar(ctx, destacado.modo, 'quitarDestacado');
    assert.deepEqual([quitado.valor, quitado.marcado], [sinDestacar, true]);
    const bloqueado = aplicar(ctx, destacado.modo, 'bloquear');
    assert.deepEqual([bloqueado.valor, bloqueado.marcado], ['ignore', false]);
    const desbloqueado = aplicar(ctx, bloqueado.modo, 'desbloquear');
    assert.equal(desbloqueado.valor, '');
    assert.equal(desbloqueado.marcado, regla === TODAS || grupos.length > 0);
  }
});

test('repetir una acción no cambia la excepción', () => {
  const ctx = transiciones();
  for (const estado of ['', 'include', 'first', 'ignore']){
    for (const porDefecto of [false, true]){
      for (const accion of ['marcar', 'desmarcar', 'destacar', 'quitarDestacado', 'bloquear', 'desbloquear']){
        const una = ctx.transicionMedio(estado, accion, porDefecto);
        assert.equal(ctx.transicionMedio(una, accion, porDefecto), una, `${estado} ${accion} ${porDefecto}`);
      }
    }
  }
  // Un medio fuera del catálogo nunca entra por su grupo.
  assert.equal(ctx.medioPorDefecto({ fuera: true, grupo: 'X' }, { grupos: ['X'] }), false);
});

// Ajustes en escritorio (o móvil) con la pila dada, un historial que dispara
// popstate como el navegador y el modo «a» editado. Navegación real.
function escenarioNav(pila, { movil = false, modos = [{ id: 'a', nombre: 'Local' }] } = {}){
  const el = sel => (els[sel] ||= { dataset: {}, textContent: '', focus() {}, setAttribute() {}, closest: () => null });
  const els = {};
  const botones = ['modos', 'lectura'].map(ir => ({ dataset: { ir }, actual: false,
    setAttribute() { this.actual = true; }, removeAttribute() { this.actual = false; } }));
  const paginas = ['modos', 'modo', 'fuentes', 'lectura'].map(pagina => ({ dataset: { pagina }, hidden: true }));
  const panel = Object.assign(el('#panel-ajustes'), {
    querySelectorAll: s => s.includes('.aj-secciones') ? botones : s === '.aj-pagina' ? paginas : [],
    querySelector: () => ({ scrollTop: 50 }),
  });
  const historial = { estados: [null, ...pila.map((_, i) => ({ aj: i + 1 }))], i: pila.length };
  const ctx = {
    $: el, document: { activeElement: null },
    window: { matchMedia: () => ({ matches: movil }) },
    history: {
      pushState(estado){ historial.estados.length = ++historial.i; historial.estados.push(estado); },
      go(n){ historial.i += n; ctx.ajPopstate({ state: historial.estados[historial.i] }); },
      back(){ this.go(-1); },
    },
    localStorage: { getItem: () => null, setItem() {} },
    AJ_SECCIONES: ['modos', 'lectura'], AJ_TITULOS: { modos: 'ajModos', fuentes: 'ajFuentes', lectura: 'ajLectura' },
    AJ_PILA: [...pila], MODO_EDITADO: 'a', PRESETS: { lista: modos, activo: 'a' }, ASISTENTE_MODO: null,
    _ajPendiente: null, _ajOrigen: null, _ajSinReglas: new Set(), _ajTemasTimer: 0, clearTimeout() {},
    t: k => k, pintados: [], ajVaciarLector() {}, cerrarPanel() {}, ajActivarAlCerrar() {},
    renderListaModos(){ ctx.pintados.push('modos'); }, pintarModo(){ ctx.pintados.push('modo'); },
    pintarFuentes(){ ctx.pintados.push('fuentes'); },
  };
  cargar(ctx, 'ajEsMovil', 'ajAbierto', 'ajRuta', 'modoEnPanel', 'ajSeccionGuardada', 'ajEmpujar', 'ajIrSeccion',
    'ajAtras', 'ajPopstate', 'ajPintar', 'ajRefrescar', 'cerrarAjustes', 'ajCerrarVista',
    'ajGuardarTemas', 'ajSoltarTemas');
  ctx.paginaVisible = () => paginas.find(p => !p.hidden)?.dataset.pagina;
  ctx.seccionMarcada = () => botones.find(b => b.actual)?.dataset.ir;
  ctx.historial = historial;
  ctx.el = el;
  return ctx;
}

test('Fuentes cuelga del modo: título, Atrás con su nombre y Modos marcado', () => {
  const ctx = escenarioNav(['modos', 'modo']);
  ctx.ajEmpujar('fuentes');
  assert.deepEqual(Array.from(ctx.AJ_PILA), ['modos', 'modo', 'fuentes']);
  assert.equal(ctx.paginaVisible(), 'fuentes');
  assert.equal(ctx.el('#panel-ajustes').dataset.ruta, 'fuentes');
  assert.equal(ctx.seccionMarcada(), 'modos');
  assert.equal(ctx.el('#aj-titulo-pagina').textContent, 'ajFuentes');
  assert.equal(ctx.el('#aj-atras-lbl').textContent, 'Local');
  // Atrás vuelve un paso del historial hasta la página del modo.
  ctx.ajAtras();
  assert.deepEqual(Array.from(ctx.AJ_PILA), ['modos', 'modo']);
  assert.equal(ctx.historial.i, 2);
  assert.equal(ctx.paginaVisible(), 'modo');
  // Sin paso previo (p. ej. tras recargar), Atrás sustituye por el modo.
  const suelto = escenarioNav(['fuentes']);
  suelto.ajAtras();
  assert.deepEqual(Array.from(suelto.AJ_PILA), ['modo']);
  assert.equal(suelto.paginaVisible(), 'modo');
});

test('cambiar de sección desde Fuentes vuelve al primer paso del historial (profundidad 3 y 4)', () => {
  for (const pila of [['modos', 'modo', 'fuentes'], ['', 'modos', 'modo', 'fuentes']]){
    const ctx = escenarioNav(pila);
    ctx.ajIrSeccion('lectura');
    assert.deepEqual(Array.from(ctx.AJ_PILA), ['lectura'], pila.join('›'));
    assert.equal(ctx.historial.i, 1);
    assert.equal(ctx.paginaVisible(), 'lectura');
    assert.equal(ctx._ajPendiente, null);
  }
});

test('si el modo desaparece estando en Fuentes, se va a Modos', () => {
  const ctx = escenarioNav(['modos', 'modo', 'fuentes']);
  ctx.PRESETS.lista = [];          // borrado en otro dispositivo
  ctx.ajRefrescar();
  assert.equal(ctx.ajRuta(), 'modos');
  assert.equal(ctx.paginaVisible(), 'modos');
});

test('cerrar desde Fuentes conserva el modo editado hasta activarlo al cerrar', () => {
  const ctx = escenarioNav(['modos', 'modo', 'fuentes']);
  let editado;
  ctx.ajActivarAlCerrar = () => { editado = ctx.modoEnPanel()?.id; };
  ctx.el('#btn-config').closest = () => null;
  ctx.cerrarAjustes();
  assert.equal(editado, 'a');
  assert.equal(ctx.ajAbierto(), false);
  assert.equal(ctx.historial.i, 0);
});

// ── Árbol de fuentes (16-fuentes.js) sobre un DOM mínimo ──
const CATALOGO = [
  { dominio: 'faro.es', medio: 'Faro de Vigo', grupo: 'Regional · Galicia', lang: 'es' },
  { dominio: 'diariopontevedra.es', medio: 'Diario de Pontevedra', grupo: 'Regional · Galicia', lang: 'es' },
  { dominio: 'laregion.es', medio: 'La Región', grupo: 'Regional · Galicia', lang: 'es' },
  { dominio: 'elpais.com', medio: 'El País', grupo: 'Nacional', lang: 'es' },
  { dominio: 'eldiario.es', medio: 'elDiario.es', grupo: 'Nacional', lang: 'es' },
  { dominio: 'diariosur.es', medio: 'Diario Sur', grupo: 'Regional · Andalucía', lang: 'es' },
  { dominio: 'marca.com', medio: 'Marca', grupo: 'Deportes', lang: 'es' },
];
const MODO_LOCAL = () => ({
  grupos: ['Regional · Galicia'],
  overrides: { 'diariopontevedra.es': 'first', 'laregion.es': 'ignore', 'eldiario.es': 'include', 'propio.net': 'include' },
});
function cargarConstante(ctx, nombre){
  const inicio = codigo.indexOf(`const ${nombre} =`);
  assert.ok(inicio >= 0, nombre);
  runInNewContext(codigo.slice(inicio).match(/^const \w+ = [\s\S]*?;[^\n]*\n/)[0], ctx);
}
function escenarioArbol(modelo = MODO_LOCAL(), catalogo = CATALOGO){
  const document = crearDocumento();
  const s = { document, modelo, cambios: [] };
  s.ctx = {
    document, MEDIOS_UNICOS: catalogo.map(m => ({ ...m })), ACCES: { lang: 'es' },
    t: (k, v) => traducir('es', k, v), normalize, normalizarRegla, ico: () => '<svg></svg>',
    tn: (k, n) => traducir('es', n === 1 ? k + '1' : k, { n }),
  };
  cargarConstante(s.ctx, 'ORDEN_SUPER');
  cargarConstante(s.ctx, 'FUENTES_FUERA');
  cargarConstante(s.ctx, 'FUENTES_GENERALES');
  cargar(s.ctx, 'superGrupo', 'ordenSuper', 'bucketPorSuper', 'ordenarGruposPorIdioma', 'getOverride',
    'overrideIncluye', 'medioPorDefecto', 'medioActivoEnModo', 'transicionMedio', 'mediosDelPanel',
    'ordenFuentes', 'etiquetaGrupoFuentes', 'fuGrupoDe', 'fuCoincide', 'crearArbolFuentes', 'fuConstruir', 'fuCrear',
    'fuSeccion', 'fuGrupo', 'fuGrupoPara', 'fuAnadirMedio', 'fuMover', 'fuPintarCuerpo', 'fuCrearFila', 'fuAbierto', 'fuVista', 'fuFila',
    'fuBuscar', 'fuFiltrar', 'fuAlternar', 'fuActualizar', 'fuMostrar', 'fuAplicar', 'fuNodo', 'fuCerrarMenu', 'fuCablear');
  s.cont = document.createElement('div');
  // El dueño escribe cada cambio en su modelo, como hará el editor.
  s.arbol = s.ctx.crearArbolFuentes(s.cont, modelo, c => {
    s.cambios.push({ ...c });
    if (c.grupo != null){
      s.modelo.grupos = s.modelo.grupos.filter(g => g !== c.grupo);
      if (c.incluido) s.modelo.grupos.push(c.grupo);
    } else if (c.valor) s.modelo.overrides[c.dominio] = c.valor;
    else delete s.modelo.overrides[c.dominio];
  });
  s.grupo = nombre => s.cont.todos('fu-grupo').find(g => g.todos('fu-cab-nombre')[0].textContent === nombre);
  s.cabecera = nombre => s.grupo(nombre).todos('fu-cab-n')[0].textContent;
  s.abrir = nombre => s.document.disparar(s.grupo(nombre).todos('fu-cab')[0], 'click');
  s.fila = dominio => s.cont._fuentes.medios.get(dominio).fila;
  s.nombres = nombre => s.grupo(nombre).todos('fu-medio').filter(f => f.visible)
    .map(f => f.todos('fu-nombre')[0].textContent);
  s.secciones = () => s.cont.todos('fu-seccion').filter(x => x.visible).map(x => x.todos('fu-seccion-tit')[0].textContent);
  return s;
}

test('el orden se fija al entrar: lo del modo primero y el resto bajo su categoría', () => {
  const s = escenarioArbol();
  assert.deepEqual(s.secciones(), ['En este modo', 'Generales', 'Regional']);
  assert.deepEqual(s.cont.todos('fu-cab-nombre').map(e => e.textContent),
    ['Regional · Galicia', 'Nacional', 'Fuera del catálogo', 'Deportes', 'Andalucía']);
  assert.equal(s.cabecera('Regional · Galicia'), '2/3 · todo el grupo');
  assert.equal(s.cabecera('Nacional'), '1/2');
  assert.equal(s.cabecera('Fuera del catálogo'), '1/1');
  // Las filas se crean al desplegar; dentro, lo configurado primero.
  assert.equal(s.cont.todos('fu-fila').length, 0);
  s.abrir('Regional · Galicia');
  assert.deepEqual(s.nombres('Regional · Galicia'), ['Diario de Pontevedra', 'La Región', 'Faro de Vigo']);
  assert.equal(s.grupo('Regional · Galicia').todos('fu-todo')[0].visible, true);
  assert.equal(s.fila('laregion.es').etiqueta.textContent, 'Bloqueado');
  assert.equal(s.fila('diariopontevedra.es').etiqueta.textContent, '★');
  assert.equal(s.fila('diariopontevedra.es').etiqueta.getAttribute('aria-label'), 'Destacado');
});

test('cambiar una casilla avisa, se pinta en su sitio y no mueve el foco ni el orden', () => {
  const s = escenarioArbol();
  s.abrir('Regional · Galicia');
  const fila = s.fila('laregion.es'), antes = s.grupo('Regional · Galicia').todos('fu-fila');
  fila.casilla.focus();
  s.document.pulsarCasilla(fila.casilla);
  assert.deepEqual(s.cambios, [{ dominio: 'laregion.es', valor: '' }]);
  assert.equal(s.document.activeElement, fila.casilla);
  assert.deepEqual(s.grupo('Regional · Galicia').todos('fu-fila'), antes);
  assert.equal(fila.casilla.checked, true);
  assert.equal(fila.etiqueta.textContent, '');
  assert.equal(s.cabecera('Regional · Galicia'), '3/3 · todo el grupo');
  // Desmarcar un medio de un grupo entero lo bloquea; sigue en su sitio.
  s.document.pulsarCasilla(s.fila('faro.es').casilla);
  assert.deepEqual(s.cambios.at(-1), { dominio: 'faro.es', valor: 'ignore' });
  assert.equal(s.fila('faro.es').etiqueta.textContent, 'Bloqueado');
  assert.deepEqual(s.nombres('Regional · Galicia'), ['Diario de Pontevedra', 'La Región', 'Faro de Vigo']);
});

test('«Todo el grupo» solo cambia grupos y conserva las excepciones; con todas se oculta', () => {
  const s = escenarioArbol();
  s.abrir('Regional · Galicia');
  const todo = s.grupo('Regional · Galicia').todos('fu-todo')[0];
  s.document.pulsarCasilla(todo.todos('fu-casilla')[0]);
  assert.deepEqual(s.cambios, [{ grupo: 'Regional · Galicia', incluido: false }]);
  assert.deepEqual(s.modelo.overrides, MODO_LOCAL().overrides);
  assert.equal(s.cabecera('Regional · Galicia'), '1/3');
  assert.deepEqual([s.fila('faro.es').casilla.checked, s.fila('diariopontevedra.es').casilla.checked,
    s.fila('laregion.es').casilla.checked], [false, true, false]);
  // Con «todas» la fila se oculta y los grupos guardados se conservan.
  s.document.pulsarCasilla(todo.todos('fu-casilla')[0]);
  s.arbol.actualizar({ ...s.modelo, regla: { v: 1, fuentes: 'todas' } });
  assert.equal(todo.visible, false);
  assert.equal(s.cabecera('Regional · Galicia'), '2/3');
  assert.deepEqual(s.modelo.grupos, ['Regional · Galicia']);
});

test('un dominio fuera del catálogo sigue en la lista al quitarle la excepción', () => {
  const s = escenarioArbol();
  s.abrir('Fuera del catálogo');
  assert.equal(s.grupo('Fuera del catálogo').todos('fu-todo').length, 0);
  s.document.pulsarCasilla(s.fila('propio.net').casilla);
  assert.deepEqual(s.cambios, [{ dominio: 'propio.net', valor: '' }]);
  s.arbol.actualizar(s.modelo);        // como tras guardar y refrescar
  assert.deepEqual(s.nombres('Fuera del catálogo'), ['propio.net']);
  assert.equal(s.fila('propio.net').casilla.checked, false);
  assert.equal(s.cabecera('Fuera del catálogo'), '0/1');
  // Con todas, desmarcar guarda un bloqueo.
  const todas = escenarioArbol({ ...MODO_LOCAL(), regla: { v: 1, fuentes: 'todas' } });
  todas.abrir('Fuera del catálogo');
  todas.document.pulsarCasilla(todas.fila('propio.net').casilla);
  assert.deepEqual(todas.cambios, [{ dominio: 'propio.net', valor: 'ignore' }]);
});

test('la búsqueda filtra sobre los datos, abre los grupos con coincidencias y vuelve a lo abierto a mano', () => {
  const s = escenarioArbol();
  s.abrir('Nacional');
  assert.equal(s.arbol.buscar('pontevedra'), 1);
  assert.deepEqual(s.secciones(), ['En este modo']);
  assert.deepEqual(s.nombres('Regional · Galicia'), ['Diario de Pontevedra']);
  assert.equal(s.grupo('Nacional').visible, false);
  assert.equal(s.arbol.buscar('Galicia'), 3);          // también por grupo
  assert.equal(s.arbol.buscar('marca.com'), 1);        // y por dominio
  assert.equal(s.grupo('Deportes').todos('fu-cuerpo')[0].visible, true);
  assert.equal(s.arbol.buscar('nada.org'), 0);
  assert.deepEqual(s.secciones(), []);
  assert.equal(s.arbol.buscar(''), 7 + 1);
  assert.equal(s.grupo('Nacional').todos('fu-cuerpo')[0].visible, true);
  assert.equal(s.grupo('Deportes').todos('fu-cuerpo')[0].visible, false);
});

test('datos nuevos se pintan en su sitio: un medio nuevo al final de su grupo, sin perder foco ni búsqueda', () => {
  const s = escenarioArbol();
  s.arbol.buscar('vigo');
  const faro = s.fila('faro.es');
  faro.casilla.focus();
  // Llega por sincronización otro objeto del modo y por capas un medio nuevo.
  s.ctx.MEDIOS_UNICOS.push({ dominio: 'atlantico.net', medio: 'Atlántico Diario de Vigo', grupo: 'Regional · Galicia', lang: 'es' });
  s.modelo = { ...MODO_LOCAL(), overrides: { ...MODO_LOCAL().overrides, 'faro.es': 'ignore', 'nuevo.org': 'ignore' } };
  s.arbol.actualizar(s.modelo);
  assert.equal(s.fila('faro.es'), faro);
  assert.equal(s.document.activeElement, faro.casilla);
  assert.deepEqual(s.nombres('Regional · Galicia'), ['Faro de Vigo', 'Atlántico Diario de Vigo']);
  assert.equal(faro.etiqueta.textContent, 'Bloqueado');
  s.arbol.buscar('');
  assert.deepEqual(s.cont.todos('fu-cab-nombre').map(e => e.textContent).slice(0, 3),
    ['Regional · Galicia', 'Nacional', 'Fuera del catálogo']);
  assert.equal(s.cabecera('Fuera del catálogo'), '1/2');
  // Añadir un dominio: va al final de «Fuera del catálogo» y recibe el foco.
  s.modelo.overrides['otro.info'] = 'include';
  s.arbol.actualizar(s.modelo);
  s.arbol.mostrar('otro.info');
  assert.deepEqual(s.nombres('Fuera del catálogo'), ['propio.net', 'nuevo.org', 'otro.info']);
  assert.equal(s.document.activeElement, s.fila('otro.info').casilla);
});

test('menú ⋯: destacar y bloquear, y Escape lo cierra sin cerrar Ajustes', () => {
  const s = escenarioArbol();
  let ajustesCerrado = false;
  s.document.addEventListener('keydown', e => { if (e.key === 'Escape') ajustesCerrado = true; });
  s.abrir('Nacional');
  const fila = s.fila('elpais.com');
  s.document.pulsarSummary(fila.summary);
  assert.equal(fila.menu.open, true);
  assert.equal(fila.destacar.textContent, 'Destacar (primero 3 h)');
  fila.destacar.focus();
  s.document.disparar(fila.destacar, 'click');
  assert.deepEqual(s.cambios, [{ dominio: 'elpais.com', valor: 'first' }]);
  assert.equal(fila.menu.open, false);
  assert.equal(s.document.activeElement, fila.summary);
  assert.equal(fila.destacar.textContent, 'Quitar destacado');
  assert.equal(s.cabecera('Nacional'), '2/2');
  // Escape con el menú abierto: se cierra, el foco vuelve y no llega a document.
  s.document.pulsarSummary(fila.summary);
  fila.bloquear.focus();
  const ev = s.document.disparar(fila.bloquear, 'keydown', { key: 'Escape' });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(fila.menu.open, false);
  assert.equal(s.document.activeElement, fila.summary);
  assert.equal(ajustesCerrado, false);
  // Con el menú cerrado, Escape sigue cerrando Ajustes.
  s.document.disparar(fila.summary, 'keydown', { key: 'Escape' });
  assert.equal(ajustesCerrado, true);
  // Un solo menú abierto; pulsar fuera lo cierra.
  s.document.pulsarSummary(fila.summary);
  s.document.pulsarSummary(s.fila('eldiario.es').summary);
  assert.deepEqual([fila.menu.open, s.fila('eldiario.es').menu.open], [false, true]);
  s.document.disparar(s.cont, 'pointerdown');
  assert.equal(s.fila('eldiario.es').menu.open, false);
  s.document.pulsarSummary(fila.summary);
  s.document.disparar(fila.bloquear, 'click');
  assert.deepEqual(s.cambios.at(-1), { dominio: 'elpais.com', valor: 'ignore' });
  assert.equal(fila.etiqueta.textContent, 'Bloqueado');
  assert.equal(fila.bloquear.textContent, 'Desbloquear');
});

test('la sesión de Fuentes dura mientras se está en ella, también al cambiar de ancho', () => {
  const ctx = escenarioNav(['modos', 'modo']);
  ctx.FUENTES_ARBOL = null;
  ctx.pintarFuentes = () => { ctx.FUENTES_ARBOL ||= { sesion: ctx.pintados.length }; };
  ctx.ajEmpujar('fuentes');
  const sesion = ctx.FUENTES_ARBOL;
  assert.ok(sesion);
  ctx.ajPintar();                  // cruzar el punto de corte repinta la ruta
  ctx.ajRefrescar();               // sincronizar, importar, idioma…
  assert.equal(ctx.FUENTES_ARBOL, sesion);
  ctx.ajAtras();
  assert.equal(ctx.FUENTES_ARBOL, null);
  ctx.ajEmpujar('fuentes');
  assert.notEqual(ctx.FUENTES_ARBOL, sesion);
});

test('pegar una lista exige «+» o «-»: lo demás no se aplica, se queda en la caja y se lista', () => {
  const caja = { value: '+ uno.es\ndos.es\n- https://www.tres.com/portada\n+ sin-dominio\n\n' };
  const estado = { textContent: '' };
  const aplicados = [];
  let pintado = 0;
  const ctx = {
    $: s => ({ '#ov-pegar': caja, '#ov-pegar-estado': estado })[s],
    modoEnPanel: () => ({ id: 'a' }), setOverride: (d, v) => aplicados.push([d, v]),
    ajModoCambiado() {}, pintarFuentes: () => pintado++, t: (k, v) => traducir('es', k, v),
  };
  cargar(ctx, 'normalizarDominioInput', 'aplicarListaOverrides');
  ctx.aplicarListaOverrides();
  assert.deepEqual(aplicados.map(x => [...x]), [['uno.es', 'include'], ['tres.com', 'ignore']]);
  assert.equal(caja.value, 'dos.es\n+ sin-dominio');
  assert.match(estado.textContent, /^Aplicados: 2\. .*: dos\.es · \+ sin-dominio$/);
  assert.equal(pintado, 1);
});

test('el resumen del modo cuenta con el mismo criterio que las cabeceras del árbol', () => {
  const s = escenarioArbol();
  cargar(s.ctx, 'resumenFuentes');
  const local = s.ctx.resumenFuentes(MODO_LOCAL());
  assert.equal(local.seleccion, 'Regional · Galicia (sin 1) · elDiario.es · propio.net');
  assert.equal(local.cuenta, '4 medios · 1 bloqueado · 1 destacado');
  // La suma de activos de las cabeceras es la misma cifra.
  const activos = s.cont.todos('fu-cab-n').reduce((n, e) => n + Number(e.textContent.split('/')[0]), 0);
  assert.equal(activos, 4);
  const todas = s.ctx.resumenFuentes({ ...MODO_LOCAL(), regla: { v: 1, fuentes: 'todas' } });
  assert.deepEqual([todas.seleccion, todas.cuenta, todas.aviso], ['Todos los medios · 1 bloqueado · 1 destacado', '', false]);
  const vacio = { grupos: [], overrides: { 'marca.com': 'ignore' } };
  const elegidas = s.ctx.resumenFuentes({ ...vacio, regla: { v: 1, fuentes: 'elegidas' } });
  assert.deepEqual([elegidas.seleccion, elegidas.cuenta, elegidas.aviso],
    ['Sin fuentes: este modo no mostrará nada', '1 bloqueado', true]);
  const sumar = s.ctx.resumenFuentes(vacio);
  assert.deepEqual([sumar.seleccion, sumar.aviso], ['Ningún medio elegido', false]);
  // Un grupo entero sin bloqueos se nombra solo; sus inclusiones no se repiten.
  const entero = s.ctx.resumenFuentes({ grupos: ['Nacional'], overrides: { 'elpais.com': 'include' } });
  assert.deepEqual([entero.seleccion, entero.cuenta], ['Nacional', '2 medios']);
});

test('los textos de Fuentes y los nombres de la regla están en los cinco idiomas', () => {
  const plantilla = readFileSync(new URL('../../plantilla.html', import.meta.url), 'utf8');
  const usadas = new Set([...codigo.matchAll(/'(fu[A-Z]\w*|ajFuentes|as(?:Sumar|Cruzar|Todas))'/g)].map(m => m[1]));
  assert.ok(usadas.size > 25, `${usadas.size} claves`);
  for (const [idioma, textos] of Object.entries(I18N)){
    for (const clave of usadas) assert.ok(textos[clave], `${idioma}: ${clave}`);
  }
  // Lo retirado (#417) no queda ni en el código ni en los diccionarios.
  for (const clave of ['cfgGrupos', 'cfgGruposHint', 'cfgMediosHint', 'cfgResumen', 'cfgTodosGrupos',
    'cfgFiltrarEstado', 'cfgMediosCategoria', 'ajMediosN', 'cfgMedioDestacar']){
    assert.doesNotMatch(codigo, new RegExp(`'${clave}`), clave);
    for (const [idioma, textos] of Object.entries(I18N)) assert.equal(textos[clave], undefined, `${idioma}: ${clave}`);
  }
  for (const id of ['filtro-grupo-medio', 'filtro-estado-medio', 'lista-medios', 'lista-grupos', 'resumen-medios',
    'aj-bloque-medios', 'aj-bloque-grupos', 'cfg-medios-hint', 'cfg-grupos-hint', 'aj-medios-n', 'aj-grupos-n']){
    assert.ok(!codigo.includes(`#${id}`) && !plantilla.includes(`"${id}"`), id);
  }
});

test('si el catálogo llega con Fuentes abierta se ordena sin perder filas transitorias, grupos abiertos ni foco', () => {
  const s = escenarioArbol(MODO_LOCAL(), []);
  assert.deepEqual(s.cont.todos('fu-cab-nombre').map(e => e.textContent), ['Fuera del catálogo']);
  s.abrir('Fuera del catálogo');
  s.document.pulsarCasilla(s.fila('propio.net').casilla);   // sin excepción: fila transitoria
  s.fila('propio.net').casilla.focus();
  s.ctx.MEDIOS_UNICOS = CATALOGO.map(m => ({ ...m }));
  s.arbol.actualizar(s.modelo);
  assert.deepEqual(s.secciones(), ['En este modo', 'Generales', 'Regional']);
  assert.deepEqual(s.nombres('Fuera del catálogo'), ['propio.net']);
  assert.equal(s.document.activeElement, s.fila('propio.net').casilla);
});

test('un dominio externo que llega al catálogo pasa al final de su grupo y lo cuenta su cabecera', () => {
  const s = escenarioArbol();
  s.abrir('Nacional');
  s.abrir('Fuera del catálogo');
  const fila = s.fila('propio.net');
  s.ctx.MEDIOS_UNICOS.push({ dominio: 'propio.net', medio: 'Propio', grupo: 'Nacional', lang: 'es' });
  s.arbol.actualizar(s.modelo);
  assert.equal(s.cabecera('Nacional'), '2/3');
  assert.deepEqual(s.nombres('Nacional'), ['elDiario.es', 'El País', 'Propio']);
  assert.equal(s.fila('propio.net'), fila);          // la misma fila, movida
  assert.equal(s.grupo('Fuera del catálogo').visible, false);
});

test('cruzar el punto de corte en Fuentes conserva el desplazamiento y el foco, también dentro de un menú', () => {
  const ctx = escenarioNav(['modos', 'modo', 'fuentes']);
  const cuerpo = { scrollTop: 480 };
  let visible = true;
  const boton = { getClientRects: () => (visible ? [1] : []) };   // «Bloquear» de un menú abierto
  const panel = ctx.el('#panel-ajustes');
  panel.querySelector = () => cuerpo;
  panel.contains = el => el === boton;
  ctx.el('#aj-titulo-pagina').focus = () => { ctx.document.activeElement = 'título'; };
  ctx.document.activeElement = boton;
  cargar(ctx, 'ajCambioDeAncho');
  ctx.ajCambioDeAncho();
  assert.equal(cuerpo.scrollTop, 480);
  assert.equal(ctx.document.activeElement, boton);
  assert.equal(ctx.ajRuta(), 'fuentes');
  // Si lo enfocado queda oculto (p. ej. la barra lateral al pasar a móvil), el foco va al título.
  visible = false;
  ctx.ajCambioDeAncho();
  assert.equal(ctx.document.activeElement, 'título');
  // Desde la lista de secciones de móvil a escritorio cambia la página: arriba y al título.
  const lista = escenarioNav(['']);
  const c2 = { scrollTop: 300 };
  lista.el('#panel-ajustes').querySelector = () => c2;
  lista.el('#panel-ajustes').contains = () => true;
  cargar(lista, 'ajCambioDeAncho');
  lista.ajCambioDeAncho();
  assert.equal(lista.ajRuta(), 'modos');
  assert.equal(c2.scrollTop, 0);
});

test('al ordenar por la llegada del catálogo se conserva el foco en una cabecera y lo cerrado durante la búsqueda', () => {
  const s = escenarioArbol(MODO_LOCAL(), []);
  const cab = s.grupo('Fuera del catálogo').todos('fu-cab')[0];
  cab.focus();
  s.ctx.MEDIOS_UNICOS = CATALOGO.map(m => ({ ...m }));
  s.arbol.actualizar(s.modelo);
  assert.equal(s.document.activeElement, s.grupo('Fuera del catálogo').todos('fu-cab')[0]);
  // Buscar, cerrar el grupo con coincidencias y que llegue el catálogo: sigue cerrado.
  const b = escenarioArbol(MODO_LOCAL(), []);
  b.arbol.buscar('propio');
  b.abrir('Fuera del catálogo');                       // lo cierra
  b.ctx.MEDIOS_UNICOS = CATALOGO.map(m => ({ ...m }));
  b.arbol.actualizar(b.modelo);
  assert.equal(b.grupo('Fuera del catálogo').todos('fu-cuerpo')[0].visible, false);
  assert.equal(b.arbol.buscar('propio'), 1);
});

test('si un dominio con el menú abierto llega al catálogo, el menú se cierra y el foco va a su casilla', () => {
  const s = escenarioArbol();
  s.abrir('Nacional');
  s.abrir('Fuera del catálogo');
  const fila = s.fila('propio.net');
  s.document.pulsarSummary(fila.summary);
  fila.bloquear.focus();
  s.ctx.MEDIOS_UNICOS.push({ dominio: 'propio.net', medio: 'Propio', grupo: 'Nacional', lang: 'es' });
  s.arbol.actualizar(s.modelo);
  assert.equal(fila.menu.open, false);
  assert.equal(s.document.activeElement, fila.casilla);
  assert.equal(s.cont._fuentes.menu, null);
});
