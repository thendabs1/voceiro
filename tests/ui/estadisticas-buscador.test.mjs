import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const c = { TextEncoder };
runInNewContext(readFileSync(new URL('../../front/app/14-estadisticas-buscador.js', import.meta.url), 'utf8')
  + '\nthis.api = { estClave, estTrozo, estBuscar, estPuntos, estDiasComunes, estTotal, estMediosPalabra, estSugerir, estContenidas, estTitularesPalabra };', c);
const { estClave, estTrozo, estBuscar, estPuntos, estDiasComunes, estTotal, estMediosPalabra, estSugerir, estContenidas, estTitularesPalabra } = c.api;
const copia = v => JSON.parse(JSON.stringify(v));
const indice = { trozos: { indice: 256 }, gramaticales: ['para', 'las'] };
// Un índice de mentira: cada clave, en el trozo que le toca.
function con({ p = {}, a = {}, r = {} }){
  const trozos = new Map();
  for (const [mapa, claves] of Object.entries({ p, a, r })) for (const [k, v] of Object.entries(claves)){
    const n = estTrozo(k, 256);
    if (!trozos.has(n)) trozos.set(n, { p: {}, a: {}, r: {} });
    trozos.get(n)[mapa][k] = v;
  }
  return n => ({ datos: trozos.get(n) || { p: {}, a: {}, r: {} } });
}
const estado = (k, mapas) => estBuscar(k, indice, con(mapas)).estado;

test('la clave no distingue mayúsculas, tildes ni el artículo elidido; la ñ y la ç se quedan', () => {
  for (const [texto, clave] of [['Vivienda', 'vivienda'], ['  INMIGRACIÓN ', 'inmigracion'], ['Azaña', 'azaña'], ['Barça', 'barça'], ['l’Hospital', 'hospital'],
    ['Inteligencia   artificial!', 'inteligencia artificial'], ['pingüino', 'pinguino'], ['Grande-Marlaska', 'grande marlaska'], ['F-35', 'f-35'], ['2026-27', '2026-27'], ['¿?', '']])
    assert.equal(estClave(texto), clave, texto);
});

test('el trozo es el del contrato', () => {
  for (const [k, n] of [['vivienda', 21], ['inteligencia artificial', 85], ['españa', 169]]) assert.equal(estTrozo(k, 256), n);
});

test('no salir, salir poco y no saberlo son respuestas distintas', () => {
  const mapas = { p: { camion: { n: 9 } }, a: { camiones: 'camion', siglas: 'perdida', pocas: 'poca' }, r: { rara: 2, poca: 1 } };
  assert.equal(estado('camion', mapas), 'ficha');
  assert.equal(estBuscar('camiones', indice, con(mapas)).clave, 'camion');
  assert.deepEqual(copia([estBuscar('rara', indice, con(mapas)), estBuscar('pocas', indice, con(mapas))].map(x => [x.estado, x.n])), [['pocos', 2], ['pocos', 1]]);
  assert.equal(estado('xyzzy', mapas), 'cero');
  assert.equal(estado('para', mapas), 'corriente');
  assert.equal(estado('camion azul', mapas), 'expresion');
  assert.equal(estado('12', mapas), 'numero'); assert.equal(estado('112', mapas), 'cero');
  // La otra clave no está en su trozo: los dos son de noches distintas.
  assert.equal(estado('siglas', mapas), 'sin-dato');
  assert.equal(estado('bucle', { a: { bucle: 'bucle' } }), 'sin-dato');
});

test('lo que hereda todo objeto no es una palabra encontrada', () => {
  for (const k of ['constructor', 'valueof', '__proto__']) assert.equal(estado(k, {}), 'cero', k);
});

test('un trozo que falta no es un cero, y dice cuáles hay que pedir', () => {
  assert.deepEqual(copia(estBuscar('vivienda', indice, () => undefined)), { estado: 'cargando', trozos: [21] });
  assert.equal(estBuscar('vivienda', indice, () => ({ error: true })).estado, 'error');
  assert.equal(estBuscar('vivienda', indice, () => ({ datos: null })).estado, 'error');
  const mapas = con({ a: { camiones: 'camion' } }), n = estTrozo('camiones', 256);
  const x = estBuscar('camiones', indice, i => i === n ? mapas(i) : undefined);
  assert.deepEqual(copia([x.estado, x.trozos]), ['cargando', [n, estTrozo('camion', 256)]]);
});

