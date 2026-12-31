// Comparar medios y ver por comunidad (shared/estadisticas/). Los datos son
// recortes de los `palabras*.json` calculados con los titulares del 9 al
// 30/12/2026: los ficheros de cinco medios, con unas pocas palabras, y las
// fichas de unas pocas palabras, con la prensa regional.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { margen, porMil, ventaja } from '../../shared/estadisticas/numeros.js';
import { palabrasPropias, repartoHoras, repartoSecciones, titularesPorDia } from '../../shared/estadisticas/comparar.js';
import { comunidadDe, idiomasSinPalabra, palabraPorComunidad, recuentosDe } from '../../shared/estadisticas/comunidades.js';
import { variantesDe } from '../../shared/estadisticas/variantes.js';

const cerca = (a, b, e = .05) => assert.ok(Math.abs(a - b) <= e, `${a} no es ${b}`);
const lee = f => JSON.parse(readFileSync(new URL(`datos/${f}`, import.meta.url)));
const MEDIOS = Object.fromEntries(lee('estadisticas-medios.json').map(m => [m.dominio, m]));
const elegir = (...ds) => ds.map(d => MEDIOS[d]);
const claves = lista => lista.map(x => x.clave);

// ─── Números ───

test('por mil y su margen; sin titulares no hay cifra', () => {
  assert.equal(porMil(3, 0), null);
  assert.equal(margen(0, 0), null);
  const [a, b] = margen(46, 1463);
  cerca(a, 24.8); cerca(b, 39.9);
});

test('ventaja compara proporciones, no volumen', () => {
  cerca(ventaja(10, 1000, 100, 10000), 0, .2);
  assert.ok(ventaja(30, 1000, 100, 10000) > 4);
  assert.ok(ventaja(3, 1000, 10, 10000) < 2.5);   // pocos casos no convencen
  cerca(ventaja(100, 100, 50, 100), 3.7, .01);    // el error es de las cuatro casillas
  assert.equal(ventaja(0, 0, 0, 100), null);
  assert.equal(ventaja(0, 100, 0, 0), null);
});

// ─── Comparar medios ───

test('el ritmo compara cada medio consigo mismo, en los días comunes', () => {
  const series = [[10, 20, null, 30], [100, 300, 200, 200]];
  const r = titularesPorDia(series);
  assert.deepEqual(r.comunes, [0, 1, 3]);
  assert.equal(r.medios[0].media, 20);
  assert.equal(r.medios[1].media, 200);
  assert.deepEqual(r.medios[0].ritmo, [50, 100, null, 150]);   // el hueco sigue siéndolo
  assert.deepEqual(r.medios[1].ritmo, [50, 150, 100, 100]);
});

test('un día a cero cuenta y un medio sin ningún día no se inventa', () => {
  assert.deepEqual(titularesPorDia([[0, 20], [10, 10]]).medios[0].ritmo, [0, 200]);
  const r = titularesPorDia([[null, null], [10, 10]]);
  assert.deepEqual(r.comunes, []);
  assert.deepEqual(r.medios[0], { media: null, ritmo: null });
  // Media cero en los días comunes: no hay proporción, y no por eso falta el dato.
  assert.deepEqual(titularesPorDia([[0, 0, 20], [10, 10, null]]).medios[0], { media: 0, ritmo: null });
  assert.deepEqual(titularesPorDia([]), { comunes: [], medios: [] });
});

test('horas: en % de los que tienen hora; sin hora no hay reparto', () => {
  const h = Array(24).fill(0); h[8] = 150; h[20] = 50;
  const r = repartoHoras(h);
  assert.equal(r.horas[8], 75);
  assert.equal(r.horas[3], 0);
  assert.equal(repartoHoras(Array(24).fill(0)).estado, 'sin_datos');
  assert.equal(repartoHoras(null).horas, null);
  assert.equal(repartoHoras(h.map(n => n / 10)).estado, 'pocos');
});

