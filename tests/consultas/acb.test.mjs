import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crearConsultas, crearPresupuesto } from '../../workers/deno-buscar/src/consultas/index.js';
import { partidosACB, URL_ACB } from '../../workers/deno-buscar/src/consultas/acb.js';

// La misma respuesta recortada que usa la agenda: jornadas 1 (jugada), 14 y 34 (sin horario).
const calendario = () => JSON.parse(readFileSync(new URL('../fuentes/muestras_calendario/oficiales/acb-2026.json', import.meta.url)));

test('estados de la ACB: el 0–0 previo no es un marcador y la fecha de relleno no sale', () => {
  const datos = calendario(), jornada = datos.rounds[1].matches;
  const de = estado => { jornada[0].matchStatus = estado; return partidosACB(datos).find(p => p.local === 'Asisa Joventut'); };
  assert.equal(partidosACB(datos).length, 4);
  assert.deepEqual(partidosACB(datos)[0], { id: null, inicio: '2026-09-26T16:00:00Z', estado: 'final', local: 'Surne Bilbao', visitante: 'Kids&Us Manresa', marcador: { local: '107', visitante: '92' } });
  assert.deepEqual([de('NOT_STARTED').estado, de('NOT_STARTED').marcador], ['programado', null]);
  assert.deepEqual([de('STARTED').estado, de('STARTED').marcador], ['en_juego', { local: '0', visitante: '0' }]);
  assert.deepEqual([de('POSTPONED').estado, de('POSTPONED').marcador], ['aplazado', null]);
  assert.equal(de('OTRO').estado, 'desconocido');
  assert.throws(() => partidosACB({ rounds: [] }), /no válido/);
});

test('una petición vale para todos los días y dura un minuto con un partido en juego', async () => {
  let tiempo = Date.parse('2026-12-27T10:50:00Z'), estado = 'NOT_STARTED';
  const peticiones = [], cache = new Map(), consultar = crearConsultas({ ahora: () => tiempo,
    presupuesto: crearPresupuesto({ ahora: () => tiempo, dormir: async ms => { tiempo += ms; } }),
    abrirCache: async () => ({ match: async req => cache.get(req.url)?.clone(), put: async (req, r) => cache.set(req.url, r) }),
    fetch: async url => { peticiones.push(url); const d = calendario(); d.rounds[1].matches[0].matchStatus = estado; return Response.json(d); } });
  const pedir = async (fecha = '') => (await consultar(new URL(`https://voceiro.test/consulta/ficha?id=acb:resultados${fecha && '&fecha=' + fecha}`))).json();
  const antes = await pedir();
  assert.deepEqual([antes.ficha.fecha, antes.ficha.temporada, antes.ficha.anterior, antes.ficha.siguiente], ['2026-12-27', 2026, '2026-09-26', null]);
  assert.deepEqual([antes.fuente, antes.enlace, antes.licencia], ['acb.com', 'https://acb.com/es/calendario', null]);
  // Vence con el saque de las 11:00.
  assert.equal(antes.caduca, '2026-12-27T11:00:00.000Z');
  await pedir('2026-09-26');
  assert.deepEqual(peticiones, [URL_ACB]);
  tiempo = Date.parse('2026-12-27T11:05:00Z'); estado = 'STARTED';
  const jugando = await pedir();
  assert.equal(jugando.ficha.partidos[0].estado, 'en_juego');
  assert.equal(Date.parse(jugando.caduca) - tiempo, 60e3);
  assert.equal(peticiones.length, 2);
  // Un día sin partidos ofrece el anterior; la ACB no tiene ficha ni clasificación aquí.
  tiempo = Date.parse('2026-12-28T10:00:00Z'); estado = 'FINALIZED';
  assert.deepEqual([(await pedir()).ficha.fecha, (await pedir()).ficha.desplazada], ['2026-12-27', true]);
  for (const id of ['acb:partido/105492', 'acb:clasificacion']) assert.equal((await consultar(new URL(`https://voceiro.test/consulta/ficha?id=${id}`))).status, 400);
  assert.equal((await consultar(new URL('https://voceiro.test/consulta?tipo=clasificacion&texto=acb'))).status, 400);
});
