// Pantallas «Comparar» y «Por comunidad» de Estadísticas, con recortes de los
// `palabras*.json` de verdad (tests/ui/datos). Las cuentas se prueban en
// estadisticas-ampliar.test.mjs; aquí, lo que se enseña y a dónde lleva.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../../shared/parser.js';
import { traducir } from '../../front/idiomas/index.js';
import * as numeros from '../../shared/estadisticas/numeros.js';
import * as comparar from '../../shared/estadisticas/comparar.js';
import * as comunidades from '../../shared/estadisticas/comunidades.js';
import * as variantes from '../../shared/estadisticas/variantes.js';

const codigo = ['-agenda', '-medios', '-temas', '-noticias', '-buscador', '-palabras', '-comparar', '-comunidades', ''].map(x => readFileSync(new URL(`../../front/app/14-estadisticas${x}.js`, import.meta.url), 'utf8')).join('');
const lee = f => JSON.parse(readFileSync(new URL(`datos/${f}`, import.meta.url)));
const MEDIOS = Object.fromEntries(lee('estadisticas-medios.json').map(m => [m.dominio, m])), COM = lee('estadisticas-comunidades.json');
const DIAS = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 10, 30 + i)).toISOString().slice(0, 10));
const TEXTOS = { vivienda: 'vivienda', percebe: 'percebe', feijoo: 'Feijóo', sequia: 'sequía' };
const suma = d => d.reduce((n, x, i) => n + (i % 3 === 1 ? x : 0), 0);
// Todo el índice en un solo trozo: `p`, las palabras del recorte.
const TROZO = { ...COM.trozo, hasta: '2026-12-30', titulares_dia: [], a: {}, r: { zurullo: 1 },
  p: Object.fromEntries(Object.entries(COM.p).map(([k, x]) => [k, { t: TEXTOS[k] || k, n: suma(x.d), s: [], m: [], np: k === 'feijoo' ? 1 : 0, ...x }])) };
const INDICE = { generado: COM.trozo.generado, periodo: COM.trozo.periodo, trozos: { indice: 1, titulares: 1 }, minimos: { palabra: 3, expresion: 10 }, gramaticales: ['de'], temas: [],
  sugerencias: [['vivienda', 'vivienda'], ['percebe', 'percebe']],
  medios: { ...Object.fromEntries(Object.entries(COM.medios).map(([d, m]) => [d, { n: d, ...m }])), ...Object.fromEntries(Object.values(MEDIOS).map(m => [m.dominio, { n: m.n, g: m.g, l: m.l }])) } };
function contexto(vista, ficheros = {}){
  const c = { ...numeros, ...comparar, ...comunidades, ...variantes, normalize, ACCES: { lang: 'es' }, Intl, Date, URL, TextEncoder, AbortController, AbortSignal, console: { warn(){} },
    DATA_BASE: 'https://datos.example', BACKENDS: {}, PRESETS: { lista: [], activo: '' }, PRESET_ACTIVO: false, requestAnimationFrame(){}, window: { scrollY: 0, scrollTo({ top }){ this.scrollY = top; } }, renderTotalR2(){}, fetch: () => new Promise(() => {}),
    escapeHtml: s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'), t: (k, v) => traducir('es', k, v), ico: () => '', movil: false };
  c.matchMedia = () => ({ matches: c.movil });
  runInNewContext(codigo + '\nthis.api = { s: ESTADISTICAS, ficheros: EST_FICHEROS, estBarra, estPantallaComparar, estPantallaComunidades, estFicherosQueTocan, estCompararMedios, estSalirDeComparar, estCambiarComparados, estAnadirMedio, estTeclaAnadir, estDejarAnadir, estVerPorComunidad, estSalirDeComunidades, estElegirPalabra, estVerPalabra, estVolverTotal, estConDatos, estTrozo, validarFicheroEstadisticas, pintarEstadisticas };', c);
  // Un panel de mentira: cada parte guarda su HTML.
  const nodo = k => ({ style: {}, open: false, scrollTop: 0, showModal(){ this.open = true; }, close(){ this.open = false; }, classList: { toggle(){} }, querySelector: () => null, focus(){ c.foco = k; }, setAttribute(){}, getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0 }) });
  c.partes = {}; const parte = k => c.partes[k] ??= nodo(k);
  const panel = { ...nodo('panel'), querySelector: parte, contains: () => false };
  c.document = { getElementById: id => id === 'estadisticas-panel' ? panel : parte('#' + id), querySelector: q => parte(q.split(' ').at(-1)), querySelectorAll: () => [], body: nodo('body'), activeElement: null };
  const indice = { generado: '2026-12-30T12:00:00+01:00', medios: INDICE.medios, dias: DIAS.map(fecha => ({ fecha })), serie_dias: DIAS,
    serie: Object.fromEntries(Object.keys(INDICE.medios).map((d, i) => [d, { titulares: DIAS.map((_, j) => 10 + i + j % 7), ok: DIAS.map(() => 1), pasadas: DIAS.map(() => 1) }])) };
  Object.assign(c.api.s, { vista, abierto: true, fecha: DIAS[29], indice, dia: { fecha: DIAS[29], medios: {} }, cargadoEn: Date.now() });
  const todos = { 'palabras.json': INDICE, 'palabras-b-000.json': TROZO, 'palabras-comunidades.json': { generado: INDICE.generado, periodo: INDICE.periodo, comunidades: COM.comunidades },
    ...Object.fromEntries(Object.values(MEDIOS).map(m => [`palabras-medio-${m.dominio}.json`, m])), ...ficheros };
  for (const [n, f] of Object.entries(todos)) if (f) c.api.ficheros.set(n, f.error ? f : { datos: f.nulo ? null : f, en: Date.now() });
  return c;
}
const texto = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const lineas = h => [...h.matchAll(/<tr title.*?<\/tr>/gs)].map(m => texto(m[0]));

