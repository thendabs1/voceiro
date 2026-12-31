import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenizeQuery, normalize, normDomain } from '../../shared/parser.js';
import { interpretarConsulta, paraPrensa } from '../../shared/busqueda/consulta.js';
import { I18N } from '../../front/idiomas/index.js';
import { compilarRegla } from '../../shared/busqueda/reglas.js';
import * as numeros from '../../shared/estadisticas/numeros.js';
import * as comparar from '../../shared/estadisticas/comparar.js';
import * as comunidades from '../../shared/estadisticas/comunidades.js';
import * as variantes from '../../shared/estadisticas/variantes.js';

const codigo = ['14-estadisticas-agenda.js', '14-estadisticas-medios.js', '14-estadisticas-noticias.js', '14-estadisticas-temas.js', '14-estadisticas-buscador.js', '14-estadisticas-palabras.js', '14-estadisticas-comparar.js', '14-estadisticas-comunidades.js', '14-estadisticas.js'].map(f => readFileSync(new URL('../../front/app/' + f, import.meta.url), 'utf8')).join('');
const catalogo = {
  'a.es': { n: 'A', g: 'Nacional' }, 'b.es': { n: 'B', g: 'Nacional' },
  'c.gal': { n: 'C', g: 'Regional · Galicia' }, 'd.es': { n: 'D', g: 'Nacional' },
};
const indice = () => ({ generado: '2026-10-24T04:00:00+02:00', medios: catalogo,
  dias: [{ fecha: '2026-10-23' }, { fecha: '2026-10-22' }], serie_dias: ['2026-10-22', '2026-10-23'],
  serie: { 'a.es': { titulares: [null, 0] }, 'b.es': { titulares: [2, 3] } },
});
const dia = fecha => ({ fecha, medios: fecha === '2026-10-22' ? { 'b.es': { pub: { titulares: 2 } } } : { 'a.es': { pub: { titulares: 0 } }, 'b.es': { pub: { titulares: fecha === '2026-10-24' ? 4 : 3 } } } });
const copia = v => JSON.parse(JSON.stringify(v));
function contexto(){
  const c = { ...numeros, ...comparar, ...comunidades, ...variantes, tokenizeQuery, normalize, normDomain, compilarRegla, ACCES: { lang: 'es' }, TextEncoder, Intl, Date, AbortController, AbortSignal, structuredClone, URL,
    DATA_BASE: 'https://datos.example', BACKENDS: { cf: { data: 'https://datos.example' }, deno: { data: 'https://alternativo.example' } },
    PRESETS: { lista: [], activo: '' }, PRESET_ACTIVO: false,
  };
  c.movil = false; c.matchMedia = () => ({ matches: c.movil });
  runInNewContext(codigo + '\nthis.api = { s: ESTADISTICAS, estLineaALaVista, seleccionEstadisticas, ordenEstadisticas, validarIndiceEstadisticas, cargarEstadisticas, pedirEstadisticas, cerrarEstadisticas, familiasEstadisticas, estAmbito, estDominios, estDominiosDe, estBarra, estFiltrosMedios, estEstado, estParrilla, estFilas, estDetalle, estDatos, estMayorDiferencia, estSinLeerEn, estRango, estSeleccionar, estVolverTotal, estHoras, estCuadran, estTemas, estDetalleTema, estTemaAbierto, estPantallaPalabras, estElegidas, estElegirPalabra, estComparar, estQuitarPalabra, estPropias, estNoticia, estMontarNoticias, estPedirFicheros, estFicherosQueTocan, estAbrirTema, estCerrarDetalle, abrirEstadisticas, estPantallaTemas, estRenovar, estConDatos, estTrozo, wireEstadisticas, ficheros: EST_FICHEROS, pintar: pintarEstadisticas }; pintarEstadisticas = () => {};', c);
  const s = c.api.s;
  s.vista = 'medios'; s.abierto = true; s.fecha = '2026-10-23';
  return c;
}

test('un modo resuelve grupos, incluidos y priorizados; ignore gana, las palabras no añaden medios', () => {
  const { api } = contexto();
  const modo = { grupos: ['Nacional'], palabras: ['grupo:Regional'], overrides: { 'a.es': 'ignore', 'c.gal': 'include', 'externo.es': 'first' } };
  const modos = [{ id: 'm', ...modo }, { id: 'p', grupos: [], palabras: ['vivienda'] }];
  assert.deepEqual(copia(api.seleccionEstadisticas(catalogo, 'modo:m', modos)), ['b.es', 'c.gal', 'd.es', 'externo.es']);
  assert.deepEqual(copia(api.seleccionEstadisticas(catalogo, 'modo:p', modos)), []);
  assert.deepEqual(copia(api.seleccionEstadisticas(catalogo, 'modo:borrado', modos)), []);
});

test('un modo que sigue temas en todas las fuentes conserva ese ámbito en estadísticas', () => {
  const { api } = contexto();
  const modos = [{ id: 't', regla: { v: 1, fuentes: 'todas' }, palabras: ['vivienda'], overrides: { 'a.es': 'ignore' } }];
  assert.deepEqual(copia(api.seleccionEstadisticas(catalogo, 'modo:t', modos)), ['b.es', 'c.gal', 'd.es']);
});

test('el ámbito sigue al modo activo hasta que se elige otro; un modo borrado vuelve a él', () => {
  const c = contexto();
  c.api.s.indice = indice();
  c.PRESETS.lista = [{ id: 'm', grupos: ['Nacional'], overrides: { 'a.es': 'ignore' } }, { id: 'n', grupos: [], overrides: { 'c.gal': 'include' } }];
  assert.equal(c.api.estAmbito(), 'todos');
  c.PRESETS.activo = 'm'; c.PRESET_ACTIVO = true;
  assert.deepEqual(copia(c.api.estDominios()), ['b.es', 'd.es']);
  c.api.s.ambito = 'modo:n';
  assert.deepEqual(copia(c.api.estDominios()), ['c.gal']);
  c.PRESETS.lista.pop();
  assert.equal(c.api.estAmbito(), 'modo:m');
  c.api.s.ambito = 'grupo:Regional';
  assert.deepEqual(copia(c.api.estDominios()), ['c.gal']);
});

test('la orden usa el último destino, respeta las comillas y conserva filtros para el feed y la prensa', () => {
  const { api } = contexto();
  const orden = api.ordenEstadisticas('"stats:a.es" stats:b.es vivienda grupo:Nacional estadisticas:"A"');
  assert.equal(orden.destino, 'A');
  assert.equal(orden.resto, '"stats:a.es" vivienda grupo:Nacional');
  assert.equal(api.ordenEstadisticas('estadísticas vivienda'), null);
  assert.equal(api.ordenEstadisticas('stats:').destino, '');
  assert.equal(api.ordenEstadisticas('vivienda estadisticas:"El Pa').resto, 'vivienda');
  assert.equal(api.ordenEstadisticas('"mención stats:a.es"'), null);
  const consulta = interpretarConsulta(api.ordenEstadisticas('vivienda stats:a.es grupo:Nacional').resto, { catalogo });
  assert.equal(consulta.pasa({ dominio: 'a.es', titular: 'Nueva vivienda' }), true);
  assert.doesNotMatch(JSON.stringify(paraPrensa(consulta)), /stats:/);
});

test('el formato incompatible se rechaza antes de usar datos parciales', () => {
  const { api } = contexto();
  assert.equal(api.validarIndiceEstadisticas(indice()).dias.length, 2);
  assert.throws(() => api.validarIndiceEstadisticas({ ...indice(), serie_dias: ['2026-02-30'] }));
  assert.throws(() => api.validarIndiceEstadisticas({ ...indice(), serie: { 'a.es': { titulares: [1] } } }));
});

test('carga bajo demanda y reutiliza el día; una fecha fuera de la ventana pasa a la última', async () => {
  const c = contexto(), pedidos = [];
  c.fetch = async url => { pedidos.push(url); return { ok: true, json: async () => url.endsWith('estadisticas.json') ? indice() : dia('2026-10-23') }; };
  await c.api.cargarEstadisticas();
  await c.api.cargarEstadisticas();
  assert.equal(pedidos.length, 2);
  c.api.s.fecha = '2026-09-01';
  await c.api.cargarEstadisticas();
  assert.equal(pedidos.length, 2); assert.equal(c.api.s.fecha, '2026-10-23'); assert.equal(c.api.s.dia.fecha, '2026-10-23');
});

test('una renovación fallida conserva juntos el índice y el detalle anteriores', async () => {
  const c = contexto(), anterior = indice(), detalle = dia('2026-10-23');
  c.api.s.indice = anterior; c.api.s.dia = detalle;
  c.fetch = async url => {
    if (url.endsWith('estadisticas.json')) return { ok: true, json: async () => ({ ...indice(), generado: '2026-10-24T05:00:00+02:00' }) };
    throw new Error('sin red');
  };
  await c.api.cargarEstadisticas(true);
  assert.equal(c.api.s.indice, anterior); assert.equal(c.api.s.dia, detalle); assert.equal(c.api.s.error, true);
});

test('sin nada anterior, si falla el fichero del día queda la parrilla y se puede reintentar', async () => {
  const c = html(contexto()); let falla = true;
  c.api.s.fecha = ''; c.api.s.destino = 'B';
  c.fetch = async url => {
    if (url.endsWith('estadisticas.json')) return { ok: true, json: async () => indice() };
    return { ok: !falla, status: 503, json: async () => dia('2026-10-23') };
  };
  await c.api.cargarEstadisticas();
  assert.equal(c.api.s.error, true); assert.equal(c.api.s.fecha, '2026-10-23'); assert.equal(c.api.s.sel, 'm:b.es');
  assert.match(c.api.estParrilla(), /data-valor="g:Nacional"/);
  assert.match(c.api.estDetalle('m:b.es'), /estErrorDia.*data-est="reintentar"/);
  falla = false;
  await c.api.cargarEstadisticas();
  assert.equal(c.api.s.error, false); assert.doesNotMatch(c.api.estDetalle('m:b.es'), /estErrorDia/);
});

test('al renovar, quien miraba el último día pasa al nuevo; quien eligió otro se queda', async () => {
  const nuevo = () => ({ ...indice(), generado: '2026-10-25T04:00:00+02:00', dias: ['2026-10-24', '2026-10-23', '2026-10-22'].map(fecha => ({ fecha })),
    serie_dias: ['2026-10-22', '2026-10-23', '2026-10-24'], serie: { 'a.es': { titulares: [null, 0, 0] }, 'b.es': { titulares: [2, 3, 4] } } });
  for (const [mirado, queda] of [['2026-10-23', '2026-10-24'], ['2026-10-22', '2026-10-22']]){
    const c = contexto();
    c.api.s.indice = indice(); c.api.s.fecha = mirado;
    c.fetch = async url => ({ ok: true, json: async () => url.endsWith('estadisticas.json') ? nuevo() : dia(url.match(/\d{4}-\d\d-\d\d/)[0]) });
    await c.api.cargarEstadisticas(true);
    assert.equal(c.api.s.fecha, queda);
  }
});

test('una respuesta tardía no cambia la nueva fecha ni borra su resultado', async () => {
  const c = contexto(), pendientes = new Map();
  c.api.s.indice = indice();
  c.fetch = url => new Promise(resolve => pendientes.set(url.split('/').at(-1), resolve));
  const primera = c.api.cargarEstadisticas();
  c.api.s.fecha = '2026-10-22';
  const segunda = c.api.cargarEstadisticas();
  pendientes.get('estadisticas-dia-2026-10-22.json')({ ok: true, json: async () => dia('2026-10-22') });
  await segunda;
  pendientes.get('estadisticas-dia-2026-10-23.json')({ ok: true, json: async () => dia('2026-10-23') });
  await primera;
  assert.equal(c.api.s.dia.fecha, '2026-10-22'); assert.equal(c.api.s.error, false);
});

test('si falla un backend se prueba el alternativo, pero abortar no provoca otra petición', async () => {
  const c = contexto(), urls = [];
  c.fetch = async url => { urls.push(url); return { ok: !url.startsWith('https://datos.'), status: 500, json: async () => indice() }; };
  await c.api.pedirEstadisticas('estadisticas.json', new AbortController().signal);
  assert.equal(urls.length, 2);
  const controller = new AbortController();
  c.fetch = async () => { controller.abort(); throw new Error('abort'); };
  await assert.rejects(c.api.pedirEstadisticas('estadisticas.json', controller.signal));
  assert.equal(urls.length, 2);
});

test('cerrar cancela la carga, devuelve foco y scroll y conserva los filtros del feed', () => {
  const c = contexto(); let foco = false, scroll;
  c.api.s.origen = { isConnected: true, getClientRects: () => [1], focus: () => { foco = true; } };
  c.api.s.scroll = 730; c.api.s.controller = new AbortController();
  c.window = { scrollTo: p => { scroll = p.top; } };
  c.api.cerrarEstadisticas();
  assert.equal(c.api.s.abierto, false); assert.equal(c.api.s.controller.signal.aborted, true);
  assert.equal(foco, true); assert.equal(scroll, 730);
});

const html = c => { c.escapeHtml = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  c.t = (k, vars) => k + (vars ? JSON.stringify(vars) : ''); c.ico = () => ''; c.normalize = normalize; return c; };

test('sin día elegido se abre el último calculado, no hoy', async () => {
  const c = contexto(), pedidos = [];
  c.api.s.fecha = '';
  c.fetch = async url => { pedidos.push(url); return { ok: true, json: async () => url.endsWith('estadisticas.json') ? indice() : dia('2026-10-23') }; };
  await c.api.cargarEstadisticas();
  assert.equal(c.api.s.fecha, '2026-10-23'); assert.equal(c.api.s.dia.fecha, '2026-10-23');
  assert.match(pedidos[1], /estadisticas-dia-2026-10-23\.json$/);
});

