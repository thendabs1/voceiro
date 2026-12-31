import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenizeQuery, normalize, normDomain } from '../../shared/parser.js';
import { interpretarConsulta, paraPrensa } from '../../shared/busqueda/consulta.js';
import { compilarRegla } from '../../shared/busqueda/reglas.js';

const codigo = ['14-estadisticas-medios.js', '14-estadisticas.js'].map(f => readFileSync(new URL('../../front/app/' + f, import.meta.url), 'utf8')).join('');
const catalogo = {
  'a.es': { n: 'A', g: 'Nacional' }, 'b.es': { n: 'B', g: 'Nacional' },
  'c.gal': { n: 'C', g: 'Regional · Galicia' }, 'd.es': { n: 'D', g: 'Nacional' },
};
const indice = () => ({ generado: '2026-10-24T04:00:00+02:00', medios: catalogo,
  dias: [{ fecha: '2026-10-23' }, { fecha: '2026-10-22' }], serie_dias: ['2026-10-22', '2026-10-23'],
  serie: { 'a.es': { titulares: [null, 0] }, 'b.es': { titulares: [2, 3] } },
});
const dia = fecha => ({ fecha, medios: { 'a.es': { pub: { titulares: 0 } }, 'b.es': { pub: { titulares: 3, fechas: { solo_dia: 2, con_hora: 1 } } } } });
const copia = v => JSON.parse(JSON.stringify(v));
function contexto(){
  const c = { tokenizeQuery, normalize, normDomain, compilarRegla, ACCES: { lang: 'es' }, Intl, Date, AbortController, AbortSignal, structuredClone,
    DATA_BASE: 'https://datos.example', BACKENDS: { cf: { data: 'https://datos.example' }, deno: { data: 'https://alternativo.example' } },
    PRESETS: { lista: [], activo: '' }, PRESET_ACTIVO: false,
  };
  c.movil = false; c.matchMedia = () => ({ matches: c.movil });
  runInNewContext(codigo + '\nthis.api = { s: ESTADISTICAS, seleccionEstadisticas, ordenEstadisticas, validarIndiceEstadisticas, cargarEstadisticas, pedirEstadisticas, cerrarEstadisticas, familiasEstadisticas, normalidadEstadisticas, estAmbito, estDominios, estBarra, estParrilla, estFilas, estDetalle, estRaros, estRango, estSuma, estSeleccionar }; pintarEstadisticas = () => {};', c);
  const s = c.api.s;
  s.abierto = true; s.fecha = '2026-10-23';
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
  assert.match(c.api.estDetalle('m:b.es', 'x'), /estErrorDia.*data-est="reintentar"/);
  falla = false;
  await c.api.cargarEstadisticas();
  assert.equal(c.api.s.error, false); assert.doesNotMatch(c.api.estDetalle('m:b.es', 'x'), /estErrorDia/);
});

test('al renovar, quien miraba el último día pasa al nuevo; quien eligió otro se queda', async () => {
  const nuevo = () => ({ ...indice(), generado: '2026-10-25T04:00:00+02:00', dias: ['2026-10-24', '2026-10-23', '2026-10-22'].map(fecha => ({ fecha })),
    serie_dias: ['2026-10-22', '2026-10-23', '2026-10-24'], serie: { 'b.es': { titulares: [2, 3, 4] } } });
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

// ── Qué es normal ──
// 30 días desde el lunes 30 de noviembre de 2026; el 29 es el martes 29 de diciembre.
const TREINTA = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 10, 30 + i)).toISOString().slice(0, 10));
const serieDe = (f, { ok = () => 70, pasadas = () => 77 } = {}) => ({ titulares: TREINTA.map((_, i) => f(i)), pasadas: TREINTA.map((_, i) => pasadas(i)), ok: TREINTA.map((_, i) => ok(i)) });
const finde = i => i % 7 > 4;
function ventana(series, grupos = {}){
  const c = html(contexto());
  c.api.s.indice = { generado: '2026-12-30T12:00:23+01:00', dias: TREINTA.map((fecha, i) => ({ fecha, cerrado: i < 27 })).reverse(), serie_dias: TREINTA, serie: series,
    medios: Object.fromEntries(Object.keys(series).filter(d => grupos[d] !== null).map(d => [d, { n: d.toUpperCase(), g: grupos[d] || 'Nacional' }])) };
  c.api.s.fecha = TREINTA[29];
  c.n = c.api.normalidadEstadisticas(c.api.s.indice);
  return c;
}

