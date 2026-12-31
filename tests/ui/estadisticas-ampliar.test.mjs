// Comparar medios y ver por comunidad (shared/estadisticas/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { casosDe, margen, parteCompartida, porMil, sinRepetir, titularesDe, ventaja } from '../../shared/estadisticas/numeros.js';
import { diasComunes, palabrasPropias, repartoHoras, repartoSecciones, titularesPorDia } from '../../shared/estadisticas/comparar.js';
import { comunidadDe, comunidades, idiomasSinPalabra, palabraPorComunidad, propiasDeComunidad } from '../../shared/estadisticas/comunidades.js';
import { clavesDe, variantesDe } from '../../shared/estadisticas/variantes.js';
import { esLugar, lugaresDe } from '../../shared/estadisticas/lugares.js';

const cerca = (a, b, e = .05) => assert.ok(Math.abs(a - b) <= e, `${a} no es ${b}`);
const reg = (c, l = 'es') => ({ g: `Regional · ${c}`, l });

// ─── Números ───

test('un medio sin datos no es un medio con cero', () => {
  const r = { titulares: { 'a.es': 100, 'b.es': null, 'c.es': 0 }, claves: {} };
  assert.equal(titularesDe(r, 'a.es'), 100);
  for (const d of ['b.es', 'c.es', 'z.es', 'constructor']) assert.equal(titularesDe(r, d), null);
  assert.equal(porMil(3, 0), null);
  assert.equal(margen(0, 0), null);
});

test('lo que no se guardó es «menos de», no cero', () => {
  const r = { titulares: { 'a.es': 1000 }, claves: { luz: {} }, minimo: 3 };
  assert.deepEqual(casosDe(r, ['luz'], 'a.es'), { n: 0, hasta: 2 });
  assert.deepEqual(casosDe({ ...r, minimo: 1 }, ['luz'], 'a.es'), { n: 0, hasta: 0 });
  assert.deepEqual(casosDe(r, ['constructor'], 'a.es'), { n: 0, hasta: 2 });
});

test('las variantes se suman sin pasar de los titulares del medio', () => {
  const r = { titulares: { 'a.es': 5 }, claves: { casa: { 'a.es': 4 }, casas: { 'a.es': 3 } } };
  assert.equal(casosDe(r, ['casa', 'casas'], 'a.es').n, 5);
});

test('se sabe qué parte de una palabra es compartida, o que no se sabe', () => {
  const r = { titulares: { 'a.es': 2688 }, claves: { vivienda: { 'a.es': 28 } }, copias: { vivienda: { 'a.es': 14 } }, minimo: 3 };
  assert.equal(parteCompartida(r, ['vivienda'], 'a.es'), .5);
  assert.equal(parteCompartida({ ...r, copias: {} }, ['vivienda'], 'a.es'), 0);
  assert.equal(parteCompartida({ ...r, copias: undefined }, ['vivienda'], 'a.es'), null);
  assert.equal(parteCompartida(r, ['nada'], 'a.es'), null);
});

test('ventaja compara proporciones, no volumen', () => {
  cerca(ventaja(10, 1000, 100, 10000), 0, .2);
  assert.ok(ventaja(30, 1000, 100, 10000) > 4);
  assert.ok(ventaja(3, 1000, 10, 10000) < 2.5);   // pocos casos no convencen
  cerca(ventaja(100, 100, 50, 100), 3.7, .01);    // el error es de las cuatro casillas
  assert.equal(ventaja(0, 0, 0, 100), null);
  assert.equal(ventaja(0, 100, 0, 0), null);
});

test('de una expresión y sus palabras queda lo que se entiende', () => {
  const lista = [{ clave: 'real', n: 40 }, { clave: 'real zaragoza', n: 30 }, { clave: 'zaragoza', n: 200 }, { clave: 'pilar', n: 9 }];
  assert.deepEqual(sinRepetir(lista, 9).map(x => x.clave), ['real zaragoza', 'pilar']);
  assert.equal(sinRepetir(lista, 1).length, 1);
});

// ─── Comparar medios ───

test('el ritmo compara cada medio consigo mismo, en los días comunes', () => {
  const series = [[10, 20, null, 30], [100, 300, 200, 200]];
  assert.deepEqual(diasComunes(series), [0, 1, 3]);
  const r = titularesPorDia(series);
  assert.equal(r.medios[0].media, 20);
  assert.equal(r.medios[1].media, 200);
  assert.deepEqual(r.medios[0].ritmo, [50, 100, null, 150]);   // el hueco sigue siéndolo
  assert.deepEqual(r.medios[1].ritmo, [50, 150, 100, 100]);
});