// ── Hechos ──
// 30 días desde el lunes 30 de noviembre de 2026; el 29 es el martes 29 de diciembre.
const TREINTA = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 10, 30 + i)).toISOString().slice(0, 10));
const serieDe = (f, { ok = () => 70, pasadas = () => 77 } = {}) => ({ titulares: TREINTA.map((_, i) => f(i)), pasadas: TREINTA.map((_, i) => pasadas(i)), ok: TREINTA.map((_, i) => ok(i)) });
const finde = i => i % 7 > 4;
function ventana(series, grupos = {}){
  const c = html(contexto());
  c.api.s.indice = { generado: '2026-12-30T12:00:23+01:00', dias: TREINTA.map((fecha, i) => ({ fecha, cerrado: i < 27 })).reverse(), serie_dias: TREINTA, serie: series,
    medios: Object.fromEntries(Object.keys(series).filter(d => grupos[d] !== null).map(d => [d, { n: d.toUpperCase(), g: grupos[d] || 'Nacional' }])) };
  c.api.s.fecha = TREINTA[29];
  return c;
}

test('lo habitual es la mediana de los otros mismos días de la semana, sin los que no se pudieron leer', () => {
  const { api } = ventana({ 'a.es': serieDe(i => finde(i) ? 20 : i === 29 ? 5 : 100), 'b.es': serieDe(i => ({ 1: 10, 8: 20, 15: 40, 22: 90 })[i] ?? 0),
    // Lo que se rescata de un día sin lecturas no dice lo que publica el medio.
    'c.es': serieDe(i => i === 8 ? 3 : 100, { ok: i => i === 8 ? 0 : 77 }), 'd.es': serieDe(i => i < 21 ? null : 100, { pasadas: i => i < 21 ? 0 : 77, ok: i => i < 21 ? 0 : 77 }) });
  assert.equal(api.estDatos(['a.es'])[27].habitual, 20); assert.equal(api.estDatos(['a.es'])[29].habitual, 100);
  assert.equal(api.estDatos(['b.es'])[29].habitual, 30);
  assert.equal(api.estDatos(['c.es'])[29].habitual, 100);
  assert.equal(api.estDatos(['a.es', 'b.es'])[29].habitual, 130);
  // Con un solo día comparable no hay referencia ni se pinta.
  assert.equal(api.estDatos(['d.es'])[29].habitual, null); assert.doesNotMatch(api.estDetalle('m:d.es'), /<dt>estHabitual|<dt>estDiferencia/);
  assert.match(api.estDetalle('m:a.es'), /<dt>estTitulares, mar, 29 dic<\/dt><dd>5<\/dd><\/div><div><dt>estHabitual\{&quot;dia&quot;:&quot;martes&quot;\}<\/dt><dd>100<\/dd><\/div><div><dt>estDiferencia<\/dt><dd>−95\s%<\/dd>/);
});

test('un grupo compara los mismos medios en los dos lados: ni los no leídos ni los que no tienen habitual', () => {
  const { api } = ventana({ 'a.es': serieDe(i => i === 29 ? 50 : 100), 'b.es': serieDe(i => i === 29 ? null : 300, { ok: i => i === 29 ? 0 : 77 }),
    'nuevo.es': serieDe(i => i < 28 ? null : 40, { pasadas: i => i < 28 ? 0 : 77, ok: i => i < 28 ? 0 : 77 }) });
  const ds = ['a.es', 'b.es', 'nuevo.es'];
  assert.equal(api.estDatos(ds)[29].titulares, 90);
  assert.deepEqual(copia(api.estDatos(ds)[29]), { titulares: 90, habitual: 100, diferencia: -50, comparados: 1, tono: 'muy-baja' });
  assert.match(api.estDetalle(''), /estComparados<\/dt><dd>estNDe\{&quot;n&quot;:&quot;1&quot;,&quot;total&quot;:&quot;3&quot;\}/);
  // El medio sin leer conserva lo habitual como referencia, sin diferencia.
  assert.deepEqual(copia(api.estDatos(['b.es'])[29]), { titulares: null, habitual: 300, diferencia: null, comparados: 0, tono: 'sin-leer' });
});

test('el color sale de la diferencia, con los límites de la leyenda; con un habitual menor de 10 no hay color ni puesto', () => {
  const casos = { 0: 'muy-baja', 50: 'muy-baja', 51: 'baja', 70: 'baja', 71: 'parecido', 149: 'parecido', 150: 'alta', 199: 'alta', 200: 'muy-alta' };
  for (const [n, tono] of Object.entries(casos)){
    const { api } = ventana({ 'a.es': serieDe(i => i === 29 ? Number(n) : 100) });
    assert.equal(api.estDatos(['a.es'])[29].tono, tono, n);
  }
  const { api } = ventana({ 'a.es': serieDe(i => i === 29 ? 40 : 9), 'b.es': serieDe(i => i === 29 ? 5 : 10) });
  assert.equal(api.estDatos(['a.es'])[29].tono, 'sin-comparar'); assert.equal(api.estDatos(['b.es'])[29].tono, 'muy-baja');
  assert.deepEqual(copia(api.estMayorDiferencia(['a.es', 'b.es'], 29)), ['b.es']);
  assert.match(api.estParrilla(), /<ul class="est-ley"><li>estDifHabitual<\/li><li><i class="est-c muy-baja" aria-hidden="true"><\/i>≤ −50\s%<\/li>.*−49\s% … −30\s%.*−29\s% … \+49\s%.*\+50\s% … \+99\s%.*≥ \+100\s%/);
});

test('la lista de arriba: los no leídos y, detrás, de mayor a menor diferencia, de más o de menos; diez y ver el resto', () => {
  const caido = { ok: i => i === 29 ? 0 : 77 }, en29 = (n, h = 100) => serieDe(i => i === 29 ? n : h);
  const c = ventana({ 'a.es': en29(80), 'b.es': en29(190), 'c.es': en29(0), 'd.es': serieDe(i => i === 29 ? null : 3, caido), 'e.es': serieDe(i => i === 29 ? null : 50, caido), 'f.es': en29(0, 200) });
  assert.deepEqual(copia(c.api.estMayorDiferencia(c.api.estDominios(), 29)), ['e.es', 'd.es', 'f.es', 'c.es', 'b.es', 'a.es']);
  assert.match(c.api.estFilas(), /<h3 class="est-sec">estMayorDiferencia<\/h3>/);
  const muchos = ventana(Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`m${i}.es`, en29(i)])));
  const lista = () => muchos.api.estFilas().match(/data-zona="diferencia"/g).length;
  assert.equal(lista(), 10); assert.match(muchos.api.estFilas(), /data-est="mas" data-valor="diferencia" aria-expanded="false">estVerTodos/);
  muchos.api.s.abiertos.add('diferencia'); assert.equal(lista(), 15);
});

test('«Sin leer» reúne los medios sin una lectura buena ese día, aunque suelan publicar poco o haya titulares rescatados', () => {
  const caido = { ok: i => i === 29 ? 0 : 77 };
  const c = ventana({ 'a.es': serieDe(i => i === 29 ? null : 3, caido), 'b.es': serieDe(i => i === 29 ? 4 : 100, caido), 'c.es': serieDe(i => i === 29 ? 0 : 100) });
  assert.deepEqual(copia(c.api.estSinLeerEn(['a.es', 'b.es', 'c.es'], 29)), ['b.es', 'a.es']);
  assert.match(c.api.estFilas(), /data-valor="m:a\.es" data-zona="diferencia"[\s\S]*?<span class="est-v">—<\/span>\s*<span class="est-p">estsinleer</);
  assert.match(c.api.estDetalle('m:a.es'), /<dd>estSinLeer<\/dd>/); assert.match(c.api.estDetalle('m:b.es'), /<dd>4<\/dd>[\s\S]*<dd>estSinLeer<\/dd>/);
  assert.match(c.api.estDetalle(''), /estMediosSinLeer<\/dt><dd>2</);
  c.api.s.fecha = TREINTA[28];
  assert.doesNotMatch(c.api.estFilas(), /estsinleer/);
});

