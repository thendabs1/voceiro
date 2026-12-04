import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerAplicacion } from '../soporte/frontend.mjs';
import { runInNewContext } from 'node:vm';

// Teclado y foco del menú ⋯ de un titular (06-acciones-titulares.js).
const html = leerAplicacion();
const funcion = nombre => html.slice(
  html.indexOf(`function ${nombre}(`),
  html.indexOf('\n}', html.indexOf(`function ${nombre}(`)) + 2,
);

function crearContexto(){
  const doc = { activeElement: null, removeEventListener() {} };
  const enfocable = nombre => ({ nombre, focus() { doc.activeElement = this; } });
  const opciones = ['añadir', 'bloquear', 'estadísticas', 'reportar'].map(enfocable);
  const mas = { ...enfocable('⋯'), attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
  const menu = {
    dataset: { idx: '3' }, quitado: false,
    querySelectorAll: () => opciones,
    contains: n => opciones.includes(n),
    remove() { this.quitado = true; },
  };
  doc.getElementById = id => (id === 'menu-mas' && !menu.quitado ? menu : null);
  doc.querySelector = sel => (sel === '#resultados .btn-mas-item[data-idx="3"]' ? mas : null);
  doc.querySelectorAll = () => [mas];
  const contexto = { document: doc, _menuMasFuera() {} };
  runInNewContext(funcion('cerrarMenuMas') + funcion('_teclaMenuMas'), contexto);
  const tecla = key => {
    const ev = { key, currentTarget: menu, prevenido: false, parado: false,
      preventDefault() { this.prevenido = true; }, stopPropagation() { this.parado = true; } };
    contexto._teclaMenuMas(ev);
    return ev;
  };
  return { contexto, doc, opciones, mas, menu, tecla };
}

test('las flechas recorren las opciones del menú ⋯ y dan la vuelta; Inicio y Fin van a los extremos', () => {
  const { doc, opciones, tecla } = crearContexto();
  opciones[0].focus();
  assert.equal(tecla('ArrowDown').prevenido, true);
  assert.equal(doc.activeElement, opciones[1]);
  tecla('ArrowUp'); tecla('ArrowUp');
  assert.equal(doc.activeElement, opciones[3]);
  tecla('ArrowDown');
  assert.equal(doc.activeElement, opciones[0]);
  tecla('End');
  assert.equal(doc.activeElement, opciones[3]);
  tecla('Home');
  assert.equal(doc.activeElement, opciones[0]);
});

test('Escape y Tab cierran el menú ⋯ y devuelven el foco a su botón', () => {
  for (const key of ['Escape', 'Tab']){
    const { doc, opciones, mas, menu, tecla } = crearContexto();
    opciones[2].focus();
    const ev = tecla(key);
    assert.equal(ev.prevenido, true, key);
    assert.equal(ev.parado, true, `${key}: el Escape global no debe actuar además`);
    assert.equal(menu.quitado, true, key);
    assert.equal(doc.activeElement, mas, key);
    assert.equal(mas.attrs['aria-expanded'], 'false', key);
  }
});

test('cerrar el menú ⋯ no quita el foco a lo que lo recibió (un panel abierto desde una opción)', () => {
  const { contexto, doc, menu } = crearContexto();
  const panel = { nombre: 'panel' };
  doc.activeElement = panel;
  contexto.cerrarMenuMas();
  assert.equal(menu.quitado, true);
  assert.equal(doc.activeElement, panel);
});