test('la curva va por mil titulares de su día y su fichero; un día sin leer no es un cero', () => {
  const trozo = { hasta: '2027-01-02', titulares_dia: [500, 1000, null, 2000] };
  const x = estPuntos({ s: [5, 0, null, 3], m: [2, 0, null, 1] }, trozo);
  assert.deepEqual(copia(x.map(p => [p.fecha, p.n, p.mil])), [['2026-12-30', 5, 10], ['2026-12-31', 0, 0], ['2027-01-01', null, null], ['2027-01-02', 3, 1.5]]);
  const otra = estPuntos({ s: [1, 2, 3, 4], m: [1, 1, 1, 1] }, { hasta: '2027-01-01', titulares_dia: [1000, 1000, 1000, 1000] });
  assert.deepEqual(copia(estDiasComunes([x, otra]).map(s => s.map(p => p.fecha))), Array(2).fill(['2026-12-30', '2026-12-31', '2027-01-01']));
  assert.equal(estDiasComunes([x, otra])[1][0].n, 2);
});

test('los medios, por mil titulares suyos; con pocos titulares van detrás y sin esa cifra', () => {
  const trozo = { medios: ['a.es', 'b.es', 'c.es'], titulares_medio: [1000, 5000, 20] };
  assert.equal(estTotal(trozo), 6020);
  assert.deepEqual(copia(estMediosPalabra({ d: [2, 3, 0, 1, 10, 4, 0, 5, 1] }, trozo)), [{ d: 'a.es', n: 5, mil: 5 }, { d: 'b.es', n: 10, mil: 2 }, { d: 'c.es', n: 3, mil: null }]);
});

test('las sugerencias: lo escrito primero, después los temas del día y el resto; un plural lleva a su singular', () => {
  const palabras = [['año', 'años', 90], ['vivienda', 'vivienda', 50], ['vino', 'vino', 40], ['vivienda protegida', 'viviendas protegidas', 20], ['alquiler de vivienda', 'alquiler de vivienda', 10]];
  const temas = [{ id: 't1', claves: ['cuba'], nombre: ['Cuba'] }, { id: 't2', claves: ['ley de vivienda'], nombre: ['Ley de vivienda'] }, { id: 't3', claves: ['x'], nombre: ['Viviéndalo'] }];
  const ver = q => copia(estSugerir(q, palabras, temas)).map(x => x.tema?.id || `${x.k}:${x.n ?? '?'}`);
  assert.deepEqual(ver('Vivienda'), ['vivienda:50', 't2', 't3', 'vivienda protegida:20', 'alquiler de vivienda:10']);
  assert.deepEqual(ver('viviendas'), ['viviendas:?', 'vivienda:50', 'vivienda protegida:20']);
  assert.deepEqual(ver('años'), ['años:?']);
  assert.deepEqual(ver('viv'), ['viv:?', 't2', 't3', 'vivienda:50', 'vivienda protegida:20', 'alquiler de vivienda:10']);
  assert.deepEqual(ver('ienda'), ['ienda:?']);
  assert.deepEqual(ver('  '), []); assert.deepEqual(copia(estSugerir('rara')), [{ k: 'rara', t: 'rara' }]);
});

test('los titulares salen de sus posiciones, y la lista es la misma mientras lo sea el fichero', () => {
  const datos = { medios: ['a.es'], t: [[0, 'Uno', 'https://a.es/1', '2026-12-30', '10:00', 2]], p: { cuba: [0] } };
  assert.deepEqual(copia(estTitularesPalabra('cuba', datos)), [{ d: 'a.es', t: 'Uno', u: 'https://a.es/1', f: '2026-12-30', h: '10:00' }]);
  assert.equal(estTitularesPalabra('cuba', datos), estTitularesPalabra('cuba', datos));
  assert.equal(estTitularesPalabra('constructor', datos), null);
});

test('el recorte conserva «saben ganar»', () => {
  const sobran = (...lista) => estContenidas(lista.map(([k, n]) => ({ k, n })));
  assert.equal(sobran(['saben ganar', 15], ['perder y no saben ganar', 13]).has('saben ganar'), false);
});