// ─── Comparar ───
const tres = ['elpais.com', 'abc.es', 'farodevigo.es'];
function comparados(ids, ficheros){ const c = contexto('comparar', ficheros); c.api.s.comparados = ids; return c; }
const columnas = h => h.slice(h.indexOf('est-cols"')).split('<section ').slice(1, 4);

test('comparar: una columna por medio, con su cifra y, en el mismo orden, la de cada uno de los otros', () => {
  const { lista } = comparados(tres).api.estPantallaComparar(), [pais, abc, faro] = columnas(lista);
  assert.match(pais, /^aria-label="El País"/); assert.match(faro, /^aria-label="Faro de Vigo"/);
  assert.ok(lineas(pais).includes('Cuba 33,9 7,6 17,1'), lineas(pais).join(' | '));   // 91 de 2.688, 60 de 7.845 y 95 de 5.571
  assert.match(pais, /title="El País: 91 de 2\.688 · ABC: 60 de 7\.845 · Faro de Vigo: 95 de 5\.571/);
  assert.match(abc, /<th scope="col">El País<\/th><th scope="col">Faro de Vigo<\/th>/);
  // De más a menos y sin que ninguna salga en dos columnas.
  for (const x of [pais, abc, faro]){ const n = lineas(x).map(l => Number(l.match(/ (\d+,\d+) /)[1].replace(',', '.'))); assert.deepEqual(n, [...n].sort((a, b) => b - a)); }
  const nombres = [pais, abc, faro].flatMap(x => [...x.matchAll(/ver-palabra" data-valor="([^"]+)"/g)].map(m => m[1])); assert.equal(new Set(nombres).size, nombres.length);
  // Una sola escala: la barra más larga de las tres columnas mide el 100 %.
  const anchos = [...lista.slice(0, lista.indexOf('Hora de')).matchAll(/<i style="width:([\d.]+)%"/g)].map(m => +m[1]); assert.equal(Math.max(...anchos), 100); assert.equal(anchos.filter(a => a === 100).length, 1);
});

test('comparar: lo que un medio no trae es «< X», y lo que copia lleva un * explicado una vez', () => {
  const { lista } = comparados(['farodevigo.es', 'elpais.com']).api.estPantallaComparar(), [faro] = columnas(lista);
  assert.ok(lineas(faro).some(l => /^Moaña 12,9 &lt; 0,74$/.test(l)), lineas(faro).join(' | '));
  assert.match(faro, /vivienda<sup>\*<\/sup>/); assert.match(faro, /51\s% en titulares que también lleva otro medio/); assert.doesNotMatch(faro, /Moaña<sup>|data-valor="vigo"/);
  assert.equal(lista.match(/\* 33\s% o más/g).length, 1);
  assert.doesNotMatch(comparados(['elpais.com', 'abc.es']).api.estPantallaComparar().lista, /33\s% o más/);
});

test('comparar: entre idiomas, solo nombres y se dice; con pocos titulares, sin cifra', () => {
  const { lista } = comparados(['vilaweb.cat', 'elpais.com']).api.estPantallaComparar();
  assert.match(lista, /Palabras que usa más, por mil titulares · solo nombres propios/i); assert.doesNotMatch(lista, /desembre/);
  const ceuta = columnas(comparados(['ceutaactualidad.com', 'elpais.com', 'abc.es']).api.estPantallaComparar().lista)[0];
  assert.match(texto(ceuta), /Pocos datos/); assert.doesNotMatch(ceuta, /<table/);
});

test('comparar: el periodo va una vez en el título; de noches distintas, cada medio lleva el suyo', () => {
  const titulo = h => texto(h.match(/<h2.*?<\/h2>/)[0]);
  assert.equal(titulo(comparados(tres).api.estPantallaComparar().lista), 'Comparar medios · 9 dic – 30 dic');
  const { lista } = comparados(['elpais.com', 'abc.es'], { 'palabras-medio-abc.es.json': { ...MEDIOS['abc.es'], periodo: ['2026-12-08', '2026-12-29'] } }).api.estPantallaComparar();
  assert.equal(titulo(lista), 'Comparar medios'); assert.match(lista, /2\.688 titulares · 9 dic – 30 dic/); assert.match(lista, /7\.845 titulares · 8 dic – 29 dic/);
});

test('comparar: con menos de dos pide los que faltan; mientras llega uno, espera; si falla, se reintenta solo ese', () => {
  const ver = (ids, f) => comparados(ids, f).api.estPantallaComparar().lista, abc = 'palabras-medio-abc.es.json';
  assert.doesNotMatch(ver([]), /est-cols/); assert.doesNotMatch(ver(['abc.es']), /<section/); assert.match(ver(['abc.es']), /data-est="quitar-medio" data-valor="abc.es"/);
  const espera = ver(['elpais.com', 'abc.es'], { [abc]: null }); assert.match(espera, /Cargando/i); assert.doesNotMatch(espera, /ver-palabra/);
  assert.match(ver(['elpais.com', 'abc.es'], { [abc]: { error: true } }), new RegExp(`reintentar-fichero" data-valor="${abc}"`));
  assert.match(columnas(ver(['elpais.com', 'abc.es', 'farodevigo.es'], { [abc]: { nulo: true } }))[1], /Sin datos/);
});

test('comparar: sin el índice de medios se puede reintentar; un medio sin fichero no «no da la hora»', () => {
  assert.match(comparados(['abc.es'], { 'palabras.json': { error: true } }).api.estBarra(), /reintentar-fichero" data-valor="palabras.json"/);
  // Sin publicar no es un fallo: se dice lo mismo que en «Palabras» y no se pide añadir.
  const sin = comparados(['abc.es'], { 'palabras.json': { nulo: true } }).api;
  assert.doesNotMatch(sin.estBarra(), /reintentar-fichero|est-anadir-medio/); assert.match(sin.estPantallaComparar().lista, /Sin palabras calculadas/); assert.doesNotMatch(sin.estPantallaComparar().lista, /Añade otro/);
  const h = comparados(tres, { 'palabras-medio-abc.es.json': { nulo: true } }).api.estPantallaComparar().lista, horas = h.slice(h.indexOf('Hora de'));
  assert.match(texto(columnas(horas)[1]), /Sin datos/); assert.doesNotMatch(columnas(horas)[1], /No da la hora/);
});

test('comparar: si a uno le falta el fichero, el título dice cuáles se han comparado', () => {
  const titulo = f => comparados(tres, f).api.estPantallaComparar().lista.match(/<h3 class="est-tit"><span>(.*?)<\/span>/)[1];
  assert.equal(titulo({ 'palabras-medio-farodevigo.es.json': { nulo: true } }), 'Palabras que usa más, por mil titulares · El País, ABC');
  assert.equal(titulo({}), 'Palabras que usa más, por mil titulares');
});

test('comparar: un fichero de medio a medias no se guarda; sin hora publicada, sí', () => {
  const valida = mas => contexto('comparar').api.validarFicheroEstadisticas('palabras-medio-abc.es.json', { ...MEDIOS['abc.es'], ...mas });
  assert.ok(valida({})); assert.ok(valida({ horas: null }));
  for (const mal of [{ horas: undefined }, { horas: [1, 2] }, { titulares: undefined }, { minimo: null }, { palabras: null }, { periodo: null }]) assert.throws(() => valida(mal), /formato/);
});

test('comparar: un índice con un medio incompleto no se guarda: se ofrece reintentar', () => {
  const valida = medios => contexto('comparar').api.validarFicheroEstadisticas('palabras.json', { ...INDICE, medios });
  assert.ok(valida(INDICE.medios));
  for (const medios of [undefined, [], { 'abc.es': null }, { 'abc.es': { n: 'ABC' } }, { 'abc.es': { g: 'Nacional' } }]) assert.throws(() => valida(medios), /formato/);
});

test('comparar: un día sin leer lleva sus titulares rescatados y no entra en la media; con media cero, las cifras sin %', () => {
  const dias = serie => { const c = comparados(['elpais.com', 'abc.es']); c.api.s.indice.serie['elpais.com'] = serie; const { lista } = c.api.estPantallaComparar(); return [...columnas(lista.slice(lista.lastIndexOf('est-tit')))[0].matchAll(/<span class="([^"]*)" style="--est-valor:([^"]+)" title="([^"]+)"/g)].map(m => m.slice(1)); };
  const n = DIAS.map((_, i) => i === 29 ? 900 : 100), ok = DIAS.map((_, i) => i === 29 ? 0 : 1), pasadas = DIAS.map(() => 1);
  const con = dias({ titulares: n, ok, pasadas });
  assert.match(con[29][2], /900 titulares · sin leer$/); assert.equal(con[29][0], 'sin-leer'); assert.match(con[0][2], /100 titulares · 100\s%$/);
  const cero = dias({ titulares: DIAS.map(() => 0), ok: pasadas, pasadas }); assert.equal(cero[3][0], ''); assert.match(cero[3][2], /0 titulares$/);
});

test('comparar: sin días leídos en común no se pierden los titulares de ninguno', () => {
  const pasadas = DIAS.map(() => 1), serie = (n, lee) => ({ titulares: DIAS.map(() => n), ok: DIAS.map((_, i) => lee(i) ? 1 : 0), pasadas });
  const dias = (a, b) => { const c = comparados(['elpais.com', 'abc.es']); Object.assign(c.api.s.indice.serie, { 'elpais.com': a, 'abc.es': b }); const { lista } = c.api.estPantallaComparar(); return columnas(lista.slice(lista.lastIndexOf('est-tit'))); };
  const alternos = dias(serie(100, i => i % 2), serie(50, i => i % 2 === 0));
  assert.match(alternos[0], /title="[^"]*100 titulares · 100\s%"/); assert.match(alternos[0], /title="[^"]*100 titulares · sin leer"/); assert.match(alternos[1], /50 titulares · 100\s%/);
  // Todo rescatado: sus titulares, sin % ni línea de la media.
  const [nada] = dias(serie(900, () => false), serie(50, () => true));
  assert.match(nada, /900 titulares · sin leer/); assert.doesNotMatch(nada, /est-media"|\d\s%/);
});

test('comparar: secciones con su tilde; las que no se sabe si faltan son «< X»', () => {
  const { lista } = comparados(['elpais.com', 'farodevigo.es']).api.estPantallaComparar(), fila = s => texto(lista.match(new RegExp(`<tr><th scope="row">${s}<.*?</tr>`, 's'))[0]);
  assert.equal(fila('españa'), 'españa 26,8 % 7,9 %'); assert.equal(fila('gran vigo'), 'gran vigo &lt; 0,1 % 6,8 %');
});

test('comparar: la barra ofrece los que no están, hasta tres, y se entra con el medio abierto', () => {
  const c = contexto('medios'); c.api.s.sel = 'm:abc.es'; c.api.estCompararMedios();
  assert.deepEqual([c.api.s.vista, ...c.api.s.comparados], ['comparar', 'abc.es']); assert.equal(c.foco, '#est-anadir-medio');
  assert.match(c.api.estBarra(), /<option value="elpais.com">El País/); assert.doesNotMatch(c.api.estBarra(), /<option value="abc.es"/); assert.match(c.api.estBarra(), /data-valor="medios" aria-current="page"/);
  c.api.estCambiarComparados(tres); assert.doesNotMatch(c.api.estBarra(), /est-anadir-medio/);
  assert.deepEqual([...c.api.estFicherosQueTocan()], ['palabras.json', ...tres.map(d => `palabras-medio-${d}.json`)]);
  // Al volver a entrar con uno de los elegidos no se pierden los otros.
  c.api.estSalirDeComparar(); assert.equal(c.api.s.vista, 'medios'); c.api.estCompararMedios(); assert.equal(c.api.s.comparados.length, 3);
});

test('comparar: con la lista cerrada, teclear no añade medios hasta pulsar Intro', () => {
  const c = comparados([]), lista = { id: 'est-anadir-medio', value: '' }, ids = () => [...c.api.s.comparados].join();
  const tecla = (key, value = lista.value, mas) => { c.api.estTeclaAnadir({ target: lista, key, altKey: false, preventDefault(){}, ...mas }); if (value !== lista.value){ lista.value = value; c.api.estAnadirMedio(lista); } };
  tecla('e', 'eldesmarque.com'); tecla('l'); tecla(' '); tecla('p', 'elpais.com'); tecla('ArrowDown', 'abc.es'); assert.equal(ids(), '');
  tecla('Enter'); assert.equal(ids(), 'abc.es');
  // Desplegada, las flechas son para elegir y Intro lo confirma, llegue o no a la página.
  for (const abre of [[' '], ['ArrowDown', '', { altKey: true }]]){
    c.api.s.comparados = ['abc.es']; lista.value = ''; tecla(...abre); tecla('ArrowDown'); tecla('e'); lista.value = 'elpais.com'; c.api.estAnadirMedio(lista); assert.equal(ids(), 'abc.es,elpais.com');
    lista.value = ''; tecla('ArrowDown', 'farodevigo.es'); assert.equal(ids(), 'abc.es,elpais.com');
  }
  c.api.s.comparados = ['abc.es'];
  // Desplegada con Espacio o Alt+↓ y con ratón, al elegir. Lo no confirmado se quita al salir.
  lista.value = ''; tecla(' '); lista.value = 'elpais.com'; c.api.estAnadirMedio(lista); assert.equal(ids(), 'abc.es,elpais.com');
  lista.value = ''; tecla('f', 'farodevigo.es'); c.api.estDejarAnadir({ target: lista, type: 'focusout' }); assert.deepEqual([ids(), lista.value], ['abc.es,elpais.com', '']);
  lista.value = 'farodevigo.es'; c.api.estAnadirMedio(lista); assert.equal(ids(), 'abc.es,elpais.com,farodevigo.es');
});

test('palabras: el ámbito va una vez con el periodo bajo la caja, también en móvil', () => {
  for (const movil of [false, true]){
    const c = contexto('palabras');
    c.movil = movil;
    c.api.pintarEstadisticas();
    assert.doesNotMatch(c.partes['.est-cabecera'].innerHTML, /Prensa de España/);
    assert.match(c.partes['.est-caja'].innerHTML, /id="est-buscar-palabra"/);
    const lista = c.partes['.est-contenido'].innerHTML.replaceAll('\u00a0', ' ');
    assert.match(lista, /class="est-nota est-orden">Titulares: 9 dic – 30 dic · Prensa de España<\/p>/);
    assert.equal(lista.match(/Prensa de España/g).length, 1);
  }
});

// ─── Por comunidad ───
function por(palabra, mas, ficheros){ const c = contexto('comunidades', ficheros); if (palabra) c.api.s.palabras = [{ k: palabra, t: palabra }]; Object.assign(c.api.s, mas); return c; }
const filaDe = (h, com) => h.match(new RegExp(`<button[^>]*data-valor="c:${com}".*?</button>`, 's'))[0];

test('por comunidad: cifra con barra, y «pocos datos», «otro idioma» y «sin datos» sin ella', () => {
  const vacia = { ...COM.comunidades, Murcia: { medios: 0, titulares: 0, estado: 'sin_datos' } }, medios = Object.entries(COM.medios).flatMap(([d, m]) => m.g === 'Regional · Murcia' ? [d] : []);
  const trozo = { ...TROZO, titulares_medio: TROZO.titulares_medio.map((n, i) => medios.includes(TROZO.medios[i]) ? 0 : n) };
  const { lista } = por('percebe', {}, { 'palabras-b-000.json': trozo, 'palabras-comunidades.json': { generado: INDICE.generado, periodo: INDICE.periodo, comunidades: vacia } }).api.estPantallaComunidades();
  assert.match(texto(filaDe(lista, 'Murcia')), /^Murcia sin datos$/);
  assert.ok(lista.indexOf('c:Murcia') < lista.indexOf('<summary'));
  assert.equal(texto(filaDe(lista, 'Ceuta')), 'Ceuta');
  const vivienda = por('vivienda').api.estPantallaComunidades();
  assert.match(texto(filaDe(vivienda.lista, 'Madrid')), /^Madrid 31,4$/); assert.match(filaDe(vivienda.lista, 'Madrid'), /<i style="width:100%"/);
  assert.match(vivienda.lista, /Por mil titulares de la prensa regional · 9 dic – 30 dic.*todas: 14,9/is); assert.match(vivienda.lista, /habitatge/);
  // En catalán no se dice así y no está en la tabla de traducciones.
  const sequia = por('secano', {}, { 'palabras-b-000.json': { ...TROZO, p: { secano: TROZO.p.sequia } } }).api.estPantallaComunidades(); assert.match(texto(filaDe(sequia.lista, 'Cataluña')), /^Cataluña otro idioma$/); assert.match(sequia.lista, /catalán/);
  assert.ok(sequia.lista.indexOf('c:Cataluña') < sequia.lista.indexOf('<summary'));
});

test('por comunidad: si ninguna da cifra, un solo resumen y cada nombre abre su detalle', () => {
  const comunidades = Object.fromEntries(Object.entries(COM.comunidades).map(([k, x]) => [k, { ...x, estado: 'pocos' }]));
  const c = por('vivienda', {}, { 'palabras-comunidades.json': { generado: INDICE.generado, periodo: INDICE.periodo, comunidades } });
  c.movil = true;
  const { lista } = c.api.estPantallaComunidades();
  assert.match(lista, /<details[^>]*>\s*<summary[^>]*>19 comunidades · Pocos datos<\/summary>/);
  assert.equal(lista.match(/pocos datos/gi).length, 1);
  assert.doesNotMatch(lista.split('<summary')[0], /data-est="sel"/);
  for (const nombre of Object.keys(comunidades)){
    const boton = filaDe(lista, nombre);
    assert.equal(texto(boton), nombre);
    assert.match(boton, /data-est="sel"/);
    c.api.s.sel = 'c:' + nombre;
    const { ficha, lista: abierta } = c.api.estPantallaComunidades();
    assert.ok(texto(ficha).startsWith(nombre + ' «vivienda» Pocos datos'));
    assert.match(abierta, /<details[^>]* open/);
  }
});

test('por comunidad: el grupo de pocos datos sigue desplegado al cerrar el detalle, y no se abre solo', () => {
  const comunidades = Object.fromEntries(Object.entries(COM.comunidades).map(([k, x]) => [k, { ...x, estado: 'pocos' }]));
  const c = por('vivienda', {}, { 'palabras-comunidades.json': { generado: INDICE.generado, periodo: INDICE.periodo, comunidades } });
  const lista = () => c.api.estPantallaComunidades().lista;
  assert.doesNotMatch(lista(), /<details[^>]* open/);
  c.document.querySelector('.est-com-pocas').open = true;   // lo despliega quien lo usa
  assert.match(lista(), /<details[^>]* open/);
  assert.match(lista(), /<summary id="est-com-pocas"/);     // con `id`, el foco vuelve al repintar
});

test('por comunidad: el trozo de una traducción, de otra noche y sin ella, no cuenta como cero', () => {
  const c = por('vivienda', {}, { 'palabras.json': { ...INDICE, trozos: { indice: 2, titulares: 1 } }, 'palabras-b-001.json': TROZO }), lista = () => c.api.estPantallaComunidades().lista;
  const otro = c.api.estTrozo('habitatge', 2);
  assert.notEqual(otro, c.api.estTrozo('vivienda', 2)); assert.match(lista(), /c:Madrid/);
  c.api.ficheros.set(`palabras-b-00${otro}.json`, { datos: { ...TROZO, generado: '2026-12-29T03:00:00+01:00', p: {} }, en: Date.now() });
  assert.doesNotMatch(lista(), /c:Madrid/); assert.match(lista(), new RegExp(`reintentar-fichero" data-valor="[^"]*palabras-b-00${otro}.json`));
});

test('por comunidad: con los ficheros de noches distintas no hay cifra, y se reintentan juntos', () => {
  const { lista, detalle } = por('vivienda', {}, { 'palabras-comunidades.json': { generado: 'ayer', periodo: INDICE.periodo, comunidades: COM.comunidades } }).api.estPantallaComunidades();
  assert.match(lista, /reintentar-fichero" data-valor="palabras-b-000.json palabras-comunidades.json"/); assert.doesNotMatch(lista, /est-com"/); assert.equal(detalle, '');
});

test('por comunidad: donde se publica en dos idiomas, sus palabras dicen de cuál salen', () => {
  const titulo = com => texto(por('vivienda', { sel: 'c:' + com }).api.estPantallaComunidades().detalle.match(/<h3 class="est-tit">.*?<\/h3>/)[0]);
  assert.equal(titulo('Galicia'), 'Palabras que usa más, por mil titulares · prensa en español'); assert.equal(titulo('Madrid'), 'Palabras que usa más, por mil titulares');
});

test('por comunidad: un cero lleva su 0,0 y ninguna barra', () => {
  const i = TROZO.medios.indexOf('farodevigo.es');
  const { lista } = por('feijoo', {}, { 'palabras-b-000.json': { ...TROZO, p: { feijoo: { ...TROZO.p.feijoo, d: [i, 900, 0] } } } }).api.estPantallaComunidades();
  assert.match(texto(filaDe(lista, 'Asturias')), /^Asturias 0,0$/); assert.doesNotMatch(filaDe(lista, 'Asturias'), /<i /); assert.match(filaDe(lista, 'Galicia'), /<i /);
});

test('por comunidad: el detalle da cifra, margen y recuento, o por qué no la hay; con sus palabras', () => {
  const madrid = por('vivienda', { sel: 'c:Madrid' }).api.estPantallaComunidades().detalle;
  assert.match(texto(madrid), /^Madrid «vivienda» Por mil titulares 31,4 .*24,8 – 39,9.*46 de 1\.463/); assert.match(lineas(madrid)[0], /^Cercanías 13,7 0,13$/);
  const rioja = por('vivienda', { sel: 'c:La Rioja' }).api.estPantallaComunidades().detalle;
  assert.match(texto(rioja), /Pocos datos: 99 % de los titulares son de «[^»]+»/); assert.doesNotMatch(texto(rioja), /Por mil titulares \d/);
  // Sin elegir ninguna, al lado va la primera; en móvil, ninguna, y la elegida va en la hoja.
  assert.match(texto(por('vivienda').api.estPantallaComunidades().detalle), /^Madrid/);
  const movil = por('vivienda'); movil.movil = true; assert.equal(movil.api.estPantallaComunidades().ficha, ''); movil.api.s.sel = 'c:Madrid';
  const m = movil.api.estPantallaComunidades(); assert.equal(m.detalle, ''); assert.match(texto(m.ficha), /^Madrid/);
});

test('por comunidad: desde un grupo, su comunidad y la última palabra o la primera sugerencia; repintar y cambiar de palabra no la quitan', () => {
  for (const movil of [false, true]){
    const c = contexto('medios'); c.movil = movil; c.api.s.sel = movil ? '' : 'g:Regional · Galicia';
    c.api.estVerPorComunidad('g:Regional · Galicia'); c.api.pintarEstadisticas();
    assert.deepEqual([c.api.s.vista, c.api.s.sel], ['comunidades', 'c:Galicia']); assert.match(c.partes['.est-contenido'].innerHTML, /«vivienda» por comunidad/);
    assert.match(c.partes[movil ? '.est-hoja' : '.est-detalle'].innerHTML, /Galicia<\/h2>/); assert.equal(c.partes['.est-hoja'].open, movil);
    assert.match(c.api.estBarra(), /data-est="salir-comunidades"[^>]*>‹ Regional · Galicia</); assert.match(c.api.estBarra(), /data-valor="medios" aria-current="page"/);
    c.api.estElegirPalabra('percebe', 'percebe'); assert.deepEqual([c.api.s.vista, c.api.s.sel], ['comunidades', 'c:Galicia']); assert.match(c.partes['.est-contenido'].innerHTML, /«percebe» por comunidad/);
    c.api.estSalirDeComunidades(); assert.deepEqual([c.api.s.vista, c.api.s.sel], ['medios', movil ? '' : 'g:Regional · Galicia']);
    // La última vista manda sobre la sugerencia; la familia entera no elige comunidad.
    c.api.estVerPorComunidad('f:Regional'); assert.equal(c.api.s.sel, ''); assert.match(c.partes['.est-contenido'].innerHTML, /«percebe» por comunidad/);
  }
});

test('por comunidad: al volver a «Medios» la lista sigue donde estaba; un fallo del día no sale aquí', () => {
  const c = contexto('medios'), clave = 'g:Regional · Galicia'; let visto = 0;
  c.document.querySelectorAll = q => /por-comunidad/.test(q) ? [{ dataset: { valor: clave }, scrollIntoView(){ visto++; }, focus(){ c.foco = 'boton'; } }] : [];
  c.window.scrollY = 812; c.api.s.error = true; c.api.pintarEstadisticas(); assert.match(c.partes['.est-estado'].innerHTML, /Error/);
  c.api.estVerPorComunidad(clave); c.window.scrollY = 0; assert.equal(c.partes['.est-estado'].innerHTML, '');
  c.api.estSalirDeComunidades(); assert.deepEqual([c.window.scrollY, visto, c.foco], [812, 1, 'boton']);
});

test('por comunidad: desde una ficha se vuelve a ella, y pulsar una palabra del detalle abre la suya', () => {
  const c = contexto('palabras'); c.api.s.palabras = [{ k: 'percebe', t: 'percebe' }]; c.api.estVerPorComunidad('');
  assert.match(c.api.estBarra(), /data-est="ver-palabra"[^>]*>‹ «percebe»</); assert.match(c.api.estBarra(), /data-valor="palabras" aria-current="page"/);
  c.api.estVerPalabra(''); assert.deepEqual([c.api.s.vista, c.api.s.palabras[0].k], ['palabras', 'percebe']);
  c.api.estVerPorComunidad(''); c.api.estVerPalabra('celta', 'Celta'); assert.deepEqual([c.api.s.vista, c.api.s.sel, c.api.s.palabras[0].k], ['palabras', '', 'celta']);
});

test('por comunidad: se piden solo sus ficheros; lo que falta o falla se dice', () => {
  const c = por('percebe'); assert.deepEqual([...c.api.estFicherosQueTocan()].sort(), ['palabras-b-000.json', 'palabras-comunidades.json', 'palabras.json']);
  const ver = f => por('vivienda', {}, f).api.estPantallaComunidades().lista;
  assert.match(ver({ 'palabras-comunidades.json': null }), /Cargando/i); assert.match(ver({ 'palabras-comunidades.json': { error: true } }), /reintentar-fichero" data-valor="palabras-comunidades.json"/);
  assert.match(ver({ 'palabras-comunidades.json': { nulo: true } }), /reintentar-fichero/); assert.match(ver({ 'palabras-b-000.json': { error: true } }), /reintentar-fichero" data-valor="palabras-b-000.json"/);
  assert.match(por('zurullo').api.estPantallaComunidades().lista, /1 titular/); assert.match(por('nada').api.estPantallaComunidades().lista, /0 titulares/);
  // Mientras se escribe, las sugerencias son las de «Palabras».
  assert.match(por('vivienda', { escrito: 'perc' }).api.estPantallaComunidades().lista, /data-est="palabra" data-valor="perc"/);
  assert.throws(() => c.api.validarFicheroEstadisticas('palabras-comunidades.json', { generado: 'x' }));
});
