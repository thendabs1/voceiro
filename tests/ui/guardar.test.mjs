import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerAplicacion } from '../soporte/frontend.mjs';
import { runInNewContext } from 'node:vm';

// El marcador de la tarjeta y del pase, y leída/no leída desde el ⋯.
const html = leerAplicacion();
const funcion = nombre => html.slice(
  html.indexOf(`function ${nombre}(`),
  html.indexOf('\n}', html.indexOf(`function ${nombre}(`)) + 2,
);
const URL_ = 'https://medio.test/a';
const NOTICIA = { enlace: URL_, titular: 'Titular', grupo: 'Regional · Galicia' };

function crearContexto({ item = null, leidaLocal = false } = {}){
  const llamadas = [];
  const toasts = [];
  const ctx = {
    PENDIENTES_MAP: new Map(item ? [[URL_, item]] : []),
    LEIDAS_LOCAL: new Map(leidaLocal ? [[URL_, 1]] : []),
    normalizeUrlForMatch: u => u,
    t: k => k,
    addPendiente: p => { llamadas.push(`añadir:${p.title}`); return !ctx.PENDIENTES_MAP.has(p.url); },
    removePendiente: u => llamadas.push(`quitar:${u}`),
    setPendienteRead: (u, r) => llamadas.push(`leida:${r}`),
    marcarLeidaLocal: () => llamadas.push('marcar-local'),
    desmarcarLeidaLocal: () => llamadas.push('desmarcar-local'),
    registrarLeido: n => llamadas.push(`registrar:${n.enlace}`),
    pintarLeidasEnLista: () => llamadas.push('pintar'),
    toast: (msg, ms, accion) => toasts.push({ msg, accion }),
  };
  runInNewContext(funcion('estadoGuardar') + funcion('guardarParaLeerDespues') + funcion('alternarLeida'), ctx);
  return { ctx, llamadas, toasts };
}

test('el marcador está pendiente solo con el titular en la lista y sin leer', () => {
  assert.equal(crearContexto().ctx.estadoGuardar(URL_), 'guardar');
  assert.equal(crearContexto({ item: { read: false } }).ctx.estadoGuardar(URL_), 'pendiente');
  // Lo abierto entra en la lista como leído: es historial, se puede volver a guardar.
  assert.equal(crearContexto({ item: { read: true } }).ctx.estadoGuardar(URL_), 'guardar');
});

test('guardar un titular nuevo lo añade sin leer y lo avisa', () => {
  const { ctx, llamadas, toasts } = crearContexto({ leidaLocal: true });
  ctx.guardarParaLeerDespues(NOTICIA);
  assert.deepEqual(llamadas, ['desmarcar-local', 'añadir:Titular', 'pintar']);
  assert.deepEqual(toasts.map(x => x.msg), ['savedToReader']);
});

test('guardar uno leído de la lista lo devuelve a pendientes', () => {
  const { ctx, llamadas } = crearContexto({ item: { read: true } });
  ctx.guardarParaLeerDespues(NOTICIA);
  assert.deepEqual(llamadas, ['desmarcar-local', 'añadir:Titular', 'leida:false', 'pintar']);
});

test('pulsar un pendiente lo quita de la lista y «Deshacer» lo vuelve a guardar', () => {
  const { ctx, llamadas, toasts } = crearContexto({ item: { read: false } });
  ctx.guardarParaLeerDespues(NOTICIA);
  assert.deepEqual(llamadas, [`quitar:${URL_}`]);
  assert.equal(toasts[0].msg, 'saveQuitado');
  assert.equal(toasts[0].accion.texto, 'ajDeshacer');
  ctx.PENDIENTES_MAP.clear();
  toasts[0].accion.fn();
  assert.deepEqual(llamadas.slice(1), ['desmarcar-local', 'añadir:Titular', 'pintar']);
});

test('el ⋯ marca leído como al abrir el titular y desmarca lo leído', () => {
  let c = crearContexto();
  c.ctx.alternarLeida(NOTICIA);
  assert.deepEqual(c.llamadas, ['marcar-local', `registrar:${URL_}`, 'pintar']);
  c = crearContexto({ item: { read: true } });
  c.ctx.alternarLeida(NOTICIA);
  assert.deepEqual(c.llamadas, ['desmarcar-local', 'leida:false', 'pintar']);
  c = crearContexto({ leidaLocal: true });
  c.ctx.alternarLeida(NOTICIA);
  assert.deepEqual(c.llamadas, ['desmarcar-local', 'pintar']);
});

test('al cambiar las pendientes se repinta también el marcador del pase', () => {
  // «Deshacer» o el lector cambian la lista sin pasar por el botón del pase.
  const pintados = [];
  const ctx = {
    document: { querySelectorAll: () => [] },
    pintarPase: () => pintados.push('pase'),
  };
  runInNewContext(funcion('refrescarBotonesGuardar'), ctx);
  ctx.refrescarBotonesGuardar();
  assert.deepEqual(pintados, ['pase']);
});