test('un día a cero cuenta y un medio sin ningún día no se inventa', () => {
  assert.deepEqual(titularesPorDia([[0, 20], [10, 10]]).medios[0].ritmo, [0, 200]);
  const r = titularesPorDia([[null, null], [10, 10]]);
  assert.deepEqual(r.comunes, []);
  assert.deepEqual(r.medios[0], { media: null, ritmo: [null, null] });
  assert.deepEqual(diasComunes([]), []);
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

test('secciones: totales distintos, nombres distintos y lo que falta no es cero', () => {
  const r = repartoSecciones([
    { titulares: 1000, secciones: { espana: 300, mundo: 100, cultura: 50 } },
    { titulares: 100, secciones: { nacional: 30, internacional: 20 } },
    { titulares: 400, secciones: { es: 400 } },
    { titulares: 20, secciones: { espana: 20 } },
  ]);
  assert.deepEqual(r.estados, ['ok', 'ok', 'sin_datos', 'pocos']);
  const fila = s => r.filas.find(f => f.seccion === s).medios;
  assert.deepEqual(fila('espana'), [{ pct: 30 }, { pct: 30 }, null, null]);
  assert.deepEqual(fila('internacional'), [{ pct: 10 }, { pct: 20 }, null, null]);
  assert.deepEqual(fila('cultura')[1], { hasta: 20 });   // otra con 20 pudo quedarse fuera
  const c = repartoSecciones([{ titulares: 100, secciones: { espana: 30 }, completas: true }, { titulares: 100, secciones: { cultura: 9 } }]);
  assert.deepEqual(c.filas.find(f => f.seccion === 'cultura').medios, [{ pct: 0 }, { pct: 9 }]);
  assert.equal(r.filas[0].seccion, 'espana');
});

const dos = (claves, extra = {}) => ({ titulares: { 'gr.es': 8000, 'pq.es': 800, 'ot.es': 2000 }, claves, ...extra });
const cast = { 'gr.es': { l: 'es' }, 'pq.es': { l: 'es' }, 'ot.es': { l: 'es' } };

test('palabras propias: gana la proporción, no el tamaño', () => {
  const r = palabrasPropias(dos({
    gobierno: { 'gr.es': 400, 'pq.es': 40 },        // 50 por mil en los dos
    juez: { 'gr.es': 40, 'pq.es': 40 },             // 5 frente a 50
  }), ['gr.es', 'pq.es'], { fichas: cast });
  assert.deepEqual(r.medios['gr.es'], []);
  assert.deepEqual(r.medios['pq.es'].map(x => [x.clave, x.porMil, x.otros[0].porMil]), [['juez', 50, 5]]);
});

test('un medio repetido no compite consigo mismo', () => {
  const r = dos({ juez: { 'gr.es': 40, 'pq.es': 40 } });
  const de = (...ds) => palabrasPropias(r, ds, { fichas: cast });
  assert.equal(de('pq.es', 'pq.es').estado, 'pocos');
  assert.deepEqual(de('pq.es', 'pq.es', 'gr.es'), de('pq.es', 'gr.es'));
  assert.equal(de('pq.es', 'gr.es').medios['pq.es'].length, 1);
});

test('con tres medios hay que ganar a cada uno', () => {
  const claves = { juez: { 'gr.es': 40, 'pq.es': 40, 'ot.es': 100 }, tren: { 'gr.es': 8, 'pq.es': 40, 'ot.es': 2 } };
  const r = palabrasPropias(dos(claves), ['gr.es', 'pq.es', 'ot.es'], { fichas: cast });
  assert.deepEqual(r.medios['pq.es'].map(x => x.clave), ['tren']);
  assert.equal(r.medios['pq.es'][0].otros.length, 2);
});

test('una palabra que quizá no se guardó no da ventaja gratis', () => {
  const claves = { tren: { 'pq.es': 12 } };
  const con = m => palabrasPropias({ ...dos(claves), titulares: { 'pq.es': 800, 'ot.es': 400 }, minimo: m }, ['pq.es', 'ot.es'], { fichas: cast, });
  assert.equal(con(8).medios['pq.es'].length, 0);
  const r = palabrasPropias({ ...dos({ tren: { 'pq.es': 60 } }), minimo: 3 }, ['pq.es', 'gr.es'], { fichas: cast });
  cerca(r.medios['pq.es'][0].otros[0].menosDe, 3 / 8);
});

test('sin datos, con pocos titulares o en otro idioma, se dice', () => {
  const r = dos({ junts: { 'gr.es': 8, 'pq.es': 40 }, habitatge: { 'pq.es': 40 } });
  r.titulares['ot.es'] = 90;
  const p = palabrasPropias(r, ['gr.es', 'ot.es', 'no.es'], { fichas: cast });
  assert.equal(p.estado, 'pocos');
  assert.deepEqual(p.estados, { 'gr.es': 'ok', 'ot.es': 'pocos', 'no.es': 'sin_datos' });
  const fichas = { 'gr.es': { l: 'es' }, 'pq.es': { l: 'ca' } };
  assert.equal(palabrasPropias(r, ['gr.es', 'pq.es'], { fichas }).estado, 'idiomas');
  const n = palabrasPropias(r, ['gr.es', 'pq.es'], { fichas, esNombre: k => k === 'junts' });
  assert.equal(n.soloNombres, true);
  assert.deepEqual(n.medios['pq.es'].map(x => x.clave), ['junts']);
});

// ─── Por comunidad ───

const fichas = {
  'a1.es': reg('Aragón'), 'a2.es': reg('Aragón'), 'a3.es': reg('Aragón'),
  'g1.es': reg('Galicia'), 'g2.es': reg('Galicia'), 'g3.gal': reg('Galicia', 'gl'),
  'k1.cat': reg('Cataluña', 'ca'), 'k2.cat': reg('Cataluña', 'ca'), 'k3.cat': reg('Cataluña', 'ca'),
  'r1.es': reg('La Rioja'), 'r2.es': reg('La Rioja'),
  'c1.es': reg('Ceuta'), 'm1.es': reg('Melilla'), 'n.es': { g: 'Nacional', l: 'es' },
};
const titulares = {
  'a1.es': 2000, 'a2.es': 1500, 'a3.es': 1500, 'g1.es': 2000, 'g2.es': 2000, 'g3.gal': 1000,
  'k1.cat': 2000, 'k2.cat': 2000, 'k3.cat': 2000, 'r1.es': 2970, 'r2.es': 30, 'c1.es': 120, 'n.es': 9000,
};
const vivienda = { vivienda: { 'a1.es': 30, 'a2.es': 25, 'a3.es': 20, 'g1.es': 40, 'g2.es': 40, 'r1.es': 60, 'c1.es': 9, 'n.es': 90 },
  vivenda: { 'g3.gal': 20 }, habitatge: { 'k1.cat': 20, 'k2.cat': 20, 'k3.cat': 20 } };
const rec = { titulares, claves: vivienda, minimo: 1 };
const fila = (r, c) => r.filas.find(f => f.comunidad === c);

test('la comunidad sale de la ficha y solo cuenta la prensa regional', () => {
  assert.equal(comunidadDe({ g: 'Regional · País Vasco' }), 'País Vasco');
  assert.equal(comunidadDe({ g: 'Nacional' }), null);
  assert.equal(comunidadDe(undefined), null);
  assert.equal(palabraPorComunidad(rec, fichas, ['vivienda']).titulares, 19120);
});

test('pocos titulares, un solo medio y sin datos no dan cifra', () => {
  const estado = Object.fromEntries(comunidades(rec, fichas).map(c => [c.comunidad, c.estado]));
  assert.deepEqual(estado, { Aragón: 'ok', Cataluña: 'ok', Ceuta: 'pocos', Galicia: 'ok', 'La Rioja': 'un_medio', Melilla: 'sin_datos' });
  const r = palabraPorComunidad(rec, fichas, ['vivienda', 'vivenda', 'habitatge']);
  for (const c of ['Ceuta', 'La Rioja', 'Melilla']){
    assert.equal(fila(r, c).porMil, null, c);
    assert.equal(fila(r, c).margen, null, c);
  }
  assert.ok(r.filas.slice(0, 3).every(f => f.estado === 'ok'));   // sin cifra, al final
});

test('las variantes de idioma cambian la cifra; sin ellas, ese idioma no cuenta', () => {
  const con = palabraPorComunidad(rec, fichas, ['vivienda', 'vivenda', 'habitatge']);
  assert.equal(fila(con, 'Cataluña').porMil, 10);
  assert.equal(fila(con, 'Galicia').porMil, 20);
  const sin = palabraPorComunidad(rec, fichas, { es: ['vivienda'] });
  assert.equal(fila(sin, 'Cataluña').estado, 'idioma');
  assert.equal(fila(sin, 'Cataluña').porMil, null);
  assert.deepEqual(fila(sin, 'Cataluña').sinIdioma, ['ca']);
  assert.equal(fila(sin, 'Galicia').porMil, 20);        // 80 de 4000: fuera el medio en gallego
  assert.equal(fila(sin, 'Galicia').titulares, 4000);
  assert.deepEqual(fila(sin, 'Galicia').sinIdioma, ['gl']);
});

test('sin ningún medio en ese idioma, lo que falta es el idioma', () => {
  const r = palabraPorComunidad(rec, fichas, { ca: ['habitatge'] });
  for (const c of ['Aragón', 'Ceuta', 'La Rioja']) assert.equal(fila(r, c).estado, 'idioma', c);
  assert.equal(fila(r, 'Melilla').estado, 'sin_datos');
  assert.equal(fila(palabraPorComunidad(rec, fichas, { es: ['vivienda'] }), 'La Rioja').estado, 'un_medio');
});

test('se mira lo esperado: no salir es un dato si había dónde', () => {
  const claves = { mar: { 'g1.es': 100, 'g2.es': 80 } };
  const a = fila(palabraPorComunidad({ titulares, claves }, fichas, { es: ['mar'] }), 'Aragón');
  assert.equal(a.estado, 'ok');
  assert.equal(a.porMil, 0);
  const poco = fila(palabraPorComunidad({ titulares, claves: { mar: { 'g1.es': 9 } } }, fichas, ['mar']), 'Aragón');
  assert.equal(poco.estado, 'pocos');
  assert.equal(poco.porMil, null);
});

test('por comunidad no valen recuentos con las cifras pequeñas sin guardar', () => {
  // Con minimo 30 y nada guardado salía un 0 «con datos» donde podía haber 87 casos.
  const cortados = { titulares, claves: { mar: {} }, minimo: 30 };
  assert.throws(() => palabraPorComunidad(cortados, fichas, ['mar']), RangeError);
  assert.throws(() => propiasDeComunidad(cortados, fichas, 'Galicia'), RangeError);
  // Completos, no salir en ningún sitio es no llegar a lo esperado.
  assert.ok(palabraPorComunidad({ ...cortados, minimo: 1 }, fichas, ['mar']).filas.every(f => f.porMil === null));
});

test('se dice qué medio decide la cifra', () => {
  const claves = { luz: { 'a1.es': 60, 'a2.es': 5, 'a3.es': 5, 'g1.es': 30, 'g2.es': 30 } };
  const r = palabraPorComunidad({ titulares, claves }, fichas, { es: ['luz'] });
  assert.equal(fila(r, 'Aragón').decide.dominio, 'a1.es');
  cerca(fila(r, 'Aragón').decide.sinEl, 10 / 3);
  assert.equal(fila(r, 'Galicia').decide, null);
});

test('la cifra cae dentro de su margen y el conjunto suma todas', () => {
  const claves = { sol: { 'a1.es': 60, 'a2.es': 45, 'a3.es': 45, 'g1.es': 20, 'g2.es': 20, 'r1.es': 40, 'c1.es': 1 } };
  const r = palabraPorComunidad({ titulares, claves }, fichas, { es: ['sol'] });
  const a = fila(r, 'Aragón');
  assert.equal(a.porMil, 30);
  assert.ok(a.margen[0] < 30 && a.margen[1] > 30);
  assert.equal(r.n, 231);
  cerca(r.media, 1000 * 231 / 12120);
});

test('se nota en qué idiomas falta la traducción', () => {
  assert.deepEqual(idiomasSinPalabra(rec, fichas, ['vivienda']).sort(), ['ca', 'gl']);
  assert.deepEqual(idiomasSinPalabra(rec, fichas, ['vivienda', 'habitatge', 'vivenda']), []);
  assert.deepEqual(idiomasSinPalabra(rec, fichas, ['nada']), []);
});

test('propias de una comunidad: varios medios y ninguno las pone solo', () => {
  const claves = {
    xunta: { 'g1.es': 40, 'g2.es': 40, 'a1.es': 1 },
    crucero: { 'g1.es': 60, 'g2.es': 3 },             // cosa de g1
    lonja: { 'g1.es': 60 },
    gobierno: { 'g1.es': 40, 'g2.es': 40, 'a1.es': 40, 'a2.es': 30, 'a3.es': 30, 'r1.es': 60 },
  };
  const r = propiasDeComunidad({ titulares, claves }, fichas, 'Galicia');
  assert.equal(r.idioma, 'es');
  assert.deepEqual(r.palabras.map(p => p.clave), ['xunta']);
  assert.equal(r.palabras[0].porMil, 20);
  assert.equal(propiasDeComunidad({ titulares, claves }, fichas, 'Galicia', { vale: k => k !== 'xunta' }).palabras.length, 0);
  assert.equal(propiasDeComunidad(rec, fichas, 'La Rioja').estado, 'un_medio');
  assert.equal(propiasDeComunidad(rec, fichas, 'Narnia').estado, 'sin_datos');
});

test('sin prensa en su idioma fuera, solo se comparan nombres propios', () => {
  const claves = { junts: { 'k1.cat': 30, 'k2.cat': 30, 'k3.cat': 30, 'a1.es': 3 }, amb: { 'k1.cat': 300, 'k2.cat': 300, 'k3.cat': 300 } };
  assert.equal(propiasDeComunidad({ titulares, claves }, fichas, 'Cataluña').estado, 'sin_comparacion');
  const r = propiasDeComunidad({ titulares, claves }, fichas, 'Cataluña', { esNombre: k => k === 'junts' });
  assert.equal(r.soloNombres, true);
  assert.deepEqual(r.palabras.map(p => p.clave), ['junts']);
});

// ─── Variantes y lugares ───

test('variantes: de cualquier idioma a todos, con las terminaciones del euskera', () => {
  const v = variantesDe('habitatge');
  assert.deepEqual(v, variantesDe('vivienda'));
  assert.deepEqual(v, variantesDe('etxebizitzaren'));
  const k = clavesDe(v, ['vivienda', 'viviendas', 'etxebizitzak', 'vivienda digna', 'etxe', 'habitatge']);
  // La prensa en castellano también titula en la otra lengua: cuentan todas.
  for (const l of ['es', 'ca', 'gl', 'eu']) assert.deepEqual(k[l], ['vivienda', 'viviendas', 'etxebizitzak', 'habitatge']);
  assert.equal(variantesDe('feijoo'), null);
});

test('una forma que en otra lengua es otra cosa solo cuenta en la suya', () => {
  const de = (p, claves) => clavesDe(variantesDe(p), claves);
  const vino = de('vino', ['vino', 'vi', 'ardoa', 'ardor']);
  assert.deepEqual(vino, { es: ['vino'], ca: ['vino', 'vi'], gl: ['vino'], eu: ['vino', 'ardoa', 'ardor'] });
  assert.deepEqual(de('navidad', ['navidad', 'nadal', 'gabon', 'gabonetako']).es, ['navidad', 'gabonetako']);
  assert.deepEqual(de('carretera', ['estrada']), { es: [], ca: [], gl: ['estrada'], eu: [] });
  for (const p of ['nadal', 'vi', 'dona', 'seca']) assert.equal(variantesDe(p), null, p);
  // Parecidos de otra palabra.
  assert.equal(variantesDe('euribor'), null);
  for (const [p, no] of [['lluvia', 'euribor'], ['turismo', 'turismos'], ['futbol', 'futbolista'], ['salario', 'soldats']])
    assert.deepEqual(Object.values(de(p, [no])).flat(), [], no);
  // Una fila, una cosa.
  assert.ok(!variantesDe('juez').formas.includes('juicio'));
  assert.ok(!variantesDe('tren').formas.some(f => f.startsWith('trenbide')));
});

test('la cifra de una comunidad usa las formas del idioma de cada medio', () => {
  const claves = { vino: { 'a1.es': 40, 'g1.es': 40 }, vi: { 'a1.es': 90, 'k1.cat': 30, 'k2.cat': 30 } };
  const r = palabraPorComunidad({ titulares, claves }, fichas, clavesDe(variantesDe('vino'), Object.keys(claves)));
  assert.equal(fila(r, 'Aragón').porMil, 8);          // sin los 90 de «Felipe VI»
  assert.equal(fila(r, 'Cataluña').porMil, 10);
});

test('un sitio o su gentilicio no dice de qué se habla; una institución, sí', () => {
  const lee = f => JSON.parse(readFileSync(new URL(`../../shared/territorios/${f}`, import.meta.url)));
  const l = lugaresDe('Andalucía', lee('administracion.json'), lee('municipios.json'));
  for (const k of ['malaga', 'jerez', 'andaluza', 'malagueños', 'san fernando']) assert.ok(esLugar(k, l), k);
  for (const k of ['junta', 'junta de andalucia', 'betis', 'juanma moreno']) assert.ok(!esLugar(k, l), k);
  assert.ok(esLugar('coruña', lugaresDe('Galicia', lee('administracion.json'), lee('municipios.json'))));
});
