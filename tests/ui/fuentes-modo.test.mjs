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