test('lo habitual es la mediana de los otros mismos días de la semana: un domingo flojo es normal', () => {
  const { n } = ventana({ 'a.es': serieDe(i => finde(i) ? 20 : 100), 'b.es': serieDe(i => i === 27 ? 5 : finde(i) ? 40 : 100) });
  assert.equal(n.habitual('a.es', 27), 20); assert.equal(n.estado('a.es', 27), 'normal');
  assert.equal(n.habitual('a.es', 29), 100);
  assert.equal(n.estado('b.es', 27), 'muy-baja');
  // Con un solo día comparable no hay referencia, y sin ella no hay aviso.
  const corto = ventana({ 'a.es': serieDe(i => i < 21 ? null : i === 29 ? 1 : 100, { pasadas: i => i < 21 ? 0 : 77, ok: i => i < 21 ? 0 : 77 }) });
  assert.equal(corto.n.habitual('a.es', 29), null); assert.equal(corto.n.estado('a.es', 29), 'normal');
  assert.match(corto.api.estDetalle('m:a.es', 'x'), /estSinReferencia/);
});

test('en festivo baja toda la familia y solo avisa quien baja mucho más; quien publica como siempre no va de más', () => {
  const series = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map(x => [x + '.es', serieDe(i => i === 25 ? 40 : 100)]));
  series['f.es'] = serieDe(i => i === 25 ? 5 : 100);
  series['g.es'] = serieDe(() => 100);
  // Una familia de menos de cinco usa el ritmo general.
  series['h.gal'] = serieDe(i => i === 25 ? 40 : 100);
  const c = ventana(series, { 'h.gal': 'Regional · Galicia' });
  assert.equal(c.n.ritmo('a.es', 25), .4); assert.equal(c.n.ritmo('h.gal', 25), .4);
  assert.equal(c.n.ritmo('a.es', 24), 1);
  assert.deepEqual(copia(c.api.estRaros(Object.keys(series), 25)), [{ d: 'f.es', estado: 'muy-baja' }]);
  c.api.s.fecha = TREINTA[25];
  assert.match(c.api.estDetalle('m:f.es', 'x'), /estHabitual\{[^}]*&quot;n&quot;:&quot;100&quot;\}\S* estRitmo\{&quot;n&quot;:&quot;40&quot;\}/);
});

test('el ritmo nunca pasa de 1 y no cuenta a los medios sin leer', () => {
  const series = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map(x => [x + '.es', serieDe(i => i === 29 ? 300 : 100)]));
  series['f.es'] = serieDe(i => i === 29 ? null : 100, { ok: i => i === 29 ? 0 : 77 });
  const { n } = ventana(series);
  assert.equal(n.ritmo('a.es', 29), 1); assert.equal(n.estado('a.es', 29), 'muy-alta');
});

test('sin una sola lectura buena se avisa siempre, también con pocos titulares o rescates de otro día', () => {
  const caido = { ok: i => i === 29 ? 0 : 77 };
  const c = ventana({ 'a.es': serieDe(i => i === 29 ? null : 100, caido), 'b.es': serieDe(i => i === 29 ? null : 3, caido), 'c.es': serieDe(() => 100, caido) });
  assert.deepEqual(copia(c.api.estRaros(['a.es', 'b.es', 'c.es'], 29)).map(x => x.estado), ['sin-leer', 'sin-leer', 'sin-leer']);
  const ficha = c.api.estDetalle('m:a.es', 'x');
  assert.match(ficha, /estNoLeido estFallaron\{&quot;n&quot;:&quot;77&quot;,&quot;total&quot;:&quot;77&quot;\}/);
  assert.match(c.api.estFilas(), /data-valor="m:a\.es" data-zona="raros"[\s\S]*?<span class="est-v">—<\/span>\s*<span class="est-p">estSinLeer</);
});

test('con pocos titulares no se avisa: ni por debajo de 10 habituales ni con menos de 10 de diferencia', () => {
  const { n } = ventana({ 'a.es': serieDe(i => i === 29 ? 0 : 9), 'b.es': serieDe(i => i === 29 ? 3 : 12), 'c.es': serieDe(i => i === 29 ? 2 : 12), 'd.es': serieDe(i => i === 29 ? 40 : 9),
    ...Object.fromEntries(['v', 'w', 'x', 'y', 'z'].map(x => [x + '.es', serieDe(() => 50)])) });
  assert.equal(n.estado('a.es', 29), 'normal'); assert.equal(n.estado('b.es', 29), 'normal');
  assert.equal(n.estado('c.es', 29), 'muy-baja'); assert.equal(n.estado('d.es', 29), 'normal');
});

