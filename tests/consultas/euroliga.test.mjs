import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crearConsultas, crearPresupuesto } from '../../workers/deno-buscar/src/consultas/index.js';
import { temporadaEuroliga, resultadosEuroliga, partidoEuroliga } from '../../workers/deno-buscar/src/consultas/euroliga.js';

const muestra = nombre => JSON.parse(readFileSync(new URL(`./muestras/${nombre}.json`, import.meta.url)));
const listado = () => muestra('euroliga-juegos-E2026');

test('el catálogo oficial filtra por fecha, conserva identidad y oculta el 0–0 previo', () => {
  assert.equal(temporadaEuroliga('2027-04-16'), 'E2026');
  assert.equal(temporadaEuroliga('2026-09-24'), 'E2026');
  const final = resultadosEuroliga(listado(), '2026-09-24', 'E2026').partidos[0];
  assert.equal(final.id, 'euroliga:partido/E2026/1');
  assert.equal(final.estado, 'final');
  assert.deepEqual(final.marcador, { local: '77', visitante: '83' });
  const antes = Date.parse('2026-11-01T00:00:00Z');
  assert.equal(resultadosEuroliga(listado(), '2026-11-06', 'E2026', antes).partidos[0].estado, 'programado');
  const previo = resultadosEuroliga(listado(), '2026-11-06', 'E2026', Date.parse('2026-11-07T00:00:00Z')).partidos[0];
  assert.equal(previo.id, 'euroliga:partido/E2026/97');
  assert.equal(previo.estado, 'desconocido');
  assert.equal(previo.marcador, null);
});

test('la ficha usa cuartos parciales reales y reconoce la prórroga sin sumar acumulados', () => {
  const f = partidoEuroliga(muestra('euroliga-juego-E2026-1'), 'E2026', '1');
  assert.equal(f.fuente.nombre, 'EuroLeague Basketball');
  assert.deepEqual(f.parciales.map(p => p.local), ['21', '24', '12', '20']);
  assert.deepEqual(f.parciales.map(p => p.visitante), ['28', '15', '16', '24']);
  const prorroga = listado().data.find(j => j.gameCode === 91);
  const extra = partidoEuroliga(prorroga, 'E2026', '91').parciales.at(-1);
  assert.deepEqual(extra, { periodo: 5, local: '11', visitante: '14' });
  const previo = partidoEuroliga(muestra('euroliga-juego-E2026-97'), 'E2026', '97', Date.parse('2027-01-01T00:00:00Z'));
  assert.equal(previo.estado, 'desconocido');
  assert.equal(previo.marcador, null);
  assert.deepEqual(previo.parciales, []);
  assert.throws(() => partidoEuroliga(prorroga, 'E2026', '1'), /distinto/);
});

test('consulta sin red: fecha, ficha, atribución y separación de peticiones', async () => {
  let tiempo = Date.parse('2026-11-06T11:00:00Z');
  const peticiones = [];
  const cache = new Map();
  const consultar = crearConsultas({ ahora: () => tiempo,
    presupuesto: crearPresupuesto({ ahora: () => tiempo, dormir: async ms => { tiempo += ms; } }),
    abrirCache: async () => ({ match: async req => cache.get(req.url)?.clone(), put: async (req, r) => cache.set(req.url, r) }),
    fetch: async (url, opciones) => {
      peticiones.push({ url, tiempo, opciones });
      assert.equal(opciones.headers.Origin, undefined);
      return Response.json(url.endsWith('/games/1') ? muestra('euroliga-juego-E2026-1')
        : url.includes('/E2025/') ? { data: [], total: 0 } : listado());
    },
  });
  const pedir = async parametros => {
    const r = await consultar(new URL(`https://voceiro.test/consulta/ficha?${new URLSearchParams(parametros)}`));
    return { r, d: await r.json() };
  };
  const dia = await pedir({ id: 'euroliga:resultados', fecha: '2026-09-24' });
  assert.equal(dia.d.estado, 'ok');
  assert.equal(dia.d.ficha.fecha, '2026-09-24');
  assert.equal(dia.d.fuente, 'EuroLeague Basketball');
  assert.equal(dia.d.licencia, null);
  assert.equal(peticiones[0].url, 'https://api-live.euroleague.net/v2/competitions/E/seasons/E2026/games');
  // Primer día de la temporada: la anterior está vacía y cierra ese lado.
  assert.deepEqual([dia.d.ficha.anterior, dia.d.ficha.siguiente], [null, '2026-11-04']);
  assert.equal(peticiones[1].url, 'https://api-live.euroleague.net/v2/competitions/E/seasons/E2025/games');
  assert.equal((await pedir({ id: 'euroliga:resultados', fecha: '2026-09-24' })).r.headers.get('x-cache'), 'HIT');
  const partido = await pedir({ id: dia.d.ficha.partidos[0].id });
  assert.equal(partido.d.ficha.fuente.nombre, 'EuroLeague Basketball');
  assert.ok(peticiones[2].tiempo - peticiones[1].tiempo >= 1000);
  assert.equal((await pedir({ id: 'euroliga:partido/E2026/1', fecha: '2026-09-24' })).r.status, 400);
  assert.equal(peticiones.length, 3);
});