test('el recorte conserva «pide 56 años»', () => {
  const sobran = (...lista) => estContenidas(lista.map(([k, n]) => ({ k, n })));
  assert.equal(sobran(['pide 56 año', 82], ['pide 56 año y medio', 68], ['fiscalia pide 56 año', 76]).has('pide 56 año'), false);
  assert.equal(sobran(['pide 56 año', 82], ['pide 56 año y medio', 82]).has('pide 56 año'), false);
  assert.equal(sobran(['pide años', 82], ['pide 56 años', 82]).has('pide años'), false);
});

test('el recorte sí quita la que se queda partida en su cifra', () => {
  const sobran = (...lista) => [...estContenidas(lista.map(([k, n]) => ({ k, n })))];
  assert.deepEqual(sobran(['condena a 12', 117], ['condena a 12 año', 116]), ['condena a 12']);
  assert.deepEqual(sobran(['lunes 28', 127], ['lunes 28 de diciembre', 117]), ['lunes 28']);
  assert.deepEqual(sobran(['navidad 2026', 1880], ['loteria de navidad 2026', 1613]), []);
});

test('sobra la expresión que va dentro de otra más larga con casi todos sus titulares, si esa se enseña', () => {
  const sobran = (...lista) => [...estContenidas(lista.map(([k, n]) => ({ k, n })))];
  assert.deepEqual(sobran(['azaña en montauban', 27], ['manuel azaña en montauban', 26], ['azaña', 27], ['manuel azaña', 60]), ['azaña en montauban']);
  assert.deepEqual(sobran(['nuñez feijoo', 151], ['alberto nuñez feijoo', 104]), []);
  // No seguida, en el mismo orden y sin tener la larga más titulares.
  assert.deepEqual(sobran(['tumba de azaña', 28], ['tumba de manuel azaña', 26]), ['tumba de azaña']);
  assert.deepEqual(sobran(['ataque a cuba', 311], ['ataque de eeuu a cuba', 422], ['azaña de tumba', 26]), []);
  // Justo el 80 %, y por palabras enteras.
  assert.deepEqual(sobran(['a b', 100], ['a b c', 80]), ['a b']); assert.deepEqual(sobran(['a b', 100], ['a b c', 79]), []); assert.deepEqual(sobran(['a b', 9], ['aa b c', 9], ['a bb', 9]), []);
  // La mediana ya sobra por la larga: la corta solo si la larga también la cubre.
  assert.deepEqual(sobran(['a b', 100], ['a b c', 80], ['a b c d', 64]), ['a b c']);
  assert.deepEqual(sobran(['a b', undefined], ['a b c', 9]), []);
  const palabras = [['unidos a cuba', 'Unidos a Cuba', 188], ['estados unidos a cuba', 'Estados Unidos a Cuba', 188]], claves = q => copia(estSugerir(q, palabras)).map(x => x.k);
  assert.deepEqual(claves('unidos'), ['unidos', 'estados unidos a cuba']);
  assert.deepEqual(copia(estSugerir('Unidos a Cuba', palabras))[0], { ...copia(estSugerir('Unidos a Cuba', palabras))[0], k: 'unidos a cuba', n: 188 });
});

test('un día sin titulares de nadie es «sin datos», aunque la serie traiga un cero', () => {
  const x = estPuntos({ s: [0, 0, 0], m: [0, 0, 0] }, { hasta: '2026-12-31', titulares_dia: [0, null, 9] });
  assert.deepEqual(copia(x.map(p => [p.n, p.medios, p.mil])), [[null, null, null], [null, null, null], [0, 0, 0]]);
});

test('lo escrito va primero con su clave, aunque otra más usada se enseñe igual', () => {
  const claves = (q, ...palabras) => copia(estSugerir(q, palabras)).map(x => x.k);
  assert.deepEqual(claves('ganas', ['gana', 'ganas', 100], ['ganas', 'ganas', 20]), ['ganas', 'gana']);
  // Sin la suya en la lista, no se supone que sea la otra ni sale dos veces igual.
  assert.deepEqual(copia(estSugerir('Elecciones', [['eleccion', 'elecciones', 90], ['eleccion general', 'elecciones generales', 30]])), [{ k: 'elecciones', t: 'Elecciones' }, copia(estSugerir('Elecciones', [['eleccion general', 'elecciones generales', 30]]))[1]]);
});