test('secciones: nombres distintos, y lo que falta no es cero si no están todas', () => {
  const r = repartoSecciones(elegir('elpais.com', 'farodevigo.es', 'ceutaactualidad.com'));
  assert.deepEqual(r.estados, ['ok', 'ok', 'pocos']);
  const fila = s => r.filas.find(f => f.seccion === s).medios;
  cerca(fila('espana')[0].pct, 100 * 721 / 2688);
  cerca(fila('internacional')[1].pct, 100 * 345 / 5571);      // allí es «mundo»
  assert.equal(fila('gran-vigo')[0].pct, undefined);
  cerca(fila('gran-vigo')[0].hasta, 100 * 2 / 2688);          // la menor de las que trae
  assert.equal(fila('espana')[2], null);
  const completo = repartoSecciones(elegir('vilaweb.cat', 'elpais.com'));
  assert.deepEqual(completo.filas.find(f => f.seccion === 'economia').medios[0], { pct: 0 });
});

test('palabras de un medio frente a otro: por mil titulares de cada uno', () => {
  const r = palabrasPropias(elegir('elpais.com', 'abc.es'));
  const cuba = r.medios['elpais.com'].find(x => x.clave === 'cuba');
  assert.deepEqual([cuba.texto, cuba.n, cuba.otros[0].n], ['Cuba', 91, 60]);
  cerca(cuba.porMil, 33.85); cerca(cuba.otros[0].porMil, 7.65);
  assert.ok(!claves(r.medios['abc.es']).includes('feijoo'));  // 105 frente a 82, pero sale menos
  assert.ok(claves(r.medios['abc.es']).includes('sevilla'));
});

test('lo que un medio no trae es «menos de», no cero', () => {
  const r = palabrasPropias(elegir('farodevigo.es', 'elpais.com'));
  const moaña = r.medios['farodevigo.es'].find(x => x.clave === 'moaña');
  assert.equal(moaña.otros[0].n, 0);
  cerca(moaña.otros[0].menosDe, 1000 * 2 / 2688, .001);
  assert.ok(!('menosDe' in r.medios['farodevigo.es'].find(x => x.clave === 'vivienda').otros[0]));
  // Con un corte más alto, faltar ya no da ventaja.
  const [faro, pais] = elegir('farodevigo.es', 'elpais.com');
  assert.ok(!claves(palabrasPropias([faro, { ...pais, minimo: 40 }]).medios['farodevigo.es']).includes('moaña'));
});

test('se sabe qué parte llevaba también otro medio', () => {
  const r = palabrasPropias(elegir('farodevigo.es', 'elpais.com'));
  const vivienda = r.medios['farodevigo.es'].find(x => x.clave === 'vivienda');
  cerca(vivienda.compartida, 55 / 108, .001);
});

test('con tres medios hay que ganar a cada uno', () => {
  const r = palabrasPropias(elegir('elpais.com', 'abc.es', 'farodevigo.es'));
  assert.equal(r.medios['elpais.com'][0].otros.length, 2);
  // Vivienda: el Faro (19 por mil) saca ventaja a El País (10), pero no a ABC (14).
  assert.ok(!claves(r.medios['farodevigo.es']).includes('vivienda'));
});

test('entre idiomas distintos, solo nombres propios', () => {
  const r = palabrasPropias(elegir('vilaweb.cat', 'elpais.com'));
  assert.equal(r.soloNombres, true);
  assert.deepEqual(claves(r.medios['vilaweb.cat']), ['puigdemont', 'parlament']);   // «desembre», no
  assert.equal(palabrasPropias(elegir('elpais.com', 'abc.es')).soloNombres, false);
});

test('un medio con pocos titulares no entra, y uno repetido no compite consigo mismo', () => {
  const r = palabrasPropias(elegir('elpais.com', 'ceutaactualidad.com'));
  assert.equal(r.estado, 'pocos');
  assert.deepEqual(r.estados, { 'elpais.com': 'ok', 'ceutaactualidad.com': 'pocos' });
  assert.equal(palabrasPropias(elegir('elpais.com', 'elpais.com')).estado, 'pocos');
  assert.deepEqual(palabrasPropias(elegir('elpais.com', 'elpais.com', 'abc.es')), palabrasPropias(elegir('elpais.com', 'abc.es')));
});