test('Euroliga: la temporada se descarga una vez para todos sus días; julio cruza de temporada y sin fecha abre el último día', async () => {
  let tiempo = Date.parse('2026-11-07T11:00:00Z');
  const peticiones = [], cache = new Map();
  const previa = { data: [{ ...listado().data[0], gameCode: 300, identifier: 'E2025_300', season: { code: 'E2025' }, utcDate: '2026-05-24T16:00:00Z' }], total: 1 };
  const consultar = crearConsultas({ ahora: () => tiempo,
    presupuesto: crearPresupuesto({ ahora: () => tiempo, dormir: async ms => { tiempo += ms; } }),
    abrirCache: async () => ({ match: async req => cache.get(req.url)?.clone(), put: async (req, r) => cache.set(req.url, r) }),
    fetch: async url => { peticiones.push(url);
      return Response.json(url.includes('/E2025/') ? previa : url.includes('/E2027/') ? { data: [], total: 0 } : listado()); } });
  const pedir = async parametros => (await consultar(new URL(`https://voceiro.test/consulta/ficha?${new URLSearchParams(parametros)}`))).json();
  const hoy = await pedir({ id: 'euroliga:resultados' });
  assert.deepEqual([hoy.ficha.fecha, hoy.ficha.desplazada, hoy.ficha.anterior, hoy.ficha.siguiente], ['2026-11-06', true, '2026-11-04', null]);
  const otro = await pedir({ id: 'euroliga:resultados', fecha: '2026-11-04' });
  assert.equal(otro.ficha.partidos.length > 0, true);
  // E2027 aún vacía cierra el siguiente; el otro día no repite la temporada. El 6 aún
  // tiene un partido sin acabar: su jornada se pide aparte.
  assert.equal(peticiones.length, 3);
  // Fuera de temporada: el anterior es la final de la previa y el siguiente, el estreno.
  const julio = await pedir({ id: 'euroliga:resultados', fecha: '2026-07-15' });
  assert.deepEqual([julio.estado, julio.ficha.anterior, julio.ficha.siguiente], ['vacio', '2026-05-24', '2026-09-24']);
  assert.deepEqual(peticiones.map(u => u.split('/seasons/')[1]), ['E2026/games', 'E2027/games', 'E2026/games?roundNumber=10', 'E2025/games']);
  // La caché de origen guarda solo lo que se lee.
  const guardada = await cache.get('https://voceiro.invalid/consulta/origen-euroliga/v2/E2026').clone().json();
  assert.deepEqual(Object.keys(guardada.datos.data[0]).sort(), ['gameCode', 'identifier', 'local', 'played', 'road', 'round', 'season', 'utcDate']);
});