test('un hueco no es un cero: leído sin titulares cuenta 0; sin lecturas, no cuenta', () => {
  const { api } = ventana({ 'a.es': serieDe(i => i === 29 ? null : 100), 'b.es': serieDe(() => null, { ok: () => 0, pasadas: () => 0 }) });
  assert.equal(api.estDatos(['a.es'])[29].titulares, 0); assert.equal(api.estDatos(['b.es'])[29].titulares, null); assert.equal(api.estDatos(['a.es', 'b.es'])[29].titulares, 0);
  assert.match(api.estDetalle('m:a.es'), /<dd>0<\/dd>/); assert.match(api.estDetalle('m:b.es'), /<dd>estSinDatos<\/dd>/);
  api.s.consulta = 'b.es'; assert.equal(api.estFilas().match(/est-c hueco/g).length, 30);
  api.s.consulta = 'a.es'; assert.doesNotMatch(api.estFilas(), /hueco|sin-leer"/);
});

// ── Pantalla ──
test('el total del día va junto al de una semana antes, cada uno con lo que faltó por leer, y los grupos suman lo mismo', () => {
  const c = ventana({ 'a.es': serieDe(i => i === 29 ? 80 : 100), 'b.gal': serieDe(i => i === 29 ? 60 : i === 22 ? null : 100, { ok: i => i === 22 ? 0 : 77 }), 'viejo.es': serieDe(() => 0) }, { 'b.gal': 'Regional · Galicia', 'viejo.es': null });
  const p = c.api.estParrilla();
  assert.match(p, /<h2[^>]*>estGuardados · estTodos · mar, 29 dic<\/h2>/);
  assert.match(p, /<dt>estTitulares<\/dt><dd>140<\/dd><\/div><div><dt>estSemanaAntes, mar, 22 dic · estsinleer: 1<\/dt><dd>100<\/dd><\/div><div><dt>estConTitulares<\/dt><dd>2<\/dd><\/div><\/dl>/);
  const v = [...p.matchAll(/data-valor="(|g:[^"]+)"[\s\S]*?class="est-v">([^<]+)</g)].map(m => [m[1], m[2]]);
  assert.deepEqual(v, [['', '140'], ['g:Nacional', '80'], ['g:Regional · Galicia', '60'], ['g:estSinSeguimiento', '0']]);
  // La primera semana de la ventana no tiene otra detrás.
  c.api.s.fecha = TREINTA[3]; assert.doesNotMatch(c.api.estParrilla(), /estSemanaAntes/);
});

test('las barras del detalle llevan la marca de lo habitual, y cada día se lee sin el color', () => {
  const c = ventana({ 'a.es': serieDe(i => i === 29 ? 50 : 200) });
  const barra = c.api.estDetalle('m:a.es').match(/<button[^>]*data-zona="barras"[\s\S]*?<\/button>/g)[29];
  assert.match(barra, /class="muy-baja"/); assert.match(barra, /--est-valor:25%"><i><\/i><u style="bottom:100%"><\/u>/);
  assert.match(barra, /aria-label="mar, 29 dic: 50 esttitulares · esthabitualcorto: 200 · −75\s%"/);
  assert.match(c.api.estFilas(), /class="est-v">50<\/span>\s*<span class="est-p">−75\s%</);
});

test('los textos del panel son etiquetas, no frases', () => {
  for (const [idioma, textos] of Object.entries(I18N)) for (const [clave, texto] of Object.entries(textos))
    if (/^est[A-Z]/.test(clave)) assert.ok(!/[.!?]$/.test(texto) && texto.length <= 50, `${idioma}: ${clave}`);
});

test('el árbol va de familia a grupo y medio, plegado y de más a menos titulares', () => {
  const c = ventana({ 'a.es': serieDe(() => 10), 'b.gal': serieDe(() => 20), 'c.cat': serieDe(() => 30), 'd.cat': serieDe(() => 40) },
    { 'b.gal': 'Regional · Galicia', 'c.cat': 'Regional · Cataluña', 'd.cat': 'Regional · Cataluña' });
  const filas = () => [...c.api.estFilas().matchAll(/data-valor="([^"]+)" data-zona="arbol"/g)].map(m => m[1]);
  assert.deepEqual(filas(), ['f:Regional', 'g:Nacional']);
  c.document = { querySelector: () => ({}) };
  c.api.estSeleccionar('f:Regional');
  assert.equal(c.api.s.sel, 'f:Regional');
  assert.deepEqual(filas(), ['f:Regional', 'g:Regional · Cataluña', 'g:Regional · Galicia', 'g:Nacional']);
  c.api.estSeleccionar('g:Regional · Cataluña'); c.api.estSeleccionar('g:Nacional');
  assert.deepEqual(filas(), ['f:Regional', 'g:Regional · Cataluña', 'm:d.cat', 'm:c.cat', 'g:Regional · Galicia', 'g:Nacional', 'm:a.es']);
  // Volver a un grupo abierto lo enseña; otra pulsación lo pliega.
  c.api.estSeleccionar('f:Regional'); assert.ok(c.api.s.abiertos.has('f:Regional'));
  c.api.estSeleccionar('f:Regional'); assert.ok(!c.api.s.abiertos.has('f:Regional'));
  // En móvil el grupo solo se despliega: la hoja es para los medios.
  c.movil = true; c.api.s.sel = '';
  c.api.estSeleccionar('f:Regional'); assert.equal(c.api.s.sel, ''); assert.ok(c.api.s.abiertos.has('f:Regional'));
});

test('buscar filtra por nombre o dominio dentro de la selección, sin tocar el campo', () => {
  const c = ventana({ 'a.es': serieDe(() => 10), 'b.es': serieDe(() => 20), 'c.gal': serieDe(() => 30) }, { 'c.gal': 'Regional · Galicia' });
  c.api.s.consulta = '.es';
  const f = c.api.estFilas();
  assert.deepEqual([...f.matchAll(/data-valor="([^"]+)"/g)].map(m => m[1]), ['m:b.es', 'm:a.es']);
  assert.doesNotMatch(f, /est-buscar-medio/);
  c.api.s.consulta = 'gal'; c.api.s.ambito = 'grupo:Nacional';
  assert.match(c.api.estFilas(), /estSinMedios/);
});

test('en móvil se ven 14 días, siempre con el consultado dentro', () => {
  const c = ventana({ 'a.es': serieDe(() => 10) });
  assert.equal(c.api.estRango().length, 30);
  c.movil = true;
  const extremos = i => { c.api.s.fecha = TREINTA[i]; const r = c.api.estRango(); return [r[0], r.at(-1), r.length]; };
  assert.deepEqual(extremos(29), [16, 29, 14]); assert.deepEqual(extremos(16), [16, 29, 14]);
  assert.deepEqual(extremos(15), [2, 15, 14]); assert.deepEqual(extremos(0), [0, 13, 14]);
});

test('la barra se mueve entre días con fichero de la ventana y avisa del provisional', () => {
  const c = ventana({ 'a.es': serieDe(() => 10) });
  c.api.s.indice.dias = [{ fecha: TREINTA[29], cerrado: false }, { fecha: TREINTA[20], cerrado: true }, { fecha: TREINTA[10], cerrado: true }, { fecha: '2026-10-01', cerrado: true }];
  assert.match(c.api.estBarra(), /est-revisable/);
  assert.match(c.api.estBarra(), /id="est-dia-siguiente"[^>]*disabled/);
  c.api.s.fecha = TREINTA[20];
  assert.match(c.api.estBarra(), new RegExp(`id="est-dia-anterior"[^>]*data-valor="${TREINTA[10]}"`));
  assert.match(c.api.estBarra(), new RegExp(`id="est-dia-siguiente"[^>]*data-valor="${TREINTA[29]}"`));
  assert.doesNotMatch(c.api.estBarra(), /est-revisable/);
  c.api.s.fecha = TREINTA[10];
  assert.match(c.api.estBarra(), /id="est-dia-anterior"[^>]*disabled/);
});

test('el detalle: barras de 30 días con el consultado marcado, y solo él en el tabulador', () => {
  const c = ventana({ 'a.es': serieDe(() => 10) });
  c.api.s.indice.dias = c.api.s.indice.dias.filter(d => d.fecha !== TREINTA[3]);
  const barras = c.api.estDetalle('m:a.es').match(/<button[^>]*data-zona="barras"[^>]*>/g);
  assert.equal(barras.length, 30);
  assert.match(barras[29], /tabindex="0" aria-current="date"/); assert.match(barras[3], /tabindex="-1" disabled/);
  assert.equal(barras.filter(b => b.includes('tabindex="0"')).length, 1);
});

test('horas, secciones y recogida salen del fichero del día elegido, sin contadores a cero', () => {
  const c = ventana({ 'a.es': serieDe(() => 10), 'b.es': serieDe(() => 5) }), porHora = h => Array.from({ length: 24 }, (_, i) => i === h ? 3 : 0);
  c.api.s.dia = { fecha: TREINTA[29], medios: { 'b.es': { pub: { titulares: 3, por_hora: porHora(9) } },
    'a.es': { pub: { titulares: 3, fechas: { con_hora: 1 }, por_hora: porHora(14), primera: '06:55', ultima: '22:50', retraso_min: { p50: 54 }, secciones: { deportes: 2, 'mi-zona': 3 } },
      runs: { pasadas: 48, ok: 46, rescates: 0, racha_fallos_min: 0, errores: { 'HTTP 503': 2 }, ultimo_estado: 'fallo' } } } };
  const ficha = () => c.api.estDetalle('m:a.es');
  assert.match(ficha(), /estPorHora · mar, 29 dic<\/span><span>estMaximo\{&quot;n&quot;:&quot;3 \(14 h\)&quot;\}[\s\S]*estHoraEstimada<\/dt><dd>2</);
  assert.match(ficha(), /<dt>mi zona<\/dt><dd>3<\/dd><dt>deportes<\/dt><dd>2<\/dd>/);
  assert.match(ficha(), /06:55–22:50/); assert.match(ficha(), /54 min/);
  assert.match(ficha(), /estPasadasBuenas<\/dt><dd>estNDe\{&quot;n&quot;:&quot;46&quot;,&quot;total&quot;:&quot;48&quot;\}/);
  assert.match(ficha(), /estUltimaLectura<\/dt><dd>estFallida/); assert.match(ficha(), /<dt>HTTP 503<\/dt><dd>× 2<\/dd>/);
  assert.doesNotMatch(ficha(), /estRescates|estRachaFallos/);
  // Sin errores guardados, lo que respondió cada fuente; el rescate sí se cuenta.
  c.api.s.dia.medios['a.es'].runs = { pasadas: 48, ok: 48, rescates: 7, errores: {}, intentos: { RSS: { 'HTTP 403': 7, ok: 41 }, Scraping: { ok: 7 } }, ultimo_estado: 'ok' };
  assert.match(ficha(), /estRescates<\/dt><dd>7<\/dd>/); assert.match(ficha(), /<dt>RSS: HTTP 403<\/dt><dd>× 7<\/dd>/);
  assert.doesNotMatch(ficha(), /Scraping|estUltimaLectura/);
  // El total suma las horas de todos y no lleva recogida.
  assert.match(c.api.estDetalle(''), /9 h: 3[\s\S]*14 h: 3/); assert.doesNotMatch(c.api.estDetalle(''), /estRecogida/);
  // De otro día no se enseña nada de este.
  c.api.s.fecha = TREINTA[28];
  assert.doesNotMatch(ficha(), /estPorHora|estRecogida/);
  c.api.s.cargando = true; assert.match(ficha(), /estCargando/);
});

test('un medio que salió del catálogo está en «Todos» y conserva su detalle', () => {
  const c = ventana({ 'a.es': serieDe(() => 10), 'viejo.es': serieDe(() => 6) }, { 'viejo.es': null });
  assert.ok(c.api.estDominios().includes('viejo.es'));
  assert.match(c.api.estDetalle('m:viejo.es'), /viejo\.es · estSinSeguimiento/);
  assert.match(c.api.estDetalle('m:nunca.es'), /<dd>estSinDatos<\/dd>/);
  c.api.s.ambito = 'grupo:Nacional';
  assert.ok(!c.api.estDominios().includes('viejo.es'));
});

test('nombres, secciones, fuentes y errores del JSON se escapan', () => {
  const malo = '<img src=x onerror=alert(1)>', c = ventana({ 'a.es': serieDe(() => 10) }, { 'a.es': malo });
  c.api.s.indice.medios['a.es'].n = malo; c.api.s.abiertos.add('g:' + malo);
  c.api.s.dia = { fecha: TREINTA[29], medios: { 'a.es': { pub: { titulares: 4, secciones: { [malo]: 3, b: 1 }, fuentes: { [malo]: 4 } }, runs: { pasadas: 2, ok: 1, errores: { [malo]: 1 } } } } };
  const todo = c.api.estDetalle('m:a.es') + c.api.estParrilla() + c.api.estBarra();
  assert.doesNotMatch(todo, /<img/); assert.ok(todo.match(/&lt;img/g).length >= 6);
});

// ── Revisión de bc67efed ──
test('si entre las dos peticiones sale otra revisión, se vuelve a pedir el índice; si siguen sin cuadrar, no se mezclan', async () => {
  const c = html(contexto()), pedidos = [];
  const nuevo = { ...indice(), generado: '2026-10-24T05:00:00+02:00', serie: { ...indice().serie, 'b.es': { titulares: [2, 9] } } };
  const diaNuevo = { ...dia('2026-10-23'), medios: { ...dia('2026-10-23').medios, 'b.es': { pub: { titulares: 9 } } } };
  c.fetch = async url => { pedidos.push(url); const n = pedidos.filter(u => u.endsWith('estadisticas.json')).length;
    return { ok: true, json: async () => url.endsWith('estadisticas.json') ? (n > 1 ? nuevo : indice()) : diaNuevo }; };
  await c.api.cargarEstadisticas();
  assert.equal(c.api.s.indice.serie['b.es'].titulares[1], 9); assert.equal(c.api.s.dia.medios['b.es'].pub.titulares, 9); assert.equal(c.api.s.error, false);
  assert.equal(pedidos.length, 4);
  // El otro lado va retrasado y no se pone al día: la parrilla sigue, sin horas de otra revisión.
  const d = html(contexto());
  d.fetch = async url => ({ ok: true, json: async () => url.endsWith('estadisticas.json') ? indice() : diaNuevo });
  await d.api.cargarEstadisticas();
  assert.equal(d.api.s.dia, null); assert.equal(d.api.s.error, true); assert.match(d.api.estParrilla(), /g:Nacional/);
});

test('con la selección vacía el fallo se dice arriba, y un grupo que ya no existe no la deja vacía', () => {
  const c = ventana({ 'a.es': serieDe(() => 10) });
  c.PRESETS.lista = [{ id: 'p', nombre: 'P', grupos: [], palabras: ['vivienda'] }];
  c.api.s.ambito = 'modo:p'; c.api.s.error = true;
  assert.match(c.api.estEstado(c.api.estDetalle('')), /estErrorCarga.*data-est="reintentar"/);
  c.api.s.ambito = 'grupo:Borrado';
  assert.equal(c.api.estAmbito(), 'todos');
  // Con detalle, lo dice él y no se repite.
  assert.match(c.api.estDetalle(''), /data-est="reintentar"/); assert.equal(c.api.estEstado(c.api.estDetalle('')), '');
});

test('una familia y un grupo que se llaman igual son filas distintas; si solo hay un grupo, se ve su nombre entero', () => {
  const c = ventana({ 'a.es': serieDe(() => 10), 'b.gal': serieDe(() => 5) }, { 'a.es': 'Regional', 'b.gal': 'Regional · Galicia' });
  c.document = { querySelector: () => ({}) };
  c.api.estSeleccionar('f:Regional');
  const claves = () => [...c.api.estFilas().matchAll(/data-valor="([^"]+)" data-zona="arbol"/g)].map(m => m[1]);
  assert.deepEqual(claves(), ['f:Regional', 'g:Regional', 'g:Regional · Galicia']);
  assert.deepEqual(copia(c.api.estDominiosDe('f:Regional')), ['a.es', 'b.gal']); assert.deepEqual(copia(c.api.estDominiosDe('g:Regional')), ['a.es']);
  c.api.estSeleccionar('g:Regional'); assert.deepEqual(claves(), ['f:Regional', 'g:Regional', 'm:a.es', 'g:Regional · Galicia']);
  c.api.s.ambito = 'grupo:Regional · Galicia';
  assert.match(c.api.estFilas(), /data-zona="arbol"[^>]*>\s*<span class="est-n">Regional · Galicia</);
});

test('si el día elegido salió de la ventana, se dice cuál y qué día se abre', async () => {
  const c = html(contexto());
  c.api.s.fecha = '2026-09-01';
  c.fetch = async url => ({ ok: true, json: async () => url.endsWith('estadisticas.json') ? indice() : dia('2026-10-23') });
  await c.api.cargarEstadisticas();
  assert.match(c.api.estEstado(''), /estDiaFuera\{&quot;de&quot;:&quot;1 sept?&quot;,&quot;a&quot;:&quot;23 oct&quot;\}/);
  await c.api.cargarEstadisticas();
  assert.equal(c.api.estEstado(''), '');
});

test('cerrar el detalle devuelve el foco a la fila desde la que se abrió, y a la vista', () => {
  const c = contexto(); let foco;
  const fila = zona => ({ dataset: { valor: 'm:b.es', zona }, focus: o => { foco = [zona, o]; } });
  let filas = [fila('sin-leer'), fila('arbol')];
  c.document = { querySelector: () => ({}), querySelectorAll: () => filas, getElementById: () => null };
  c.api.estSeleccionar('m:b.es', 'arbol'); c.api.estVolverTotal();
  assert.equal(c.api.s.sel, ''); assert.equal(foco[0], 'arbol'); assert.ok(!foco[1]?.preventScroll);
  c.api.estSeleccionar('m:b.es', 'arbol'); filas = [fila('sin-leer')]; c.api.estVolverTotal();
  assert.equal(foco[0], 'sin-leer');
});

test('la hoja del móvil, que tapa la barra, lleva sus propias flechas de día', () => {
  const c = ventana({ 'a.es': serieDe(() => 10) });
  assert.match(c.api.estDetalle('m:a.es', true), new RegExp(`id="est-hoja-anterior"[^>]*data-valor="${TREINTA[28]}"`));
  assert.match(c.api.estDetalle('m:a.es', true), /id="est-hoja-titulo"/); assert.doesNotMatch(c.api.estDetalle('m:a.es'), /est-hoja/);
});

// ── Revisión de 308c2807 ──
test('el mínimo y el % salen de la mediana sin redondear, y la mitad se enseña', () => {
  // Los martes de referencia: 9 y 10 dan 9,5; 10 y 11, 10,5.
  const martes = (a, b, hoy) => serieDe(i => ({ 1: a, 8: b, 29: hoy })[i] ?? null, { pasadas: i => [1, 8, 29].includes(i) ? 77 : 0, ok: i => [1, 8, 29].includes(i) ? 77 : 0 });
  const { api } = ventana({ 'a.es': martes(9, 10, 40), 'b.es': martes(10, 11, 16) });
  assert.equal(api.estDatos(['a.es'])[29].tono, 'sin-comparar'); assert.equal(api.estDatos(['a.es'])[29].habitual, 9.5);
  assert.equal(api.estDatos(['b.es'])[29].diferencia, 52); assert.equal(api.estDatos(['b.es'])[29].tono, 'alta');
  assert.deepEqual(copia(api.estMayorDiferencia(['a.es', 'b.es'], 29)), ['b.es']);
  assert.match(api.estDetalle('m:b.es'), /<dd>10,5<\/dd>/);
});

test('titulares rescatados de un medio sin ninguna pasada: suman en el total, pero no cuentan como leídos', () => {
  const sin = dias => ({ pasadas: i => dias.includes(i) ? null : 77, ok: i => dias.includes(i) ? null : 77 });
  const { api } = ventana({ 'a.es': serieDe(i => i === 29 ? 5 : 100, sin([29])), 'b.es': serieDe(i => i === 8 ? 2 : i === 15 ? 2 : 100, sin([8, 15])), 'c.es': serieDe(() => 100) });
  const [a, b, todos] = [['a.es'], ['b.es'], ['a.es', 'b.es', 'c.es']].map(ds => api.estDatos(ds)[29]);
  assert.equal(a.diferencia, null); assert.equal(a.tono, 'sin-leer'); assert.equal(b.habitual, 100);
  assert.equal(todos.titulares, 205); assert.equal(todos.habitual, 200); assert.equal(todos.comparados, 2);
});

test('lo que faltó por leer cuenta también los medios sin pasadas, no los que no tienen nada en toda la ventana', () => {
  const nunca = serieDe(() => null, { ok: () => null, pasadas: () => null });
  const c = ventana({ 'a.es': serieDe(() => 100), 'b.es': serieDe(i => i === 22 ? null : 50, { pasadas: i => i === 22 ? null : 77, ok: i => i === 22 ? null : 77 }), 'viejo.es': nunca });
  assert.match(c.api.estParrilla(), /estSemanaAntes, mar, 22 dic · estsinleer: 1<\/dt><dd>100</);
  assert.doesNotMatch(c.api.estParrilla(), /estMediosSinLeer/);
});

test('índice y día cuadran también en lecturas buenas y horas; un recuento que falta es un cero', () => {
  const { api } = contexto(), medio = (ok, con_hora) => ({ fecha: '2026-10-23', medios: { 'a.es': { pub: { titulares: 5, fechas: con_hora == null ? {} : { con_hora } }, runs: { pasadas: 20, ok } } } });
  const ix = (ok, con_hora) => ({ serie_dias: ['2026-10-23'], serie: { 'a.es': { titulares: [5], pasadas: [20], ok: [ok], con_hora: [con_hora] }, 'b.es': { titulares: [null], pasadas: [null], ok: [null], con_hora: [null] } } });
  assert.equal(api.estCuadran(ix(15, 4), medio(15, 4)), true); assert.equal(api.estCuadran(ix(15, 0), medio(15)), true);
  assert.equal(api.estCuadran(ix(0, 4), medio(15, 4)), false); assert.equal(api.estCuadran(ix(15, 4), medio(15, 3)), false);
});

test('si el día sale de la ventana entre las dos peticiones del índice, se abre el último del nuevo y se dice', async () => {
  const c = html(contexto()), pedidos = [];
  const viejo = { ...indice(), dias: ['2026-10-23', '2026-10-22'].map(fecha => ({ fecha })) };
  const nuevo = { ...indice(), generado: '2026-10-25T04:00:00+02:00', dias: [{ fecha: '2026-10-24' }, { fecha: '2026-10-23' }], serie_dias: ['2026-10-23', '2026-10-24'], serie: { 'a.es': { titulares: [0, 0] }, 'b.es': { titulares: [3, 4] } } };
  c.api.s.fecha = '2026-10-22'; c.api.s.indice = viejo;
  c.fetch = async url => { pedidos.push(url.split('/').at(-1)); return { ok: true, json: async () => url.endsWith('estadisticas.json') ? nuevo
    : url.includes('2026-10-22') ? { fecha: '2026-10-22', medios: { 'b.es': { pub: { titulares: 9 } } } } : dia('2026-10-24') }; };
  await c.api.cargarEstadisticas();
  assert.equal(c.api.s.error, false); assert.equal(c.api.s.fecha, '2026-10-24'); assert.equal(c.api.s.dia.fecha, '2026-10-24'); assert.equal(c.api.s.salto, '2026-10-22');
  assert.deepEqual(pedidos, ['estadisticas-dia-2026-10-22.json', 'estadisticas.json', 'estadisticas-dia-2026-10-24.json']);
});

test('con la hoja del móvil abierta, el fallo de una renovación y su reintento están dentro de ella', () => {
  const c = ventana({ 'a.es': serieDe(() => 10) }), partes = {}, parte = k => partes[k] ??= { style: {}, open: k === '.est-hoja', scrollTop: 0, showModal(){}, close(){}, classList: { toggle(){} }, querySelector: () => null };
  const panel = { querySelector: parte, contains: () => false, setAttribute(){} };
  c.document = { getElementById: id => id === 'estadisticas-panel' ? panel : { value: '', setAttribute(){} }, body: { classList: { toggle(){} } } };
  c.renderTotalR2 = () => {}; c.movil = true;
  c.PRESETS.lista = [{ id: 'p', nombre: 'P', grupos: [], palabras: ['vivienda'] }];
  Object.assign(c.api.s, { ambito: 'modo:p', sel: 'm:a.es', error: true, dia: { fecha: TREINTA[29], medios: {} } });
  c.api.pintar();
  assert.match(partes['.est-hoja'].innerHTML, /estErrorCarga.*data-est="reintentar"/);
});

test('la fila y la barra dicen «sin comparación» también sin ver el color', () => {
  const { api } = ventana({ 'a.es': serieDe(() => 5) });
  assert.match(api.estFilas(), /class="est-v">5<span class="sr-only"> estSinComparar/);
  assert.match(api.estDetalle('m:a.es'), /aria-label="mar, 29 dic: 5 esttitulares · esthabitualcorto: 5 · estsincomparar/);
});

test('solo cuentan como hora estimada los titulares que están en el gráfico', () => {
  const { api } = ventana({ 'a.es': serieDe(() => 3) }), por_hora = Array(24).fill(0);
  por_hora[9] = 2; // tres titulares: uno con hora, otro con la de recogida y otro sin ninguna
  api.s.dia = { fecha: TREINTA[29], medios: { 'a.es': { pub: { titulares: 3, fechas: { con_hora: 1, sin_fecha: 2 }, por_hora } } } };
  assert.match(api.estHoras(['a.es']), /estHoraEstimada<\/dt><dd>1</);
});

// ── Temas ──
const tema = (id, medios, titulares, mas = {}) => ({ id, nombre: [id, 'dos'], claves: [id], titulares, medios, habitual: 3, concentra: [],
  serie: { titulares: [null, 0, titulares], medios: [null, 0, medios] }, grupos: { Nacional: [titulares - 1, medios - 1], 'Regional · Galicia': [1, 1] },
  ejemplos: [{ d: 'a.es', t: `Ejemplo de ${id}`, u: 'https://a.es/1', h: '10:00' }], ...mas });
const temasDe = (fecha, temas, mas = {}) => ({ generado: '2026-12-30T12:00:00+01:00', fecha, provisional: true, titulares: 900, medios: 50, dias: ['2026-12-27', '2026-12-28', '2026-12-29'], temas, ...mas });
const titularesDe = (fecha, temas) => ({ generado: '2026-12-30T12:00:00+01:00', fecha, temas });
const fila = (n, d = 'a.es') => ({ d, t: `Titular ${n}`, u: `https://${d}/${n}`, h: '12:00' });
function conTemas(fecha = TREINTA[29]){
  const c = ventana({ 'a.es': serieDe(() => 10), 'b.es': serieDe(() => 20), 'c.gal': serieDe(() => 5) }, { 'c.gal': 'Regional · Galicia' });
  Object.assign(c.api.s, { vista: 'temas', fecha });
  return c;
}
const espera = () => new Promise(r => setImmediate(r));

test('la lista de temas: nombre, titular de ejemplo, medios, titulares y serie; un día sin leer no es un cero', () => {
  const c = conTemas();
  c.api.ficheros.set('palabras-temas-2026-12-29.json', { datos: temasDe('2026-12-29', [tema('cuba', 12, 40), tema('nochevieja', 6, 9)]) });
  const h = c.api.estTemas();
  assert.match(h, /cuba · dos.*Ejemplo de cuba/s); assert.match(h, /estNMedios\{&quot;n&quot;:&quot;12&quot;\}/); assert.match(h, /estNTitulares\{&quot;n&quot;:&quot;40&quot;\}/);
  assert.equal(h.match(/class="sin-leer"/g).length, 2); assert.match(h, /title="[^"]*estsinleer"/);
  assert.match(h, /data-valor="cuba" aria-current="true"/);
  assert.doesNotMatch(h, /concentra|nuevo|vuelve/i);
  // En el móvil no hay detalle al lado: ninguno sale elegido.
  c.movil = true;
  assert.equal(c.api.estTemaAbierto(), null); assert.equal(c.api.estDetalleTema(), '');
  assert.deepEqual(copia(c.api.estFicherosQueTocan()), ['palabras-temas-2026-12-29.json']);
  assert.match(c.api.estBarra(), /data-valor="temas" aria-current="page".*estRevisable/s); 
  // La barra es la misma en las cuatro: pantallas, día y cerrar. Lo de «Medios» va encima de su lista.
  for (const vista of ['temas', 'medios', 'palabras', 'agenda']){
    c.api.s.vista = vista; const barra = c.api.estBarra();
    assert.doesNotMatch(barra, /est-ambito|est-buscar-medio|comparar-medios|<select|<input/, vista);
    assert.match(barra, /est-vistas.*est-dia.*est-cerrar/s, vista);
  }
  c.api.s.vista = 'temas'; assert.match(c.api.estFiltrosMedios(), /id="est-ambito".*id="est-buscar-medio".*data-est="comparar-medios"/s);
});

test('un día sin temas calculados lo dice; no se confunde con cargar, con fallar ni con no tener ninguno', () => {
  const c = conTemas(), nombre = 'palabras-temas-2026-12-29.json';
  assert.match(c.api.estTemas(), /estCargando/);
  c.api.ficheros.set(nombre, { datos: null }); assert.match(c.api.estTemas(), /estSinTemas/); assert.equal(c.api.estDetalleTema(), '');
  c.api.ficheros.set(nombre, { error: true }); assert.match(c.api.estTemas(), /estErrorTemas.*data-est="reintentar-fichero" data-valor="palabras-temas-2026-12-29.json palabras-temas-titulares-2026-12-29.json"/);
  c.api.ficheros.set(nombre, { datos: temasDe('2026-12-29', []) }); assert.match(c.api.estTemas(), /estNingunTema/);
});

test('el detalle espera a los titulares; si no cuadran con el tema, ofrece pedir los dos otra vez', () => {
  const c = conTemas(), lista = [fila(1), fila(2, 'b.es'), fila(3, 'c.gal')], titulares = 'palabras-temas-titulares-2026-12-29.json';
  c.api.ficheros.set('palabras-temas-2026-12-29.json', { datos: temasDe('2026-12-29', [tema('cuba', 3, 3)]) });
  c.api.ficheros.set(titulares, { controller: {} });
  assert.match(c.api.estDetalleTema(), /estCargando/); assert.doesNotMatch(c.api.estDetalleTema(), /data-noticias|estVerMedios/);
  c.api.ficheros.set(titulares, { datos: titularesDe('2026-12-29', { cuba: lista.slice(1) }) });
  const otraVez = /estErrorTitulares.*data-valor="palabras-temas-2026-12-29.json palabras-temas-titulares-2026-12-29.json"/;
  assert.match(c.api.estDetalleTema(), otraVez);
  // La misma cantidad, pero de otra noche: tampoco.
  c.api.ficheros.set(titulares, { datos: { ...titularesDe('2026-12-29', { cuba: lista }), generado: '2026-12-31T12:00:00+01:00' } });
  assert.match(c.api.estDetalleTema(), otraVez); assert.doesNotMatch(c.api.estDetalleTema(), /data-noticias/);
  c.api.ficheros.set(titulares, { datos: titularesDe('2026-12-29', { cuba: lista }) });
  assert.match(c.api.estDetalleTema(), /data-noticias/); assert.match(c.api.estDetalleTema(), /estVerMedios\{&quot;n&quot;:&quot;3&quot;\}/);
  c.api.s.abiertos.add('medios-tema');
  assert.match(c.api.estDetalleTema(), /Nacional.*A\.ES.*B\.ES.*Regional · Galicia.*C\.GAL/s);
});

test('cambiar deprisa de día: la respuesta que llega tarde no pisa a la del día elegido, y lo que sobra se cancela', async () => {
  const c = conTemas(), pendientes = new Map(), nombre = f => `palabras-temas-${f}.json`;
  c.fetch = (url, { signal }) => new Promise((bien, mal) => { pendientes.set(url.split('/').at(-1), { bien, signal }); });
  c.api.estPedirFicheros(c.api.estFicherosQueTocan());
  c.api.s.fecha = '2026-12-28';
  c.api.estPedirFicheros(c.api.estFicherosQueTocan());
  assert.equal(pendientes.get(nombre('2026-12-29')).signal.aborted, true);
  pendientes.get(nombre('2026-12-28')).bien({ ok: true, json: async () => temasDe('2026-12-28', [tema('felipe', 8, 9)]) });
  await espera();
  pendientes.get(nombre('2026-12-29')).bien({ ok: true, json: async () => temasDe('2026-12-29', [tema('cuba', 8, 9)]) });
  await espera();
  assert.match(c.api.estTemas(), /felipe/); assert.doesNotMatch(c.api.estTemas(), /cuba/);
  assert.equal(c.api.ficheros.has(nombre('2026-12-29')), false);
});

test('sin publicar (404), otra fecha o un formato roto: null solo lo primero', async () => {
  for (const [respuesta, campo, valor] of [[{ ok: false, status: 404 }, 'datos', null], [{ ok: false, status: 503 }, 'error', true],
    [{ ok: true, json: async () => temasDe('2026-12-28', []) }, 'error', true], [{ ok: true, json: async () => null }, 'error', true]]){
    const c = conTemas(); c.fetch = async () => respuesta;
    c.api.estPedirFicheros(c.api.estFicherosQueTocan()); await espera(); await espera();
    assert.equal(c.api.ficheros.get('palabras-temas-2026-12-29.json')[campo], valor);
  }
});

test('«Temas» no pide el fichero del día, y al pasar a «Medios» se pide', async () => {
  const c = contexto(), pedidos = []; c.api.s.vista = 'temas';
  c.fetch = async url => { if (!url.includes('palabras')) pedidos.push(url.split('/').at(-1)); return { ok: true, json: async () => url.endsWith('estadisticas.json') ? indice() : dia('2026-10-23') }; };
  await c.api.cargarEstadisticas(); assert.deepEqual(pedidos, ['estadisticas.json']);
  c.api.s.vista = 'medios'; await c.api.cargarEstadisticas();
  assert.deepEqual(pedidos, ['estadisticas.json', 'estadisticas-dia-2026-10-23.json']); assert.equal(c.api.s.dia.fecha, '2026-10-23');
});

test('las noticias se escapan y solo enlazan a http(s)', () => {
  const c = conTemas(), n = c.api.estNoticia({ d: 'a.es', t: '<img src=x onerror=1>', u: 'https://a.es/?a="b"&c', h: '09:30' });
  assert.match(n, /&lt;img/); assert.doesNotMatch(n, /<img/); assert.match(n, /href="https:\/\/a\.es\/\?a=&quot;b&quot;&amp;c"/); assert.match(n, /A\.ES · 09:30/);
  for (const u of ['javascript:alert(1)', 'data:text/html,x', '/relativo', '', undefined]) assert.doesNotMatch(c.api.estNoticia({ d: 'a.es', t: 'x', u, h: '' }), /href/);
});

test('la lista de noticias se pone por tramos hasta la última, y no se rehace si es la misma', () => {
  const c = conTemas(), vigias = [], nodos = [], enfocadas = [];
  c.document = { activeElement: null };
  c.IntersectionObserver = class { constructor(f){ this.f = f; vigias.push(this); } observe(){ this.activo = true; } disconnect(){ this.activo = false; } };
  const lista = { children: nodos, insertAdjacentHTML: (_, h) => { for (const li of h.match(/<li>/g)) nodos.push({ firstElementChild: { href: h.includes('href'), focus(...a){ enfocadas.push([this, ...a]); } } }); } };
  const boton = { isConnected: true, addEventListener(){} }, el = { children: [lista, boton] }, noticias = Array.from({ length: 95 }, (_, i) => fila(i));
  c.api.estMontarNoticias(el, noticias);
  assert.equal(nodos.length, 40); assert.match(boton.textContent, /"n":"40","total":"95"/);
  const [v] = vigias;
  v.f([{ isIntersecting: false }]); assert.equal(nodos.length, 40);
  v.f([{ isIntersecting: true }]); v.f([{ isIntersecting: true }]);
  assert.equal(nodos.length, 95); assert.equal(boton.hidden, true); assert.equal(v.activo, false);
  c.api.estMontarNoticias(el, noticias); assert.equal(vigias.length, 1); assert.equal(nodos.length, 95);
  // Con el foco en «Ver más»: a la primera nueva, a la vista, aunque no enlace.
  for (const sinEnlace of [false, true]){
    nodos.length = enfocadas.length = 0; delete el.estTitulares;
    c.api.estMontarNoticias(el, noticias.map(n => sinEnlace ? { ...n, u: '' } : n));
    c.document.activeElement = boton; vigias.at(-1).f([{ isIntersecting: true }]); c.document.activeElement = null;
    assert.equal(enfocadas.length, 1); assert.equal(enfocadas[0].length, 1);
    assert.equal(enfocadas[0][0], nodos[40].firstElementChild); assert.equal(enfocadas[0][0].tabIndex, sinEnlace ? -1 : undefined);
  }
  // Una fila mala falla al montar, no a media lista.
  delete el.estTitulares; assert.throws(() => c.api.estMontarNoticias(el, [...noticias, null]));
});

test('las palabras propias: por mil del medio y de los demás, con quiénes son; sin comparación no es una lista vacía', () => {
  const c = ventana({ 'a.es': serieDe(() => 10) }), nombre = 'palabras-medio-a.es.json';
  const ficha = { dominio: 'a.es', periodo: ['2026-12-09', '2026-12-30'], frente: { grupo: 'Regional · Galicia', l: 'gl', medios: 14, titulares: 2100 }, propias: [{ k: 'x', t: 'Le<yma', n: 31, por_mil: 11.31, demas: 0.04 }] };
  c.api.s.sel = 'm:a.es'; assert.deepEqual(copia(c.api.estFicherosQueTocan()), [nombre]);
  assert.match(c.api.estPropias('a.es'), /estCargando/);
  c.api.ficheros.set(nombre, { datos: ficha });
  assert.match(c.api.estPropias('a.es'), /Le&lt;yma.*<td>11,3<\/td><td>0,04<\/td>/s);
  assert.match(c.api.estPropias('a.es'), /estDemas: Regional · Galicia · gallego · estNMedios\{&quot;n&quot;:&quot;14&quot;\} · estNTitulares\{&quot;n&quot;:&quot;2\.100&quot;\}/);
  c.api.ficheros.set(nombre, { datos: { ...ficha, frente: null, propias: [] } }); assert.match(c.api.estPropias('a.es'), /estSinFrente/);
  c.api.ficheros.set(nombre, { datos: { ...ficha, propias: [] } }); assert.match(c.api.estPropias('a.es'), /estSinPropias/);
  c.api.ficheros.set(nombre, { datos: null }); assert.equal(c.api.estPropias('a.es'), '');
  c.api.ficheros.set(nombre, { error: true }); assert.match(c.api.estPropias('a.es'), /estErrorPalabras/);
  // Lo demás de la ficha sigue ahí aunque falle.
  assert.match(c.api.estDetalle('m:a.es'), /estPorDia/);
});

test('un fichero solo falta si lo dicen todos los servidores, y uno que no es el pedido cuenta como fallo', async () => {
  const temas = 'palabras-temas-2026-12-29.json', bien = { ok: true, json: async () => temasDe('2026-12-29', [tema('cuba', 8, 9)]) };
  const no = status => ({ ok: false, status }), otra = { ok: true, json: async () => temasDe('2026-12-28', []) };
  for (const [uno, dos, campo, valor] of [[no(404), no(404), 'datos', null], [no(503), no(404), 'error', true], [no(404), no(503), 'error', true], [otra, no(404), 'error', true], [otra, bien, 'error', undefined]]){
    const c = conTemas(); c.fetch = async url => url.startsWith('https://datos.') ? uno : dos;
    c.api.estPedirFicheros([temas]); await espera(); await espera();
    assert.equal(c.api.ficheros.get(temas)[campo], valor);
  }
  const c = ventana({ 'a.es': serieDe(() => 10) }); c.api.s.sel = 'm:a.es';
  c.fetch = async () => ({ ok: true, json: async () => ({ dominio: 'b.es', periodo: [], frente: null, propias: [] }) });
  c.api.estPedirFicheros(c.api.estFicherosQueTocan()); await espera(); await espera();
  assert.equal(c.api.ficheros.get('palabras-medio-a.es.json').error, true);
});

const TEMAS = 'palabras-temas-2026-12-29.json', TITULARES = 'palabras-temas-titulares-2026-12-29.json';
const deLaNoche = (generado, n) => [{ ...temasDe('2026-12-29', [tema('cuba', 1, n)]), generado }, { ...titularesDe('2026-12-29', { cuba: Array.from({ length: n }, (_, i) => fila(i)) }), generado }];
const guardar = (c, [a, b], minutos) => [[TEMAS, a], [TITULARES, b]].forEach(([n, datos]) => c.api.ficheros.set(n, { datos, en: Date.now() - minutos * 6e4 }));

test('lo que se ve no caduca solo: la hora se mira al cambiar algo, y los dos ficheros del día se cambian a la vez', async () => {
  const c = conTemas(), pendientes = new Map(), viejos = deLaNoche('noche 1', 1), nuevos = deLaNoche('noche 2', 2);
  c.fetch = url => new Promise(bien => pendientes.set(url.split('/').at(-1), p => bien({ ok: true, json: async () => p })));
  guardar(c, viejos, 61);
  c.api.estPedirFicheros(c.api.estFicherosQueTocan()); assert.equal(pendientes.size, 0);
  guardar(c, viejos, 59); c.api.estRenovar(); assert.equal(pendientes.size, 0);
  guardar(c, viejos, 61); c.api.estRenovar(); assert.deepEqual([...pendientes.keys()], [TEMAS, TITULARES]);
  // Mientras llegan, y con uno solo, sigue lo de antes con sus noticias.
  assert.match(c.api.estPantallaTemas().detalle, /data-noticias/);
  pendientes.get(TEMAS)(nuevos[0]); await espera();
  assert.equal(c.api.ficheros.get(TEMAS).datos, viejos[0]); assert.match(c.api.estPantallaTemas().detalle, /data-noticias/);
  pendientes.get(TITULARES)(nuevos[1]); await espera();
  assert.equal(c.api.ficheros.get(TEMAS).datos, nuevos[0]); assert.equal(c.api.ficheros.get(TITULARES).datos, nuevos[1]);
  assert.match(c.api.estPantallaTemas().detalle, /data-noticias/);
});

test('si falla la renovación queda lo que había; si es de la misma noche, también, y no se vuelve a pedir', async () => {
  const c = conTemas(), viejos = deLaNoche('noche 1', 1); let pedidos = 0;
  const responde = f => { c.fetch = async url => { pedidos++; return f(url); }; };
  guardar(c, viejos, 61);
  responde(url => url.includes('titulares') ? { ok: false, status: 503 } : { ok: true, json: async () => deLaNoche('noche 2', 2)[0] });
  c.api.estRenovar(); await espera(); await espera();
  assert.equal(c.api.ficheros.get(TEMAS).datos, viejos[0]); assert.equal(c.api.ficheros.get(TITULARES).datos, viejos[1]);
  assert.match(c.api.estPantallaTemas().detalle, /data-noticias/);
  responde(url => ({ ok: true, json: async () => deLaNoche('noche 1', 1)[url.includes('titulares') ? 1 : 0] }));
  c.api.estRenovar(); await espera(); await espera();
  assert.equal(c.api.ficheros.get(TITULARES).datos, viejos[1]);
  pedidos = 0; c.api.estRenovar(); assert.equal(pedidos, 0);
});

test('un contenido estropeado se tira entero y ofrece reintentar; un fallo ajeno no se le achaca', () => {
  for (const mal of [{ temas: {} }, { temas: [tema('cuba', 8, 9, { grupos: { Nacional: null } })] }]) for (const movil of [false, true]){
    const c = conTemas(); c.console = { warn(){} }; c.movil = movil; c.api.s.tema = 'cuba';
    guardar(c, [{ ...temasDe('2026-12-29', []), ...mal }, titularesDe('2026-12-29', {})], 0);
    assert.match(c.api.estConDatos(c.api.estPantallaTemas).lista, /estErrorTemas.*reintentar-fichero/);
    assert.equal(c.api.ficheros.get(TEMAS).error, true); assert.equal(c.api.ficheros.get(TITULARES).error, true);
  }
  const c = conTemas(); guardar(c, deLaNoche('noche 1', 1), 0);
  const nodo = () => ({ classList: { toggle(){} }, setAttribute(){}, contains: () => false, querySelector: () => nodo(), scrollTop: 0 });
  Object.assign(c, { document: { getElementById: nodo, body: nodo(), activeElement: null }, IntersectionObserver: class { observe(){} disconnect(){} }, estMontarNoticias(){}, renderTotalR2(){ throw new Error('ajeno'); } });
  assert.throws(() => c.api.pintar(), /ajeno/); assert.equal(c.api.ficheros.get(TEMAS).error, undefined);
});

test('sin `generado`, o con una noticia rota, los titulares no se dan por buenos', () => {
  const c = conTemas();
  guardar(c, deLaNoche(undefined, 1), 0); assert.match(c.api.estPantallaTemas().detalle, /estErrorTitulares/);
  const [a, b] = deLaNoche('noche 1', 2); b.temas.cuba[1] = null;
  guardar(c, [a, b], 0); assert.match(c.api.estPantallaTemas().detalle, /estErrorTitulares/);
});

test('al cerrar un tema en el móvil se despliega la lista solo si su fila quedaba recogida', () => {
  for (const [id, abierta] of [['t2', false], ['t11', true], ['otro', false]]){
    const c = conTemas(); c.movil = true; c.document = { querySelectorAll: () => [], getElementById: () => null }; c.requestAnimationFrame = () => {};
    c.api.ficheros.set(TEMAS, { datos: temasDe('2026-12-29', Array.from({ length: 12 }, (_, i) => tema('t' + i, 8, 9))) });
    c.api.s.tema = id; c.api.estCerrarDetalle();
    assert.equal(c.api.s.abiertos.has('temas'), abierta); assert.equal(c.api.s.tema, '');
  }
});

test('el botón general abre siempre en «Temas»; pedir un medio, en «Medios»', () => {
  const c = conTemas(); c.cerrarCalendario = () => {}; c.window = { scrollY: 0 }; c.requestAnimationFrame = () => {}; c.document = { activeElement: null, getElementById: () => null };
  c.fetch = () => new Promise(() => {});
  c.api.abrirEstadisticas('a.es'); assert.equal(c.api.s.vista, 'medios');
  c.api.s.abierto = false; c.api.abrirEstadisticas(); assert.equal(c.api.s.vista, 'temas');
});

test('las cuatro pantallas van en su orden, y cada una pide solo sus ficheros', () => {
  const c = conTemas(), piden = v => { c.api.s.vista = v; return copia(c.api.estFicherosQueTocan()); };
  assert.deepEqual([...c.api.estBarra().matchAll(/data-est="vista" data-valor="(\w+)"/g)].map(m => m[1]), ['temas', 'medios', 'palabras', 'agenda']);
  assert.deepEqual(piden('agenda'), ['estadisticas-agenda.json']); assert.deepEqual(piden('palabras'), ['palabras.json']); assert.deepEqual(piden('medios'), []);
  // «Agenda» no espera al índice de los titulares; las demás, sí.
  c.api.s.indice = null; assert.deepEqual(piden('agenda'), ['estadisticas-agenda.json']); assert.deepEqual(piden('palabras'), []);
});

// ── «Palabras» ──────────────────────────────────────────────────────────────
const INDICE_PALABRAS = { generado: 'noche 1', periodo: ['2026-12-28', '2026-12-29'], provisional_desde: '2026-12-29', trozos: { indice: 1, titulares: 1 }, minimos: { palabra: 3, expresion: 5 },
  gramaticales: ['para'], sugerencias: [['cuba', 'Cuba'], ['reyes magos', 'Reyes Magos']] };
const fichaDe = (texto, n, mas = {}) => ({ t: texto, n, s: [null, 0, n], m: [null, 0, 1], d: [0, n - 1, 0, 1, 1, 1], ...mas });
const TROZO = { generado: 'noche 1', hasta: '2026-12-29', periodo: ['2026-12-28', '2026-12-29'], titulares_dia: [null, 500, 1000], medios: ['a.es', 'b.es'], titulares_medio: [1000, 500],
  p: { cuba: fichaDe('Cuba', 30, { v: { cuba: 28, cubas: 2 }, j: [['trump', 'Trump', 9]], x: [['cuba libre', 'Cuba libre', 5]] }), 'reyes magos': fichaDe('Reyes Magos', 6), trump: fichaDe('Trump', 12), ee: fichaDe('EE', 9) }, a: { cubas: 'cuba' }, r: { rara: 1 } };
const TITULARES_TROZO = { generado: 'noche 1', hasta: '2026-12-29', periodo: ['2026-12-28', '2026-12-29'], medios: ['a.es'], t: Array.from({ length: 25 }, (_, i) => [0, `Titular ${i}`, 'https://a.es/' + i, '2026-12-29', '10:00', 0]), p: { cuba: Array.from({ length: 25 }, (_, i) => i), trump: [0, 1] } };
function conPalabras(mas = {}){
  const c = conTemas(); c.api.s.vista = 'palabras';
  for (const [n, datos] of Object.entries({ 'palabras.json': INDICE_PALABRAS, 'palabras-b-000.json': TROZO, 'palabras-t-000.json': TITULARES_TROZO, ...mas })) if (datos) c.api.ficheros.set(n, datos.error ? datos : { datos, en: Date.now() });
  return c;
}
const abrir = (c, ...claves) => { c.api.s.palabras = claves.map(k => ({ k, t: k })); return c.api.estPantallaPalabras(); };

test('«Palabras» pide lo justo: sin elegir en el móvil, solo el índice; la lista de completar, al escribir', () => {
  const c = conPalabras({ 'palabras-b-000.json': null, 'palabras-t-000.json': null }), piden = () => copia(c.api.estFicherosQueTocan());
  c.movil = true; assert.deepEqual(piden(), ['palabras.json']); assert.equal(c.api.estPantallaPalabras().detalle, '');
  c.api.s.escribe = true; assert.deepEqual(piden(), ['palabras.json', 'palabras-lista.json', 'palabras-temas-2026-12-29.json']);
  // Con la ficha al lado se abre la primera sugerencia; la lista sigue sin pedirse.
  c.api.s.escribe = false; c.movil = false; assert.deepEqual(piden(), ['palabras.json', 'palabras-b-000.json']);
  c.api.ficheros.set('palabras-b-000.json', { datos: TROZO }); assert.deepEqual(piden(), ['palabras.json', 'palabras-b-000.json', 'palabras-t-000.json']);
  // Al comparar no hay lista de titulares.
  c.api.s.palabras = [{ k: 'cuba', t: 'Cuba' }, { k: 'trump', t: 'Trump' }]; assert.deepEqual(piden(), ['palabras.json', 'palabras-b-000.json']);
  // Sin saber aún qué hay, solo el índice.
  c.api.ficheros.delete('palabras.json'); assert.deepEqual(piden(), ['palabras.json']);
});

test('la ficha: cifras del periodo, por mil con los totales del trozo, formas, con qué sale y cuántos titulares se ven', () => {
  const c = conPalabras(), { detalle } = abrir(c, 'cubas');
  assert.match(detalle, /Cuba<\/h2>/); assert.match(detalle, /<dt>estTitulares<\/dt><dd>30<.*<dt>estMedios<\/dt><dd>2<.*<dt>estPorMil<\/dt><dd>20,0</s);
  assert.match(detalle, /A.ES<\/th>.*<td>29,0<\/td><td>29<\/td>.*B.ES<\/th>.*<td>2,0<\/td><td>1<\/td>/s);
  assert.match(detalle, /estSaleCon.*data-valor="trump".*estFormas: cuba 28 · cubas 2</s); assert.doesNotMatch(detalle, /cuba libre/);
  assert.match(detalle, /estUltimos\{&quot;n&quot;:&quot;25&quot;,&quot;total&quot;:&quot;30&quot;\}.*data-noticias/s);
  assert.match(abrir(c, 'trump').detalle, /estDistintos\{&quot;n&quot;:&quot;2&quot;,&quot;total&quot;:&quot;12&quot;\}/);
  // El día sin leer corta el trazo y va a rayas; el que no salió es un cero.
  assert.equal(detalle.match(/class="sin-leer/g).length, 1); assert.match(detalle, /title="[^"]*: estsindatos"/); assert.match(detalle, /d="M50\.00 100\.00L83\.33 0\.00"/);
});

test('la ficha es corta: seis palabras con las que sale, tres medios, y su periodo solo si no es el de la curva', () => {
  const j = Array.from({ length: 12 }, (_, i) => ['j' + i, 'J' + i, 20 - i]), medios = Array.from({ length: 9 }, (_, i) => `m${i}.es`);
  const trozo = { ...TROZO, medios, titulares_medio: medios.map(() => 1000), p: { ...TROZO.p, cuba: fichaDe('Cuba', 45, { j, d: medios.flatMap((_, i) => [i, 9 - i, 0]) }) } };
  const c = conPalabras({ 'palabras-b-000.json': trozo }), { detalle } = abrir(c, 'cuba');
  assert.equal(detalle.match(/data-zona="ficha"/g).length, 6); assert.equal(detalle.match(/<th scope="row">/g).length, 3); assert.match(detalle, /estVerMedios\{&quot;n&quot;:&quot;9&quot;\}/);
  assert.equal(detalle.match(/28 dic – 29 dic/g).length, 1); assert.match(detalle, /27 dic – 29 dic/);
  const igual = conPalabras({ 'palabras-b-000.json': { ...trozo, periodo: ['2026-12-27', '2026-12-29'] } }); assert.equal(abrir(igual, 'cuba').detalle.match(/27 dic – 29 dic/g).length, 1);
  // Con sitio, los titulares van antes que los datos, también para leer y tabular; en móvil, tras la curva, los primeros.
  const orden = (html, ...partes) => { const sitios = partes.map(x => html.indexOf(x)); assert.ok(!sitios.includes(-1)); assert.deepEqual(sitios, sitios.toSorted((a, b) => a - b)); };
  orden(detalle, 'est-detalle-titulo', 'data-noticias', 'est-datos', 'est-cifras', 'est-curva', 'estPorMedio', 'estSaleCon'); assert.doesNotMatch(detalle, /est-cortos/);
  c.movil = true; const corta = c.api.estPantallaPalabras().detalle;
  orden(corta, 'est-cifras', 'est-curva', 'data-noticias', 'estPorMedio', 'estSaleCon'); assert.match(corta, /est-cortos.*data-valor="titulares-palabra" aria-expanded="false"/s);
  c.api.s.abiertos.add('titulares-palabra'); assert.doesNotMatch(c.api.estPantallaPalabras().detalle, /est-cortos/);
});

test('en móvil, con 5, 6 y 7 titulares se puede llegar al último', () => {
  for (const n of [5, 6, 7]){
    const p = { cuba: TITULARES_TROZO.p.cuba.slice(0, n) };
    const c = conPalabras({ 'palabras-t-000.json': { ...TITULARES_TROZO, p } });
    c.movil = true;
    const { detalle } = abrir(c, 'cuba');
    assert.equal(detalle.includes('data-valor="titulares-palabra"'), n > 5);
    c.api.s.abiertos.add('titulares-palabra');
    assert.doesNotMatch(c.api.estPantallaPalabras().detalle, /est-cortos/);
  }
});

test('cuatro medios: tres y el botón para ver los cuatro', () => {
  const medios = ['a.es', 'b.es', 'c.es', 'd.es'];
  const p = { cuba: fichaDe('Cuba', 4, { d: medios.flatMap((_, i) => [i, 1, 0]) }) };
  const c = conPalabras({ 'palabras-b-000.json': { ...TROZO, medios, titulares_medio: medios.map(() => 500), p } });
  const { detalle } = abrir(c, 'cuba');
  assert.equal(detalle.match(/<th scope="row">/g).length, 3);
  assert.match(detalle, /estVerMedios\{&quot;n&quot;:&quot;4&quot;\}/);
});

test('al desplegar titulares el foco va al sexto y al plegar vuelve al botón', () => {
  const c = conPalabras(), nodos = {}, pulsar = conPulsar(c, {}, nodos);
  c.movil = true;
  abrir(c, 'cuba');
  const panel = nodos['estadisticas-panel'], dataset = { est: 'mas', valor: 'titulares-palabra' };
  const boton = { dataset, focus(){ c.document.activeElement = this; }, getClientRects: () => [1] };
  const enlaces = Array.from({ length: 7 }, () => ({ href: 'https://a.es', focus: boton.focus }));
  panel.contains = el => el === boton || enlaces.includes(el);
  panel.querySelector = selector => selector.includes('titulares-palabra') ? boton : {};
  panel.querySelectorAll = selector => selector === '.est-titulares li' ? enlaces.map(firstElementChild => ({ firstElementChild })) : [boton];
  c.document.activeElement = boton;
  pulsar(dataset);
  assert.equal(c.document.activeElement, enlaces[5]);
  pulsar(dataset);
  assert.equal(c.document.activeElement, boton);
});

test('el recorte solo cruza cifras de la misma noche', () => {
  const corta = ['eeuu a cuba', 'EEUU a Cuba', 431], larga = ['ataque de eeuu a cuba', 'Ataque de EEUU a Cuba', 422];
  for (const [madre, lista, escrito] of [['noche 0', 'noche 1', 'cuba'], ['noche 1', 'noche 0', 'cuba'], ['noche 1', 'noche 1', 'cuba'], ['noche 0', 'noche 1', ''], ['noche 1', 'noche 0', '']]){
    const c = conPalabras({
      'palabras.json': { ...INDICE_PALABRAS, sugerencias: [['cuba', 'Cuba', 500], corta] },
      'palabras-b-000.json': { ...TROZO, generado: madre, p: { cuba: fichaDe('Cuba', 500, { x: [larga] }) } },
      'palabras-lista.json': { generado: lista, palabras: [['cuba', 'Cuba', 500], corta] },
    });
    c.api.s.escrito = escrito;
    // Las sugerencias son del índice: siempre de esta noche.
    const html = abrir(c, 'cuba').lista, deHoy = !escrito || lista === 'noche 1', sale = !(madre === 'noche 1' && deHoy);
    assert.equal(html.includes('data-valor="eeuu a cuba"'), sale);
    assert.equal(html.includes('>422<'), madre === 'noche 1');
    assert.equal(html.includes('>431<'), sale && deHoy);
  }
});

test('sin cifras de esta noche no se quita ninguna expresión: no se sabe cuál sobra', () => {
  const x = [['unidos a cuba', 'Unidos a Cuba', 50], ['estados unidos a cuba', 'Estados Unidos a Cuba', 50]];
  for (const [generado, sale] of [['noche 0', true], ['noche 1', false]]){
    const c = conPalabras({ 'palabras-b-000.json': { ...TROZO, generado, p: { cuba: fichaDe('Cuba', 300, { x }) } } });
    assert.equal(abrir(c, 'cuba').lista.includes('data-valor="unidos a cuba"'), sale);
  }
});

test('las expresiones de la abierta van detrás de las palabras y, en móvil, debajo de ella, sin repetir; al abrir una siguen las demás', () => {
  const x = [['ataque a cuba', 'ataque a Cuba', 90], ['unidos a cuba', 'Unidos a Cuba', 50], ['estados unidos a cuba', 'Estados Unidos a Cuba', 50], ['cuba libre', 'Cuba libre', 5]];
  const p = { ...TROZO.p, cuba: fichaDe('Cuba', 300, { x }), 'cuba libre': fichaDe('Cuba libre', 5, { x: [['la cuba libre', 'La Cuba libre', 5]] }) };
  const c = conPalabras({ 'palabras-b-000.json': { ...TROZO, p }, 'palabras-lista.json': { generado: 'noche 1', palabras: [['cuba', 'Cuba', 300], ['cubano', 'cubano', 60], ['cuba libre', 'Cuba libre', 5]] } });
  c.document = { getElementById: () => null, querySelector: () => ({}), querySelectorAll: () => [] };
  const claves = () => [...c.api.estPantallaPalabras().lista.matchAll(/class="est-sug( est-sug-x)?" data-est="palabra" data-valor="([^"]+)"/g)].map(m => (m[1] ? '+' : '') + m[2]);
  const suyas = ['+ataque a cuba', '+estados unidos a cuba', '+cuba libre'];
  // La que se enseña de entrada no la ha elegido nadie.
  assert.deepEqual(claves(), ['cuba', 'reyes magos']);
  c.api.estElegirPalabra('cuba', 'Cuba'); assert.deepEqual(claves(), ['cuba', 'reyes magos', ...suyas]);
  c.api.estElegirPalabra('cuba libre', 'Cuba libre'); assert.deepEqual(claves(), ['cuba', 'reyes magos', ...suyas]);
  assert.match(c.api.estPantallaPalabras().lista, /reyes magos.*<div class="est-linea est-suyas" role="group" aria-label="Cuba">.*ataque a cuba/s);
  c.api.s.escrito = 'cuba'; assert.deepEqual(claves(), ['cuba', 'cubano', ...suyas]);
  // La abierta desde otra ficha no está en la lista: va delante; con algo escrito, no se mezcla.
  c.api.estElegirPalabra('trump', 'Trump'); assert.deepEqual(claves(), ['cuba', 'cubano', 'cuba libre']); c.api.s.escrito = ''; assert.deepEqual(claves(), ['trump', 'cuba', 'reyes magos']);
  // Al comparar, ninguna; en móvil, al volver a la lista siguen ahí y su trozo se conserva.
  c.api.s.palabras = [{ k: 'cuba', t: 'Cuba' }, { k: 'trump', t: 'Trump' }]; assert.deepEqual(claves(), ['cuba', 'reyes magos']);
  c.movil = true; c.requestAnimationFrame = () => {}; c.api.s.palabras = [{ k: 'cuba', t: 'Cuba' }]; c.api.estCerrarDetalle();
  assert.deepEqual(claves(), ['cuba', ...suyas, 'reyes magos']); assert.ok(c.api.estFicherosQueTocan().includes('palabras-b-000.json'));
});

test('sin ficha, cada respuesta tiene su rótulo; un fallo de carga no es ninguna de ellas', () => {
  const c = conPalabras(), dice = k => abrir(c, k).detalle;
  assert.match(dice('xyzzy'), /class="est-dice">estNTitulares\{&quot;n&quot;:&quot;0&quot;\}</);
  assert.match(dice('rara'), /class="est-dice">estUnTitular<.*estSoloCifra/s);
  assert.match(dice('para'), /estCorriente/); assert.match(dice('12'), /estNumeroCorto/);
  const expresion = dice('para cuba negra'); assert.match(expresion, /estExpresionSin.*estExpresionMenos\{&quot;n&quot;:5\}.*data-valor="cuba".*data-valor="negra"/s); assert.doesNotMatch(expresion, /data-valor="para"/);
  c.api.ficheros.set('palabras-b-000.json', { error: true });
  assert.match(dice('xyzzy'), /estErrorPalabras.*data-valor="palabras-b-000.json"/); assert.doesNotMatch(dice('xyzzy'), /est-dice/);
  c.api.ficheros.delete('palabras-b-000.json'); assert.match(dice('xyzzy'), /estCargando/);
});

test('titulares de otra noche: se enseñan con su periodo, sin contarlos contra el total de esta', () => {
  const c = conPalabras({ 'palabras-t-000.json': { ...TITULARES_TROZO, generado: 'noche 0', periodo: ['2026-12-27', '2026-12-28'] } }), { detalle } = abrir(c, 'cuba');
  assert.match(detalle, /data-noticias/); assert.doesNotMatch(detalle, /estUltimos/); assert.match(detalle, /<h3>estTitulares · 27 dic – 28 dic<\/h3>/);
  const sin = conPalabras({ 'palabras-t-000.json': { ...TITULARES_TROZO, p: {} } }); assert.match(abrir(sin, 'cuba').detalle, /estErrorTitulares/);
});

test('comparar: hasta tres, cada una con su trazo y su nombre; dos formas de la misma cuentan una vez', () => {
  const c = conPalabras(); let { detalle } = abrir(c, 'cuba', 'cubas', 'rara');
  assert.equal(detalle.match(/data-est="quitar-palabra"/g).length, 2); assert.match(detalle, /<td colspan="3">estUnTitular<\/td>/); assert.doesNotMatch(detalle, /est-t1/);
  ({ detalle } = abrir(c, 'cuba', 'trump', 'reyes magos'));
  for (const [i, nombre] of ['Cuba', 'Trump', 'Reyes Magos'].entries()) assert.match(detalle, new RegExp(`<span class="est-curva-n est-t${i}"[^>]*>${nombre}<`));
  assert.doesNotMatch(detalle, /data-est="comparar"/); assert.match(abrir(c, 'cuba', 'trump').detalle, /data-est="comparar"/);
  // Los nombres no se pisan aunque los trazos acaben juntos.
  const altos = [...detalle.matchAll(/top:([\d.]+)%/g)].map(m => +m[1]).sort((a, b) => a - b); assert.ok(altos[1] - altos[0] >= 17 && altos[2] - altos[1] >= 17 && altos[2] <= 92, altos);
});

test('elegir sustituye; tras «Comparar», suma. Un tema se abre en «Temas»', () => {
  const c = conPalabras(); c.requestAnimationFrame = () => {}; c.document = { getElementById: () => null, querySelector: () => ({}), querySelectorAll: () => [] };
  const claves = () => copia(c.api.estElegidas()).map(x => x.k);
  assert.deepEqual(claves(), ['cuba']);
  c.api.estElegirPalabra('trump', 'Trump'); assert.deepEqual(claves(), ['trump']);
  c.api.estComparar(); assert.match(c.api.estPantallaPalabras().lista, /estCompararCon.*Trump.*no-comparar/s);
  c.api.estElegirPalabra('cuba', 'Cuba'); assert.deepEqual(claves(), ['trump', 'cuba']); assert.equal(c.api.s.sumar, false);
  c.api.estQuitarPalabra('trump'); assert.deepEqual(claves(), ['cuba']);
  c.api.ficheros.set(TEMAS, { datos: temasDe('2026-12-29', [tema('cuba', 12, 40)]) }); c.api.s.escrito = 'cuba';
  assert.match(c.api.estPantallaPalabras().lista, /data-est="palabra" data-valor="cuba".*estPalabra.*data-est="ver-tema" data-valor="cuba".*estTema</s);
});

test('el tipo de las palabras sigue en el texto accesible; el rótulo «Tema» se ve siempre', () => {
  const c = conPalabras({ [TEMAS]: temasDe('2026-12-29', [tema('cuba', 12, 40)]), 'palabras-lista.json': { generado: 'noche 1', palabras: [['cuba', 'Cuba', 30], ['cuba libre', 'Cuba libre', 5]] } });
  c.api.s.escrito = 'cuba';
  for (const [movil, clase] of [[false, ' class="sr-only"'], [true, '']]){
    c.movil = movil; const { lista } = c.api.estPantallaPalabras();
    assert.ok(lista.includes(`<b>Cuba</b> <small${clase}>estPalabra</small>`)); assert.ok(lista.includes(`<b>Cuba libre</b> <small${clase}>estExpresion</small>`));
    assert.match(lista, /class="est-sug est-sug-tema" data-est="ver-tema"[^>]*>\s*<b>[^<]*<\/b> <small>estTema<\/small>/);
  }
});

test('los avisos de la línea de palabras: con sitio, dentro de ella; en móvil, el de comparar antes del título', () => {
  const c = conPalabras({ 'palabras-lista.json': { error: true } }), sitios = () => { const { lista } = c.api.estPantallaPalabras(); return ['est-vista-titulo', 'est-franja', 'estCompararCon', 'data-est="palabra"', 'estErrorSugerencias'].map(x => [lista.indexOf(x), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]); };
  Object.assign(c.api.s, { palabras: [{ k: 'cuba', t: 'Cuba' }], sumar: true, escrito: 'xyz' });
  assert.deepEqual(sitios(), ['est-vista-titulo', 'est-franja', 'estCompararCon', 'data-est="palabra"', 'estErrorSugerencias']);
  c.movil = true; assert.deepEqual(sitios(), ['estCompararCon', 'est-vista-titulo', 'est-franja', 'data-est="palabra"', 'estErrorSugerencias']);
});

test('con muchas coincidencias, la línea sigue donde estaba y la elegida queda a la vista', () => {
  const { estLineaALaVista } = conPalabras().api, linea = (elegida, scrollTop = 0) => ({ scrollTop, offsetTop: 10, clientHeight: 100, querySelector: () => elegida == null ? null : { offsetTop: elegida + 10, offsetHeight: 26 } });
  const queda = (elegida, antes) => { const l = linea(elegida); estLineaALaVista(l, antes); return l.scrollTop; };
  assert.equal(queda(null, 40), 40); assert.equal(queda(52, 40), 40); assert.equal(queda(156, 0), 82); assert.equal(queda(0, 60), 0);
  estLineaALaVista(null, 0);
  // Con el foco en otra fila, manda la del foco; si no está en la línea, la elegida.
  const fila = (k, y) => ({ dataset: { est: 'palabra', valor: k }, offsetTop: y + 10, offsetHeight: 26 }), con = { ...linea(0, 0), querySelectorAll: () => [fila('cuba', 0), fila('trump', 156)] };
  estLineaALaVista(con, 82, 'palabra|trump|'); assert.equal(con.scrollTop, 82);
  estLineaALaVista(con, 82, 'est-buscar-palabra'); assert.equal(con.scrollTop, 0);
});

test('sin publicar, con fallo o con un índice estropeado, «Palabras» lo dice', () => {
  const lista = f => { const c = conPalabras(); c.console = { warn(){} }; c.api.ficheros.set('palabras.json', f); return c.api.estConDatos(c.api.estPantallaPalabras).lista; };
  assert.match(lista({ datos: null }), /estSinPalabras/); assert.match(lista({ error: true }), /estErrorPalabras/);
  assert.match(lista({ datos: { ...INDICE_PALABRAS, sugerencias: [null] } }), /estErrorPalabras.*data-valor="palabras.json"/);
  const c = conPalabras({ 'palabras-lista.json': { error: true } }); c.api.s.escrito = 'xyz';
  assert.match(c.api.estPantallaPalabras().lista, /data-valor="xyz".*estErrorSugerencias.*data-valor="palabras-lista.json"/s);
});

// ── Revisión de «Palabras» ──────────────────────────────────────────────────
// Un índice de dos trozos: `parte` dice qué claves van en cada uno.
function conTrozos(uno, dos, indice = {}){
  const c = conPalabras({ 'palabras.json': { ...INDICE_PALABRAS, trozos: { indice: 2, titulares: 1 }, ...indice }, 'palabras-b-000.json': null });
  const n = Object.fromEntries(['cuba', 'trump', 'rara', 'xyzzy', 'nada', 'zeta'].map(k => [k, c.api.estTrozo(k, 2)]));
  const claves = { mia: ['cuba'], otra: Object.keys(n).filter(k => n[k] !== n.cuba) };
  c.api.ficheros.set(`palabras-b-00${n.cuba}.json`, { datos: { ...TROZO, ...uno }, en: Date.now() });
  c.api.ficheros.set(`palabras-b-00${1 - n.cuba}.json`, { datos: dos.error ? undefined : { ...TROZO, ...dos }, error: dos.error, en: Date.now() });
  return { c, otra: claves.otra, suyo: `palabras-b-00${n.cuba}.json`, ajeno: `palabras-b-00${1 - n.cuba}.json` };
}

test('la lista solo lleva cifras de la noche de su periodo', () => {
  const lista = { generado: 'noche 1', palabras: [['reyes magos', 'Reyes Magos', 6], ['reyes', 'reyes', 40]] };
  const ver = (mas, escrito = '') => { const c = conPalabras(mas); c.api.s.escrito = escrito; return abrir(c, 'cuba').lista; };
  const cifra = n => new RegExp(`<span aria-hidden="true">${n}</span>`);
  assert.match(ver({ 'palabras-lista.json': lista }, 'reyes'), cifra(40)); assert.match(ver({ 'palabras-lista.json': lista }, 'reyes'), cifra(6));
  const vieja = { ...lista, generado: 'noche 0' };
  assert.doesNotMatch(ver({ 'palabras-lista.json': vieja }, 'reyes'), cifra('(6|40)'));
  // La de la abierta y las de sus expresiones salen de su trozo.
  assert.match(ver(), cifra(30)); assert.match(ver(), cifra(5));
  const otro = ver({ 'palabras-b-000.json': { ...TROZO, generado: 'noche 0' } }); assert.doesNotMatch(otro, cifra('\\d+')); assert.match(otro, /data-valor="cuba libre"/);
});

test('las sugerencias llevan la cifra del índice, en móvil y al lado; si falta, van sin ella y sin un 0', () => {
  const c = conPalabras({ 'palabras.json': { ...INDICE_PALABRAS, sugerencias: [['cuba', 'Cuba', 5288], ['reyes magos', 'Reyes Magos', 612], ['dgt', 'DGT']] }, 'palabras-b-000.json': null });
  for (const movil of [false, true]){
    c.movil = movil; const { lista } = c.api.estPantallaPalabras(), cifra = k => lista.match(new RegExp(`data-valor="${k}".*?</button>`, 's'))[0].match(/<span.*<\/span>/)?.[0];
    assert.equal(cifra('cuba'), '<span class="sr-only">estNTitulares{&quot;n&quot;:&quot;5.288&quot;}</span><span aria-hidden="true">5.288</span>');
    assert.match(cifra('reyes magos'), />612</); assert.equal(cifra('dgt'), undefined);
    assert.doesNotMatch(lista, /reintentar|estCargando/); assert.ok(!c.api.estFicherosQueTocan().includes('palabras-lista.json'));
  }
});

test('al entrar salen las doce primeras sugerencias, en móvil y al lado; al buscar no hay ese tope', () => {
  const palabras = Array.from({ length: 18 }, (_, i) => ['p' + i, 'P' + i, 100 - i]), c = conPalabras({ 'palabras.json': { ...INDICE_PALABRAS, sugerencias: palabras }, 'palabras-lista.json': { generado: 'noche 1', palabras } });
  const claves = () => [...c.api.estPantallaPalabras().lista.matchAll(/data-est="palabra" data-valor="([^"]+)"/g)].map(m => m[1]);
  for (const movil of [false, true]){
    c.movil = movil; c.api.s.escrito = ''; assert.deepEqual(claves(), palabras.slice(0, 12).map(([k]) => k));
    c.api.s.escrito = 'p17'; assert.deepEqual(claves(), ['p17']);
  }
});

test('un medio que el índice conoce y el trozo no, no sale en la ficha con un cero', () => {
  const c = conPalabras({ 'palabras.json': { ...INDICE_PALABRAS, medios: { 'a.es': { titulares: 1000 }, 'nuevo.es': { titulares: 700 } } } }), { detalle } = abrir(c, 'cuba');
  assert.doesNotMatch(detalle, /nuevo/i); assert.match(detalle, /<dt>estMedios<\/dt><dd>2</); assert.doesNotMatch(detalle, /<td>0<\/td>/);
});

test('al comparar, si los periodos difieren cada cifra lleva el suyo, también un cero o una menos usada', () => {
  const viejo = { generado: 'noche 0', periodo: ['2026-12-27', '2026-12-28'], p: {}, a: {} };
  const { c, otra, ajeno } = conTrozos({}, viejo), k = otra[0];
  for (const r of [{}, { [k]: 1 }]){
    c.api.ficheros.get(ajeno).datos = { ...TROZO, ...viejo, r };
    const { detalle } = abrir(c, 'cuba', k);
    assert.match(detalle, /<th scope="col">estPalabra<\/th>/); assert.match(detalle, /<small>28 dic – 29 dic<\/small>/); assert.match(detalle, /<small>27 dic – 28 dic<\/small>/);
  }
  const igual = conTrozos({}, { p: {}, a: {}, r: {} }), { detalle } = abrir(igual.c, 'cuba', igual.otra[0]);
  assert.match(detalle, /<th scope="col">28 dic – 29 dic<\/th>/); assert.doesNotMatch(detalle, /<small>/);
});

test('reintentar cancela lo pedido antes, y una respuesta anterior no lo pisa', async () => {
  const c = conTemas(), pedidas = [], viejos = deLaNoche('noche 1', 1), oyentes = {};
  c.fetch = (url, { signal }) => new Promise(bien => pedidas.push({ nombre: url.split('/').at(-1), signal, llega: p => bien({ ok: true, json: async () => p }) }));
  guardar(c, viejos, 61); c.api.estRenovar();
  const primeras = pedidas.splice(0); assert.equal(primeras.length, 2);
  conPulsar(c, oyentes)({ est: 'reintentar-fichero', valor: `${TEMAS} ${TITULARES}` });
  assert.ok(primeras.every(x => x.signal.aborted));
  c.api.estPedirFicheros([TEMAS, TITULARES]); assert.equal(pedidas.length, 2);
  const buenos = deLaNoche('noche 3', 2), malos = deLaNoche('noche 2', 1);
  pedidas.forEach(x => x.llega(buenos[x.nombre === TEMAS ? 0 : 1])); await espera(); await espera();
  primeras.forEach(x => x.llega(malos[x.nombre === TEMAS ? 0 : 1])); await espera(); await espera();
  assert.equal(c.api.ficheros.get(TEMAS).datos, buenos[0]); assert.equal(c.api.ficheros.get(TITULARES).datos, buenos[1]);
});

test('una respuesta que ya no es la última de su fichero no se guarda, aunque no se cancelara', async () => {
  const c = conTemas(), pedidas = [];
  c.fetch = () => new Promise(bien => pedidas.push(p => bien({ ok: true, json: async () => p })));
  c.api.estPedirFicheros([TEMAS]); c.api.ficheros.delete(TEMAS); c.api.estPedirFicheros([TEMAS]);
  const [a] = deLaNoche('noche 1', 1), [b] = deLaNoche('noche 2', 1);
  pedidas[1](b); await espera(); await espera(); pedidas[0](a); await espera(); await espera();
  assert.equal(c.api.ficheros.get(TEMAS).datos, b);
});

test('renovar la madre con x: [null] mientras está abierta su expresión conserva la anterior', async () => {
  const c = conPalabras(), nombre = 'palabras-b-000.json';
  c.api.s.madre = { k: 'cuba', t: 'Cuba' };
  c.api.s.palabras = [{ k: 'cuba libre', t: 'Cuba libre' }];
  const datos = { ...TROZO, generado: 'noche 2', p: { cuba: fichaDe('Cuba', 30, { x: [null] }) } };
  c.fetch = async url => ({ ok: true, json: async () => url.endsWith(nombre) ? datos : INDICE_PALABRAS });
  c.api.ficheros.get(nombre).en = 0;
  c.api.estPedirFicheros([nombre, 'palabras.json'], true);
  await espera(); await espera();
  assert.ok(c.api.estFicherosQueTocan().includes(nombre));
  assert.equal(c.api.ficheros.get(nombre).datos, TROZO);
  assert.match(c.api.estPantallaPalabras().lista, /data-valor="cuba libre"/);
});

test('un trozo mal formado estropea su palabra, no las otras ni la pantalla', async () => {
  for (const mal of [p => { p.s = null; }, p => { p.d = null; }]){
    const { c, otra } = conTrozos({}, {}), datos = structuredClone(TROZO), k = otra[0]; datos.p = { [k]: fichaDe('Otra', 9) }; mal(datos.p[k]);
    c.fetch = async () => ({ ok: true, json: async () => datos }); const nombre = `palabras-b-00${c.api.estTrozo(k, 2)}.json`; c.api.ficheros.delete(nombre);
    c.api.estPedirFicheros([...c.api.ficheros.keys(), nombre]); await espera(); await espera(); assert.equal(c.api.ficheros.get(nombre).error, true);
  }
  // Lo que la comprobación no ve falla al preparar su palabra, y ahí se queda.
  for (const campo of [{ hasta: 'ayer' }, { titulares_medio: undefined }]){
    const { c, otra, suyo, ajeno } = conTrozos({}, {}), k = otra[0]; c.console = { warn(){} };
    c.api.ficheros.set(ajeno, { datos: { ...TROZO, p: { [k]: fichaDe('Otra', 9) }, a: {}, r: {}, ...campo } });
    c.api.s.palabras = [{ k: 'cuba', t: 'Cuba' }, { k, t: k }];
    const { detalle, lista } = c.api.estConDatos(c.api.estPantallaPalabras);
    assert.match(detalle, /Cuba<\/th><td>30<\/td>/); assert.match(detalle, new RegExp(`estErrorPalabras.*data-valor="${ajeno}"`)); assert.match(lista, /estSugerencias/);
    assert.ok(c.api.ficheros.get(suyo).datos && c.api.ficheros.get('palabras.json').datos);
  }
  const c = conPalabras({ 'palabras-b-000.json': { ...TROZO, p: { cuba: fichaDe('Cuba', 30, { x: [null] }) } } }); c.console = { warn(){} }; c.api.s.palabras = [{ k: 'cuba', t: 'Cuba' }];
  const { lista, detalle } = c.api.estConDatos(c.api.estPantallaPalabras);
  assert.match(lista, /data-valor="reyes magos"/); assert.match(detalle, /reintentar-fichero/); assert.ok(c.api.ficheros.get('palabras.json').datos);
});

test('comparar dos formas de la misma deja una sola elegida, que se quita y deja sitio a otras dos', () => {
  const c = conPalabras(); c.requestAnimationFrame = () => {}; c.document = { getElementById: () => null, querySelector: () => ({}), querySelectorAll: () => [] };
  const claves = () => copia(c.api.s.palabras).map(x => x.k);
  abrir(c, 'cuba', 'cubas'); assert.deepEqual(claves(), ['cuba']);
  const { detalle } = abrir(c, 'cuba', 'cubas', 'trump'); assert.deepEqual(claves(), ['cuba', 'trump']); assert.match(detalle, /data-est="comparar"/);
  c.api.estQuitarPalabra('cuba'); c.api.estPantallaPalabras(); assert.deepEqual(claves(), ['trump']);
  c.api.estComparar(); c.api.estElegirPalabra('cubas', 'cubas'); c.api.estPantallaPalabras(); assert.deepEqual(claves(), ['trump', 'cubas']);
  // Mientras falta un trozo no se sabe si son la misma.
  c.api.ficheros.delete('palabras-b-000.json'); abrir(c, 'cuba', 'cubas'); assert.deepEqual(claves(), ['cuba', 'cubas']);
});

test('la curva de otra noche avisa de los días provisionales también en su texto accesible', () => {
  const c = conPalabras({ 'palabras-b-000.json': { ...TROZO, generado: 'noche 0' } });
  for (const claves of [['cuba'], ['cuba', 'trump']]){
    const { detalle } = abrir(c, ...claves);
    assert.match(detalle, /role="img" aria-label="[^"]*estProvisionalDesconocido"/);
    assert.match(detalle, /<p class="est-nota">estProvisionalDesconocido<\/p>/);
    assert.doesNotMatch(detalle, /est-aro|estRevisable/);
  }
  assert.doesNotMatch(abrir(conPalabras(), 'cuba').detalle, /estProvisionalDesconocido/);
  // Si solo una es de otra noche, la nota dice cuál.
  const mezcla = conTrozos({}, { generado: 'noche 0' }), una = abrir(mezcla.c, 'cuba', mezcla.otra[0]).detalle;
  assert.match(una, /<p class="est-nota">[^<]+ · estProvisionalDesconocido<\/p>/); assert.doesNotMatch(una, /<p class="est-nota">[^<]*Cuba[^<]* · estProv/);
});

test('los días provisionales llevan un punto hueco y lo dicen, solo si el trozo es de la noche del índice', () => {
  const c = conPalabras(); let { detalle } = abrir(c, 'cuba');
  assert.match(detalle, /aria-label="[^"]*&quot;0&quot;\}; mar, 29 dic: 30,0 · [^"]*\} · estRevisable"/);
  assert.equal(detalle.match(/class="est-t0 est-aro" d="(M[^"]*)"/)[1].match(/M/g).length, 1); assert.match(detalle, /est-curva-prov[^>]*><i><\/i> estRevisable/);
  ({ detalle } = abrir(c, 'cuba', 'trump')); assert.match(detalle, /Cuba 30,0, estRevisable · Trump 12,0, estRevisable/); assert.match(detalle, /class="est-t1 est-aro"/);
  for (const mas of [{ 'palabras-b-000.json': { ...TROZO, generado: 'noche 0' } }, { 'palabras.json': { ...INDICE_PALABRAS, provisional_desde: null } }])
    assert.doesNotMatch(abrir(conPalabras(mas), 'cuba').detalle, /estRevisable|est-aro/);
});

test('sin un tema abierto no se bajan los titulares de «Temas»', () => {
  const c = conTemas(), piden = () => copia(c.api.estFicherosQueTocan()), llega = datos => c.api.ficheros.set(TEMAS, { datos });
  for (const movil of [false, true]){
    c.movil = movil; c.api.ficheros.clear(); c.api.s.tema = movil ? 'cuba' : '';
    assert.deepEqual(piden(), [TEMAS]);
    llega(null); assert.deepEqual(piden(), [TEMAS]); llega(temasDe('2026-12-29', [])); assert.deepEqual(piden(), [TEMAS]);
    llega(temasDe('2026-12-29', [tema('cuba', 8, 9)])); assert.deepEqual(piden(), [TEMAS, TITULARES]);
  }
  c.api.s.tema = ''; assert.deepEqual(piden(), [TEMAS]);
});

// Pulsa de verdad: por el mismo oyente que el panel.
function conPulsar(c, oyentes = {}, nodos = {}){
  const nodo = () => ({ addEventListener(){}, style: { setProperty(){} }, focus(){}, getBoundingClientRect: () => ({ top: 0, bottom: 0 }) });
  nodos['estadisticas-panel'] = { ...nodo(), addEventListener: (tipo, f) => { oyentes[tipo] = f; } };
  c.document = { getElementById: id => nodos[id] ||= nodo(), querySelector: () => ({}), querySelectorAll: () => [], activeElement: null };
  c.ResizeObserver = class { observe(){} }; const { matchMedia } = c; c.matchMedia = q => ({ ...matchMedia(q), addEventListener(){} });
  c.api.wireEstadisticas();
  return (dataset, mas = {}) => oyentes.click({ target: { matches: () => false, closest: () => ({ dataset, isConnected: true, closest: () => null, ...mas }) } });
}

test('pulsar un tema en «Palabras» lo abre en «Temas», con el foco en su detalle', () => {
  const c = conPalabras(), nodos = {}, pulsar = conPulsar(c, {}, nodos); let foco = 0;
  c.api.ficheros.set(TEMAS, { datos: temasDe('2026-12-29', [tema('otro', 20, 40), tema('cuba', 12, 40)]) });
  let alto = 300, sube = 0; c.requestAnimationFrame = () => { sube++; };
  nodos['est-detalle-titulo'] = { focus(){ foco++; }, getBoundingClientRect: () => ({ top: alto }) };
  pulsar({ est: 'ver-tema', valor: 'cuba' }, { isConnected: false });
  assert.equal(c.api.s.vista, 'temas'); assert.equal(c.api.estTemaAbierto().id, 'cuba'); assert.equal(foco, 1);
  pulsar({ est: 'vista', valor: 'palabras' }); assert.equal(c.api.s.vista, 'palabras');
  // Desde una ficha a otra palabra, lo escrito deja de valer; desde la lista, sigue.
  c.api.s.escrito = 'cuba'; pulsar({ est: 'palabra', valor: 'cuba', texto: 'Cuba' }); assert.equal(c.api.s.escrito, 'cuba');
  pulsar({ est: 'palabra', valor: 'trump', texto: 'Trump', zona: 'ficha' }); assert.equal(c.api.s.escrito, ''); assert.equal(c.api.estElegidas()[0].k, 'trump'); assert.equal(sube, 0);
  // Desde el final de una ficha larga se vuelve al título de la nueva.
  alto = -200; pulsar({ est: 'palabra', valor: 'cuba', texto: 'Cuba', zona: 'ficha' }); assert.equal(sube, 1);
});

test('un grupo regional lleva a «Por comunidad»: en su detalle o, en móvil, bajo su fila', () => {
  const c = html(contexto()); c.api.s.indice = { ...indice(), medios: { ...catalogo, 'e.es': { n: 'E', g: 'Regional · Aragón' } }, serie: { ...indice().serie, 'c.gal': { titulares: [4, 5] }, 'e.es': { titulares: [1, 2] } } };
  const boton = g => new RegExp(`data-est="por-comunidad" data-valor="${g}"`);
  assert.match(c.api.estDetalle('g:Regional · Galicia'), boton('g:Regional · Galicia')); assert.match(c.api.estDetalle('f:Regional'), boton('f:Regional'));
  for (const clave of ['', 'g:Nacional', 'm:c.gal']) assert.doesNotMatch(c.api.estDetalle(clave), /por-comunidad/);
  c.api.s.abiertos.add('f:Regional').add('g:Regional · Galicia').add('g:Nacional');
  assert.doesNotMatch(c.api.estFilas(), /por-comunidad/); c.movil = true;
  assert.deepEqual([...c.api.estFilas().matchAll(/por-comunidad" data-valor="([^"]+)"/g)].map(m => m[1]), ['f:Regional', 'g:Regional · Galicia']);
});
