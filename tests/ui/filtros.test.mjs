import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerAplicacion } from '../soporte/frontend.mjs';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { I18N, traducir } from '../../front/idiomas/index.js';

const html = leerAplicacion();
const funcion = nombre => html.slice(
  html.indexOf(`function ${nombre}(`),
  html.indexOf('\n}', html.indexOf(`function ${nombre}(`)) + 2,
);
const elemento = (value = '') => ({
  value, dataset: {}, classList: { toggle() {} }, setAttribute() {},
});
const crearContexto = () => {
  const elementos = Object.fromEntries([
    'grupo', 'tipo', 'rango', 'orden', 'fecha-desde', 'fecha-hasta',
    'filtros-count', 'btn-filtros',
  ].map(id => [`#${id}`, elemento(id === 'orden' ? 'recientes' : '')]));
  const icono = { href: '', setAttribute(_, v) { this.href = v; } };
  elementos['#cab-menu'] = { marcado: false,
    classList: { toggle(_, v) { elementos['#cab-menu'].marcado = v; } } };
  elementos['#btn-lectura'] = {
    attrs: {}, activo: false, title: '',
    classList: { toggle(_, v) { elementos['#btn-lectura'].activo = v; } },
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelector: () => icono,
  };
  const guardado = new Map();
  const ctx = {
    $: id => elementos[id], HIDE_MODE: 'off', t: key => key,
    HIDE_MODES: ['off', 'read', 'viewed', 'both'], HIDE_ULTIMO_KEY: 'ultimo',
    localStorage: {
      getItem: k => guardado.get(k) ?? null,
      setItem: (k, v) => guardado.set(k, v),
    },
  };
  runInNewContext(funcion('actualizarFiltrosCount'), ctx);
  runInNewContext(funcion('hideModeUltimo'), ctx);
  runInNewContext(funcion('pintarBotonLectura'), ctx);
  return { ctx, elementos, icono, guardado };
};

test(`fechas cuentan sin duplicar período y fecha desde`, () => {
  const { ctx, elementos: e } = crearContexto();
  ctx.actualizarFiltrosCount();
  assert.equal(e['#filtros-count'].dataset.count, '0');
  e['#fecha-desde'].value = '2026-10-01';
  e['#fecha-hasta'].value = '2026-10-20';
  ctx.actualizarFiltrosCount();
  assert.equal(e['#filtros-count'].dataset.count, '2');
  e['#rango'].value = '1';
  ctx.actualizarFiltrosCount();
  assert.equal(e['#filtros-count'].dataset.count, '2');
});

test(`«Intervalo…» sin fechas no cuenta como filtro`, () => {
  const { ctx, elementos: e } = crearContexto();
  e['#rango'].value = 'intervalo';
  ctx.actualizarFiltrosCount();
  assert.equal(e['#filtros-count'].dataset.count, '0');
  e['#fecha-hasta'].value = '2026-10-20';
  ctx.actualizarFiltrosCount();
  assert.equal(e['#filtros-count'].dataset.count, '1');
});

test(`el ojo marca la lectura activa y no suma en Filtros`, () => {
  const { ctx, elementos: e, icono } = crearContexto();
  const ojo = e['#btn-lectura'];
  for (const modo of ['read', 'viewed', 'both']) {
    ctx.HIDE_MODE = modo;
    ctx.pintarBotonLectura();
    ctx.actualizarFiltrosCount();
    assert.equal(ojo.activo, true);
    assert.equal(ojo.attrs['aria-pressed'], 'true');
    assert.equal(icono.href, '#i-eye-off');
    assert.equal(e['#cab-menu'].marcado, true);
    assert.equal(e['#filtros-count'].dataset.count, '0');
  }
  ctx.HIDE_MODE = 'off';
  ctx.pintarBotonLectura();
  assert.equal(ojo.activo, false);
  assert.equal(ojo.attrs['aria-pressed'], 'false');
  assert.equal(icono.href, '#i-eye');
  assert.equal(e['#cab-menu'].marcado, false);
});

test(`el ojo vuelve al último modo de ocultar, o a leídos`, () => {
  const { ctx, guardado } = crearContexto();
  assert.equal(ctx.hideModeUltimo(), 'read');
  guardado.set('ultimo', 'both');
  assert.equal(ctx.hideModeUltimo(), 'both');
  guardado.set('ultimo', 'off');
  assert.equal(ctx.hideModeUltimo(), 'read');
});

test(`cambiar lectura sincroniza el ojo y Ajustes y persiste`, () => {
  const { ctx, guardado } = crearContexto();
  const llamadas = [];
  Object.assign(ctx, {
    guardarHideMode: () => llamadas.push(`guardar:${ctx.HIDE_MODE}`),
    ajPintarVista: () => llamadas.push('ajustes'),
    pintarBotonLectura: () => llamadas.push('ojo'),
    aplicarFiltros: () => llamadas.push('resultados'),
  });
  runInNewContext(funcion('ponerHideMode'), ctx);
  ctx.ponerHideMode('viewed');
  assert.deepEqual(llamadas, ['guardar:viewed', 'ajustes', 'ojo', 'resultados']);
  assert.equal(guardado.get('ultimo'), 'viewed');
  ctx.ponerHideMode('off');
  assert.equal(guardado.get('ultimo'), 'viewed');
  ctx.ponerHideMode('invalido');
  assert.equal(ctx.HIDE_MODE, 'off');
  assert.equal(llamadas.length, 8);
});

test(`cada campo del panel de filtros lleva su etiqueta, no la de su posición`, () => {
  const plantilla = readFileSync(new URL('../../plantilla.html', import.meta.url), 'utf8');
  const claves = [...plantilla.matchAll(/data-filtro-label="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(claves, ['grupo', 'tipo', 'orden', 'periodo', 'desde', 'hasta']);
  const ctx = {};
  runInNewContext(`const CAMPOS_FILTRO = ${html.match(/const CAMPOS_FILTRO = (\[[^\]]*\]);/)[1]};`
    + funcion('etiquetaCampoFiltro') + '; this.etiquetaCampoFiltro = etiquetaCampoFiltro;', ctx);
  for (const idioma of Object.keys(I18N)){
    ctx.t = clave => traducir(idioma, clave);
    const etiquetas = claves.map(c => ctx.etiquetaCampoFiltro(c));
    assert.equal(new Set(etiquetas).size, claves.length, `${idioma}: ${etiquetas}`);
    assert.ok(etiquetas.every(Boolean), `${idioma}: ${etiquetas}`);
  }
  ctx.t = clave => traducir('es', clave);
  assert.equal(ctx.etiquetaCampoFiltro('orden'), 'Orden');
  assert.equal(ctx.etiquetaCampoFiltro('periodo'), 'Período');
  ctx.t = clave => traducir('gl', clave);
  assert.equal(ctx.etiquetaCampoFiltro('orden'), 'Orde');
  assert.equal(ctx.etiquetaCampoFiltro('hasta'), 'Ata');
});