test('con ID manda el ID: texto no cambia la atribución y espn:partido no llega a Euroliga', async () => {
  const peticiones = [];
  const consultar = crearConsultas({ ahora: () => 0, presupuesto: crearPresupuesto({ ahora: () => 0, dormir: async () => {} }),
    abrirCache: async () => ({ match: async () => undefined, put: async () => {} }),
    fetch: async url => { peticiones.push(url); return Response.json({}); } });
  const pedir = async parametros => consultar(new URL(`https://voceiro.test/consulta/ficha?${new URLSearchParams(parametros)}`));
  const autor = await (await pedir({ id: 'openlibrary:OL1394865A', texto: 'euroliga' })).json();
  assert.equal(autor.fuente, 'Open Library');
  assert.notEqual(autor.licencia, null);
  peticiones.length = 0;
  assert.equal((await pedir({ id: 'espn:partido/euroliga/1' })).status, 400);
  assert.equal(peticiones.length, 0);
});

test('un día con partidos por acabar pide solo su jornada; lo acabado y lo futuro salen de la temporada guardada', async () => {
  let tiempo = Date.parse('2026-11-05T11:00:00Z');
  const peticiones = [], cache = new Map(), consultar = crearConsultas({ ahora: () => tiempo,
    presupuesto: crearPresupuesto({ ahora: () => tiempo, dormir: async ms => { tiempo += ms; } }),
    abrirCache: async () => ({ match: async req => cache.get(req.url)?.clone(), put: async (req, r) => cache.set(req.url, r) }),
    fetch: async url => { peticiones.push(url.split('/seasons/')[1]);
      if (!url.includes('roundNumber')) return Response.json(url.includes('/E2026/') ? listado() : { data: [], total: 0 });
      const jugado = listado().data.find(j => j.gameCode === 97);
      Object.assign(jugado, { played: true }); jugado.local.score = 80; jugado.road.score = 70;
      return Response.json({ data: [jugado], total: 1 }); } });
  const pedir = async fecha => (await consultar(new URL(`https://voceiro.test/consulta/ficha?id=euroliga:resultados&fecha=${fecha}`))).json();
  const futuro = await pedir('2026-11-06');
  assert.equal(futuro.ficha.partidos[0].estado, 'programado');
  tiempo = Date.parse('2026-11-06T16:55:00Z');
  peticiones.length = 0;
  const hoy = await pedir('2026-11-06');
  assert.deepEqual(peticiones, ['E2026/games', 'E2027/games', 'E2026/games?roundNumber=10']);
  assert.deepEqual(hoy.ficha.partidos[0].marcador, { local: '80', visitante: '70' });
  tiempo += 3600e3; peticiones.length = 0;
  await pedir('2026-11-06');
  assert.deepEqual(peticiones, ['E2026/games?roundNumber=10']);
  await pedir('2026-11-04');
  assert.equal(peticiones.length, 1);
});

test('Eurocup: misma API con su letra, su atribución y su ficha', async () => {
  const juego = { ...muestra('euroliga-juego-E2026-1'), season: { code: 'U2026' }, identifier: 'U2026_1' };
  const peticiones = [], consultar = crearConsultas({ ahora: () => Date.parse('2026-09-25T11:00:00Z'),
    presupuesto: crearPresupuesto({ ahora: () => 0, dormir: async () => {} }), abrirCache: async () => ({ match: async () => undefined, put: async () => {} }),
    fetch: async url => { peticiones.push(url.split('/competitions/')[1]); return Response.json(url.endsWith('/games/1') ? juego : { data: [juego], total: 1 }); } });
  const pedir = async id => (await consultar(new URL(`https://voceiro.test/consulta/ficha?id=${id}`))).json();
  const lista = await pedir('eurocup:resultados');
  assert.deepEqual([lista.ficha.competicion, lista.ficha.partidos[0].id], ['eurocup', 'euroliga:partido/U2026/1']);
  assert.match(lista.enlace, /\/eurocup\/$/);
  assert.equal(peticiones[0], 'U/seasons/U2026/games');
  const partido = await pedir('euroliga:partido/U2026/1');
  assert.deepEqual([partido.tipo, partido.ficha.competicion], ['partido', 'eurocup']);
  assert.equal((await consultar(new URL('https://voceiro.test/consulta/ficha?id=euroliga:partido/X2026/1'))).status, 400);
});