test('lo que Python marca como que no dice nada no sale', () => {
  const con = dice => claves(palabrasPropias([{ ...MEDIOS['elpais.com'], palabras: MEDIOS['elpais.com'].palabras.map(x => [...x.slice(0, 5), x[0] === 'cuba' ? dice : 1]) },
    MEDIOS['abc.es']]).medios['elpais.com']);
  assert.ok(con(1).includes('cuba'));
  assert.ok(!con(0).includes('cuba'));
});

test('de una expresión y sus palabras queda lo que se entiende', () => {
  // «Sevilla» sale 599 veces en ABC y «Sevilla FC», 141: menos de la mitad.
  const suyas = palabras => claves(palabrasPropias([{ ...MEDIOS['abc.es'], palabras }, MEDIOS['elpais.com']]).medios['abc.es']);
  const filas = MEDIOS['abc.es'].palabras;
  assert.deepEqual(suyas(filas).filter(k => k.startsWith('sevilla')), ['sevilla']);
  assert.deepEqual(suyas(filas.map(x => x[0] === 'sevilla' ? [x[0], x[1], 200, ...x.slice(3)] : x)).filter(k => k.startsWith('sevilla')), ['sevilla fc']);
});

// ─── Por comunidad ───

const COM = lee('estadisticas-comunidades.json');
const fichasDe = (...ks) => ks.map(clave => ({ clave, ficha: COM.p[clave], trozo: COM.trozo }));
const porComunidad = (cs, ...ks) => palabraPorComunidad(recuentosDe(fichasDe(...ks)), COM.medios, COM.comunidades, cs);
const VIVIENDA = ['vivienda', 'habitatge', 'vivenda', 'etxebizitza', 'etxebizitzak', 'etxebizitzaren'];
const fila = (r, c) => r.filas.find(f => f.comunidad === c);

test('la comunidad sale de la ficha del medio', () => {
  assert.equal(comunidadDe({ g: 'Regional · País Vasco' }), 'País Vasco');
  assert.equal(comunidadDe({ g: 'Nacional' }), null);
  assert.equal(comunidadDe(undefined), null);
});

test('la cifra de una comunidad, con su margen y las variantes de cada idioma', () => {
  const r = porComunidad(variantesDe('vivienda'), ...VIVIENDA);
  const madrid = fila(r, 'Madrid');
  assert.deepEqual([madrid.estado, madrid.n, madrid.titulares], ['ok', 46, 1463]);
  cerca(madrid.porMil, 31.4); cerca(madrid.margen[0], 24.8); cerca(madrid.margen[1], 39.9);
  assert.deepEqual([fila(r, 'Asturias').n, fila(r, 'Asturias').titulares], [138, 11223]);
  assert.equal(fila(r, 'Cataluña').estado, 'ok');
  assert.equal(r.n, r.filas.reduce((n, f) => n + f.n, 0));   // el conjunto, con las que no dan cifra
  cerca(r.media, 14.9);
});

test('pocos titulares o un solo medio: sin cifra y al final', () => {
  const r = porComunidad(['feijoo'], 'feijoo');
  assert.deepEqual(r.filas.slice(-4).map(f => [f.comunidad, f.estado, f.porMil, f.margen]), [
    ['Cantabria', 'un_medio', null, null], ['Ceuta', 'pocos', null, null],
    ['La Rioja', 'un_medio', null, null], ['Melilla', 'pocos', null, null]]);
});

test('sin titulares esa comunidad no tiene datos, y no es un cero', () => {
  const { Melilla, ...comunidades } = COM.comunidades;
  const r = palabraPorComunidad(recuentosDe(fichasDe('feijoo')), { ...COM.medios, 'nuevo.es': { g: 'Regional · Narnia', l: 'es' } }, comunidades, ['feijoo']);
  for (const c of ['Melilla', 'Narnia']) assert.equal(fila(r, c).estado, 'sin_datos', c);
});