test('un hueco no es un cero: leído sin titulares cuenta 0; sin lecturas, no cuenta', () => {
  const c = ventana({ 'a.es': serieDe(i => i === 29 ? null : 100), 'b.es': serieDe(() => null, { ok: () => 0, pasadas: () => 0 }),
    'c.es': serieDe(i => [1, 8].includes(i) ? null : 100, { ok: i => [1, 8].includes(i) ? 0 : 77 }) });
  assert.equal(c.n.valores('a.es')[29], 0); assert.equal(c.n.estado('a.es', 29), 'muy-baja');
  assert.equal(c.n.valores('b.es')[29], null); assert.equal(c.n.estado('b.es', 29), 'hueco');
  assert.equal(c.api.estSuma(['b.es'])[29], null); assert.equal(c.api.estSuma(['a.es', 'b.es'])[29], 0);
  assert.equal(c.n.habitual('c.es', 29), 100);
  assert.match(c.api.estDetalle('m:b.es', 'x'), /<b>—<\/b> estSinDatos/);
});

test('un día leído a medias no rebaja lo habitual mientras queden otros dos', () => {
  const roto = i => [8, 15].includes(i);
  const { n } = ventana({ 'a.es': serieDe(i => roto(i) ? 5 : 100, { ok: i => roto(i) ? 1 : 77 }), 'b.es': serieDe(i => [8, 15, 22].includes(i) ? 5 : 100, { ok: i => [8, 15, 22].includes(i) ? 1 : 77 }) });
  assert.equal(n.habitual('a.es', 29), 100);
  assert.equal(n.habitual('b.es', 29), 5);
});

// ── Pantalla ──
test('la frase compara el total con el mismo día de la semana y los grupos suman lo mismo', () => {
  const c = ventana({ 'a.es': serieDe(i => i === 29 ? 80 : 100), 'b.gal': serieDe(i => i === 29 ? 60 : 100), 'viejo.es': serieDe(() => 0) }, { 'b.gal': 'Regional · Galicia', 'viejo.es': null });
  const p = c.api.estParrilla();
  assert.match(p, /estFrase\{&quot;n&quot;:&quot;140&quot;,&quot;m&quot;:&quot;2&quot;\}/);
  assert.match(p, /estFraseMenos\{&quot;p&quot;:&quot;30\s%&quot;,&quot;dia&quot;:&quot;martes&quot;\}/);
  const v = [...p.matchAll(/data-valor="(|g:[^"]+)"[\s\S]*?class="est-v">([^<]+)</g)].map(m => [m[1], m[2]]);
  assert.deepEqual(v, [['', '140'], ['g:Nacional', '80'], ['g:Regional', '60'], ['g:estSinSeguimiento', '0']]);
});

test('el árbol va de familia a grupo y medio, plegado y de más a menos titulares', () => {
  const c = ventana({ 'a.es': serieDe(() => 10), 'b.gal': serieDe(() => 20), 'c.cat': serieDe(() => 30), 'd.cat': serieDe(() => 40) },
    { 'b.gal': 'Regional · Galicia', 'c.cat': 'Regional · Cataluña', 'd.cat': 'Regional · Cataluña' });
  const filas = () => [...c.api.estFilas().matchAll(/data-valor="([^"]+)" data-zona="arbol"/g)].map(m => m[1]);
  assert.deepEqual(filas(), ['g:Regional', 'g:Nacional']);
  c.document = { querySelector: () => ({}) };
  c.api.estSeleccionar('g:Regional');
  assert.equal(c.api.s.sel, 'g:Regional');
  assert.deepEqual(filas(), ['g:Regional', 'g:Regional · Cataluña', 'g:Regional · Galicia', 'g:Nacional']);
  c.api.estSeleccionar('g:Regional · Cataluña'); c.api.estSeleccionar('g:Nacional');
  assert.deepEqual(filas(), ['g:Regional', 'g:Regional · Cataluña', 'm:d.cat', 'm:c.cat', 'g:Regional · Galicia', 'g:Nacional', 'm:a.es']);
  // Volver a un grupo abierto lo enseña; otra pulsación lo pliega.
  c.api.estSeleccionar('g:Regional'); assert.ok(c.api.s.abiertos.has('g:Regional'));
  c.api.estSeleccionar('g:Regional'); assert.ok(!c.api.s.abiertos.has('g:Regional'));
  // En móvil el grupo solo se despliega: la hoja es para los medios.
  c.movil = true; c.api.s.sel = '';
  c.api.estSeleccionar('g:Regional'); assert.equal(c.api.s.sel, ''); assert.ok(c.api.s.abiertos.has('g:Regional'));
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
  const barras = c.api.estDetalle('m:a.es', 'x').match(/<button[^>]*data-zona="barras"[^>]*>/g);
  assert.equal(barras.length, 30);
  assert.match(barras[29], /tabindex="0" aria-current="date"/); assert.match(barras[3], /tabindex="-1" disabled/);
  assert.equal(barras.filter(b => b.includes('tabindex="0"')).length, 1);
});

