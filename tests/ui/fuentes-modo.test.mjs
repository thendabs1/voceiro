// node --test 'tests/**/*.test.mjs'
// Página Fuentes de un modo (#417): transiciones de las casillas y del menú ⋯.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { leerAplicacion } from '../soporte/frontend.mjs';
import { normalizarRegla } from '../../shared/busqueda/reglas.js';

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