test('sin traducción, el idioma que falta no cuenta', () => {
  const recuentos = recuentosDe(fichasDe('vivienda'));
  assert.deepEqual(idiomasSinPalabra(recuentos, COM.medios, ['vivienda']).sort(), ['ca', 'eu', 'gl']);
  assert.deepEqual(idiomasSinPalabra(recuentosDe(fichasDe('feijoo')), COM.medios, ['feijoo']), []);
  const r = porComunidad({ es: ['vivienda'] }, 'vivienda');
  assert.deepEqual([fila(r, 'Cataluña').estado, fila(r, 'Cataluña').porMil, fila(r, 'Cataluña').sinIdioma], ['idioma', null, ['ca']]);
  // En Galicia se publica más en castellano: hay cifra, sin la prensa en gallego.
  assert.deepEqual([fila(r, 'Galicia').estado, fila(r, 'Galicia').titulares, fila(r, 'Galicia').sinIdioma], ['ok', 29118, ['gl']]);
  assert.equal(fila(r, 'La Rioja').estado, 'un_medio');
});

test('una palabra que sale poco no distingue comunidades', () => {
  const r = porComunidad(['percebe'], 'percebe');
  assert.equal(r.n, 23);   // de 31: los otros, en prensa nacional
  assert.ok(r.filas.every(f => f.porMil === null));
  assert.equal(fila(r, 'Galicia').estado, 'pocos_casos');
  assert.equal(fila(r, 'Ceuta').estado, 'pocos');
});

test('se mira lo esperado: no salir donde tocaría es un cero', () => {
  const recuentos = recuentosDe(fichasDe('feijoo'));
  for (const [d, x] of Object.entries(COM.medios)) if (comunidadDe(x) === 'Aragón') delete recuentos.claves.feijoo[d];
  assert.equal(fila(palabraPorComunidad(recuentos, COM.medios, COM.comunidades, ['feijoo']), 'Aragón').porMil, 0);
});

test('se dice qué medio decide la cifra', () => {
  const r = porComunidad(variantesDe('vivienda'), ...VIVIENDA);
  assert.equal(fila(r, 'Extremadura').decide.dominio, 'elperiodicoextremadura.com');
  cerca(fila(r, 'Extremadura').decide.sinEl, 10.5);
  assert.equal(fila(r, 'Galicia').decide, null);
});

test('fichas de noches distintas no se suman', () => {
  const [a, b] = fichasDe('vivienda', 'habitatge');
  assert.equal(recuentosDe([a, { ...b, trozo: { ...b.trozo, generado: '2027-01-01T04:00:00+01:00' } }]), null);
  assert.equal(recuentosDe([]), null);
});

// ─── Variantes ───

test('variantes: de cualquier idioma a la misma fila', () => {
  const v = variantesDe('habitatge');
  assert.equal(v, variantesDe('vivienda'));
  assert.equal(v, variantesDe('etxebizitzaren'));
  // La prensa en castellano también titula en la otra lengua: cuentan todas.
  for (const l of ['es', 'ca', 'gl', 'eu']) assert.deepEqual(v[l], VIVIENDA);
  assert.equal(variantesDe('feijoo'), null);
  assert.equal(variantesDe('constructor'), null);
});

test('una forma que en otra lengua es otra cosa solo cuenta en la suya', () => {
  const vino = variantesDe('vino');
  assert.deepEqual(vino, { es: ['vino'], ca: ['vino', 'vi', 'vins'], gl: ['vino'], eu: ['vino', 'ardoa'] });
  for (const p of ['nadal', 'vi', 'dona', 'seca']) assert.equal(variantesDe(p), null, p);
  assert.ok(!variantesDe('juez').es.includes('juicio'));   // una fila, una cosa
});