test('horas, secciones y recogida salen del fichero del día elegido, sin contadores a cero', () => {
  const c = ventana({ 'a.es': serieDe(() => 10), 'b.es': serieDe(() => 5) }), porHora = h => Array.from({ length: 24 }, (_, i) => i === h ? 3 : 0);
  c.api.s.dia = { fecha: TREINTA[29], medios: { 'b.es': { pub: { titulares: 3, por_hora: porHora(9) } },
    'a.es': { pub: { titulares: 5, fechas: { con_hora: 3 }, por_hora: porHora(14), primera: '06:55', ultima: '22:50', retraso_min: { p50: 54 }, secciones: { deportes: 2, 'mi-zona': 3 } },
      runs: { pasadas: 48, ok: 46, rescates: 0, racha_fallos_min: 0, errores: { 'HTTP 503': 2 }, ultimo_estado: 'fallo' } } } };
  const ficha = () => c.api.estDetalle('m:a.es', 'x');
  assert.match(ficha(), /estPico\{&quot;hora&quot;:14,&quot;n&quot;:&quot;3&quot;\} estHorasEstimadas\{&quot;n&quot;:&quot;2&quot;\}/);
  assert.match(ficha(), /<dt>mi zona<\/dt><dd>3<\/dd><dt>deportes<\/dt><dd>2<\/dd>/);
  assert.match(ficha(), /06:55–22:50/); assert.match(ficha(), /54 min/);
  assert.match(ficha(), /estPasadasBuenas<\/dt><dd>estNDe\{&quot;n&quot;:&quot;46&quot;,&quot;total&quot;:&quot;48&quot;\}/);
  assert.match(ficha(), /estUltimaFallo/); assert.match(ficha(), /<dt>HTTP 503<\/dt><dd>× 2<\/dd>/);
  assert.doesNotMatch(ficha(), /estRescates|estRachaFallos/);
  // Sin errores guardados, lo que respondió cada fuente; el rescate sí se cuenta.
  c.api.s.dia.medios['a.es'].runs = { pasadas: 48, ok: 48, rescates: 7, errores: {}, intentos: { RSS: { 'HTTP 403': 7, ok: 41 }, Scraping: { ok: 7 } }, ultimo_estado: 'ok' };
  assert.match(ficha(), /estRescates<\/dt><dd>7<\/dd>/); assert.match(ficha(), /<dt>RSS: HTTP 403<\/dt><dd>× 7<\/dd>/);
  assert.doesNotMatch(ficha(), /Scraping|estUltimaFallo/);
  // El total suma las horas de todos y no lleva recogida.
  assert.match(c.api.estDetalle('', 'x'), /9 h: 3[\s\S]*14 h: 3/); assert.doesNotMatch(c.api.estDetalle('', 'x'), /estRecogida/);
  // De otro día no se enseña nada de este.
  c.api.s.fecha = TREINTA[28];
  assert.doesNotMatch(ficha(), /estPico|estRecogida/);
  c.api.s.cargando = true; assert.match(ficha(), /estCargando/);
});

test('un medio que salió del catálogo está en «Todos» y conserva su detalle', () => {
  const c = ventana({ 'a.es': serieDe(() => 10), 'viejo.es': serieDe(() => 6) }, { 'viejo.es': null });
  assert.ok(c.api.estDominios().includes('viejo.es'));
  assert.match(c.api.estDetalle('m:viejo.es', 'x'), /viejo\.es · estSinSeguimiento/);
  assert.match(c.api.estDetalle('m:nunca.es', 'x'), /<b>—<\/b> estSinDatos/);
  c.api.s.ambito = 'grupo:Nacional';
  assert.ok(!c.api.estDominios().includes('viejo.es'));
});

test('nombres, secciones, fuentes y errores del JSON se escapan', () => {
  const malo = '<img src=x onerror=alert(1)>', c = ventana({ 'a.es': serieDe(() => 10) }, { 'a.es': malo });
  c.api.s.indice.medios['a.es'].n = malo; c.api.s.abiertos.add('g:' + malo);
  c.api.s.dia = { fecha: TREINTA[29], medios: { 'a.es': { pub: { titulares: 4, secciones: { [malo]: 3, b: 1 }, fuentes: { [malo]: 4 } }, runs: { pasadas: 2, ok: 1, errores: { [malo]: 1 } } } } };
  const todo = c.api.estDetalle('m:a.es', 'x') + c.api.estParrilla() + c.api.estBarra();
  assert.doesNotMatch(todo, /<img/); assert.ok(todo.match(/&lt;img/g).length >= 7);
});
