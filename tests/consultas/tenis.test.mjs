import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { crearConsultas, crearPresupuesto } from '../../workers/deno-buscar/src/consultas/index.js';
import { leerIdTenis, normalizarTenis } from '../../workers/deno-buscar/src/consultas/tenis.js';
import { ESPN, admiteConsultaESPN, BALONCESTO, admiteConsultaBaloncesto, leerIdBaloncesto } from '../../shared/consultas/registro.js';
import { fechaValida, sumarDiasCalendario } from '../../shared/calendario/fechas.js';
import { traducir } from '../../front/idiomas/index.js';
import { codigoDeportes, stubsDeportes } from './deportes-contexto.mjs';

const leer = ruta => readFileSync(new URL(ruta, import.meta.url), 'utf8');
const muestra = circuito => JSON.parse(leer(`./muestras/espn-tenis-${circuito}.json`));
const encuentros = d => d.events.flatMap(t => t.groupings.flatMap(g => g.competitions));
const lista = (circuito, fecha) => normalizarTenis(muestra(circuito), circuito, fecha);
const idLista = circuito => `espn:resultados/${circuito}`;

// `porPeticion`: milisegundos que tarda cada respuesta del origen.
function banco({ respuestas = [muestra('atp')], maxDiario = 1000, porPeticion = 0 } = {}) {
  let tiempo = Date.parse('2026-11-05T12:00Z');
  const cache = new Map(), peticiones = [];
  const ahora = () => tiempo;
  const opciones = { ahora, entorno: () => maxDiario,
    presupuesto: crearPresupuesto({ ahora }),
    abrirCache: async () => ({ match: async req => cache.get(req.url)?.clone(),
      put: async (req, r) => { cache.set(req.url, r.clone()); } }),
    fetch: async (url, opciones) => {
      peticiones.push({ url, opciones });
      tiempo += porPeticion;
      assert.equal(opciones.headers.Origin, undefined);
      assert.equal(opciones.headers['User-Agent'], 'Voceiro/1.0 (+https://thendabs1.github.io/voceiro/; consultas puntuales)');
      assert.ok(respuestas.length, 'petición de origen imprevista');
      const r = respuestas.shift();
      return r instanceof Response ? r : Response.json(r);
    } };
  const crear = () => crearConsultas(opciones);
  const manejador = crear();
  const pedir = async (params, handler = manejador, ruta = '/consulta/ficha') => {
    const r = await handler(new URL(`https://voceiro.test${ruta}?${new URLSearchParams(params)}`));
    return { r, d: await r.json() };
  };
  return { pedir, buscar: params => pedir(params, manejador, '/consulta'), crear, cache, peticiones, avanzar: ms => { tiempo += ms; } };
}

test('ATP y WTA: fechas filtradas, cuadros y dos lados sin local ni visitante', () => {
  for (const circuito of ['atp', 'wta']) {
    assert.deepEqual(ESPN[circuito], ['tennis', circuito]);
    assert.ok(admiteConsultaESPN('resultados', circuito));
    assert.ok(admiteConsultaESPN('partido', circuito));
    assert.equal(admiteConsultaESPN('clasificacion', circuito), false);
    const d = muestra(circuito), f = normalizarTenis(d, circuito, '2026-11-05');
    assert.ok(encuentros(d).some(c => !c.date.startsWith(f.fecha)));
    assert.equal(f.partidos.length, encuentros(d).filter(c => c.date.startsWith(f.fecha)).length);
    assert.ok(f.partidos.length);
    for (const p of f.partidos) {
      assert.equal(p.vista, 'encuentro_tenis');
      assert.equal(leerIdTenis(p.id).fecha, f.fecha);
      assert.ok(p.inicio === null || p.inicio.startsWith(f.fecha));
      assert.equal(p.lados.length, 2);
      assert.ok(p.torneo.id && p.cuadro.id && p.ronda);
      assert.equal('local' in p || 'visitante' in p || 'marcador' in p, false);
      assert.equal(p.referencias_agenda.length, circuito === 'atp' ? 2 : 0);
      if (circuito === 'atp') assert.deepEqual(p.referencias_agenda.map(r => [r.proveedor, r.tipo, r.id]), [
        ['espn-atp', 'tournament_uid', p.torneo.id], ['espn-atp', 'tournament_calendar_uid', p.torneo.id],
      ]);
    }
    assert.ok(!JSON.stringify(f).includes('competitors'));
  }
});

test('retirada 6–1, 2–1: conserva parciales y condición; completed no la convierte en victoria normal', () => {
  const p = lista('wta', '2026-10-31').partidos.find(p => p.id.endsWith('/187324'));
  assert.equal(p.estado, 'final');
  assert.equal(p.estado_original, 'STATUS_RETIRED');
  assert.equal(p.condicion, 'retirada');
  assert.deepEqual(p.lados.map(l => l.sets.map(s => s.juegos)), [[6, 2], [1, 1]]);
  assert.deepEqual(p.lados.map(l => l.ganador), [true, false]);
});

test('las consultas ATP y WTA ofrecen resultados sin red y candidatos de encuentro con las mismas identidades', async () => {
  for (const circuito of ['atp', 'wta']) {
    const b = banco({ respuestas: [muestra(circuito)] });
    const resultado = await b.buscar({ tipo: 'resultados', texto: circuito });
    assert.equal(resultado.d.candidatos[0].id, idLista(circuito));
    assert.equal(b.peticiones.length, 0);
    const candidatos = await b.buscar({ tipo: 'partido', texto: circuito });
    assert.equal(candidatos.d.estado, 'ok');
    assert.ok(candidatos.d.candidatos.length);
    assert.ok(candidatos.d.candidatos.every(c => leerIdTenis(c.id)?.circuito === circuito));
    const detalle = await b.pedir({ id: candidatos.d.candidatos[0].id });
    assert.equal(detalle.d.ficha.vista, 'encuentro_tenis');
    assert.equal(b.peticiones.length, 1);
  }
});

test('walkover sin sets, dobles, desempate y superdesempate sin inventar juegos', () => {
  const wo = lista('atp', '2026-11-05').partidos.filter(p => p.condicion === 'incomparecencia');
  assert.ok(wo.length);
  assert.ok(wo.every(p => p.estado_original === 'STATUS_WALKOVER' && p.lados.every(l => !l.sets.length)));
  const doble = lista('atp', '2026-11-02').partidos.find(p => p.id.endsWith('/187298'));
  assert.ok(doble.lados.every(l => l.participantes.length === 2));
  assert.deepEqual(doble.lados.map(l => l.sets[2]), [{ juegos: 1, desempate: 10 }, { juegos: 0, desempate: 7 }]);
  const simple = lista('atp', '2026-10-31').partidos[0];
  assert.deepEqual(simple.lados.map(l => l.sets[1]), [{ juegos: 7, desempate: 7 }, { juegos: 6, desempate: 3 }]);
});

test('timeValid:false conserva el día declarado sin fabricar hora; el estado del torneo no se hereda', () => {
  const f = lista('atp', '2026-11-07');
  assert.ok(f.partidos.length);
  assert.ok(f.partidos.every(p => p.inicio === null && p.estado === 'programado'));
  assert.ok(f.partidos.every(p => p.lados.every(l => l.ganador === null && !l.sets.length)));
  assert.equal(muestra('atp').events[0].status.type.name, 'STATUS_FINAL');
  const cancelado = lista('wta', '2026-11-08').partidos.find(p => p.estado === 'cancelado');
  assert.ok(cancelado);
  assert.equal(cancelado.condicion, null);
});

test('ausencias y estados desconocidos quedan nulos o desconocidos, sin inferir del marcador ni de completed', () => {
  const d = muestra('atp'), c = encuentros(d).find(c => c.id === '187334');
  delete c.status.type.name;
  delete d.events[0].season;
  for (const p of c.competitors) { delete p.winner; delete p.linescores[0].value; }
  const p = normalizarTenis(d, 'atp', '2026-10-31').partidos[0];
  assert.equal(p.estado, 'desconocido'); assert.equal(p.estado_original, null);
  assert.equal(p.temporada, null); assert.equal(p.condicion, null);
  assert.ok(p.lados.every(l => l.ganador === null && l.sets[0].juegos === null));
  assert.throws(() => normalizarTenis(d, 'wta', '2026-10-31'), /no válido/);
  c.uid += 'otra';
  assert.throws(() => normalizarTenis(d, 'atp', '2026-10-31'), /identidad/);
});

test('lista y fichas comparten un GET entre idiomas e instancias; caducan sin ampliar el TTL de origen', async () => {
  const b = banco({ respuestas: [muestra('atp'), muestra('atp')] });
  const l = await b.pedir({ id: idLista('atp'), fecha: '2026-11-05' });
  assert.equal(l.r.headers.get('cache-control'), 'public, max-age=3600');
  const ids = l.d.ficha.partidos.map(p => p.id);
  b.avanzar(10000);
  const fichas = await Promise.all(ids.map(id => b.pedir({ id, idioma: 'gl' }, b.crear())));
  assert.ok(fichas.every(f => f.d.estado === 'ok' && f.r.headers.get('cache-control') === 'public, max-age=3590'));
  assert.ok(fichas.every(f => f.d.enlace === f.d.ficha.fuente.url && f.d.licencia.enlace === f.d.ficha.fuente.licencia_url));
  assert.equal(b.peticiones.length, 1);
  assert.equal(b.peticiones[0].url, 'https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard?dates=20261105');
  b.avanzar(3600e3);
  await b.pedir({ id: ids[0] });
  assert.equal(b.peticiones.length, 2);
});

test('ficha en frío y lista simultánea comparten scoreboard; vacío, en juego y programado tienen caché acotada', async () => {
  const b = banco();
  const id = lista('atp', '2026-11-05').partidos[0].id;
  const [a, l] = await Promise.all([b.pedir({ id }), b.pedir({ id: idLista('atp') })]);
  assert.equal(a.d.ficha.id, id); assert.equal(l.d.ficha.fecha, '2026-11-05');
  assert.equal(b.peticiones.length, 1);
  for (const [circuito, fecha, ttl, estado] of [['wta', '2026-11-06', 60, 'ok'], ['atp', '2026-11-07', 900, 'ok'], ['atp', '2026-09-01', 900, 'vacio']]) {
    const prueba = banco({ respuestas: [muestra(circuito)] });
    const r = await prueba.pedir({ id: idLista(circuito), fecha });
    assert.equal(r.d.estado, estado);
    assert.equal(r.r.headers.get('cache-control'), `public, max-age=${ttl}`);
    assert.equal(r.d.ficha.fecha, fecha);
  }
});

test('ID estrictos y capacidades se validan antes de red; no acepta el espacio de nombres de equipos', async () => {
  const b = banco({ respuestas: [] });
  for (const id of ['espn:tenis/atp/20260230/13-2026/187334', 'espn:tenis/atp/00000101/13-2026/187334',
    'espn:tenis/atp/20261105/13-2026/187334/extra', 'espn:tenis/atp/20261105/13-2026/0',
    'espn:tenis/atp/20261105/../187334', 'espn:tenis/otra/20261105/13-2026/187334',
    'espn:tenis/atp/20261105/13-2026/187334\n',
    'espn:partido/atp/187334', 'espn:clasificacion/wta']) {
    assert.equal((await b.pedir({ id })).r.status, 400, id);
  }
  assert.equal(b.peticiones.length, 0);
  const p = banco();
  const id = lista('atp', '2026-10-31').partidos[0].id.replace('/187334', '/999999');
  assert.equal((await p.pedir({ id })).d.estado, 'no_disponible');
  assert.equal(p.peticiones.length, 1);
  assert.equal([...p.cache.keys()].filter(k => !k.includes('origen-tenis')).length, 0);
});

test('presupuesto de ESPN y errores de origen no se reintentan ni se cachean como resultados', async () => {
  const agotado = banco({ respuestas: [], maxDiario: 0 });
  assert.match((await agotado.pedir({ id: idLista('atp') })).d.motivo, /Presupuesto/);
  assert.equal(agotado.peticiones.length, 0);
  for (const status of [403, 429]) {
    const b = banco({ respuestas: [new Response('', { status })] });
    assert.equal((await b.pedir({ id: idLista('atp') })).d.estado, 'no_disponible');
    assert.equal(b.peticiones.length, 1); assert.equal(b.cache.size, 0);
  }
});

// Marcador con índice: los encuentros de la muestra repartidos por `dias` (sin días,
// ningún torneo con encuentros) y el calendario de la temporada de ESPN.
function marcadorTenis({ dias = [], calendario = [], temporada = 2026 } = {}) {
  const d = muestra('atp');
  Object.assign(d.leagues[0], { calendar: calendario.map(x => `${x}T08:00Z`), season: { year: temporada },
    calendarStartDate: `${temporada}-01-01T08:00Z`, calendarEndDate: `${temporada + 1}-01-01T07:59Z` });
  if (!dias.length) d.events = [];
  encuentros(d).forEach((c, i) => { c.date = `${dias[i % dias.length]}T12:00Z`; });
  return d;
}
const semana = (desde, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(desde) + i * 864e5).toISOString().slice(0, 10));
const fechas = b => b.peticiones.map(p => new URL(p.url).searchParams.get('dates'));

test('tenis sin fecha: hoy sin encuentros abre el último día confirmado y › se cierra en una temporada sin calendario', async () => {
  // Como la ATP el 30/11/2026: el calendario acaba con las Finals el 22/11 y 2027 aún no tiene días.
  const finals = semana('2026-11-15', 8);
  const b = banco({ respuestas: [marcadorTenis({ calendario: finals }), marcadorTenis({ dias: finals, calendario: finals }),
    marcadorTenis({ temporada: 2027 })] });
  b.avanzar(Date.parse('2026-11-30T12:00Z') - Date.parse('2026-11-05T12:00Z'));
  const { d } = await b.pedir({ id: idLista('atp') });
  assert.deepEqual(fechas(b), ['20261130', '20261122', '20270102']);
  assert.deepEqual([d.ficha.fecha, d.ficha.desplazada, d.ficha.anterior, d.ficha.siguiente], ['2026-11-22', true, '2026-11-21', null]);
  assert.ok(d.ficha.partidos.length && d.ficha.partidos.every(p => p.inicio.startsWith('2026-11-22')));
});

test('tenis: un candidato sin encuentros no basta; más de tres cargas dejan el lado sin comprobar', async () => {
  // El calendario marca días con torneo: del 5 al 9/11 no hay encuentros.
  const calendario = semana('2026-11-05', 6);
  const b = banco({ respuestas: [marcadorTenis({ dias: ['2026-11-10'], calendario }), ...Array(3).fill(marcadorTenis({ calendario })),
    marcadorTenis({ temporada: 2027 })] });
  const { d } = await b.pedir({ id: idLista('atp'), fecha: '2026-11-10' });
  assert.deepEqual(fechas(b), ['20261110', '20261109', '20261108', '20261107', '20270102']);
  assert.deepEqual([d.estado, 'anterior' in d.ficha, d.ficha.siguiente], ['ok', false, null]);
  // Sin fecha y hoy vacío, la búsqueda del día por defecto es la del anterior: no se repite.
  const sin = banco({ respuestas: [marcadorTenis({ calendario }), ...Array(3).fill(marcadorTenis({ calendario })), marcadorTenis({ temporada: 2027 })] });
  sin.avanzar(Date.parse('2026-11-10T12:00Z') - Date.parse('2026-11-05T12:00Z'));
  const v = (await sin.pedir({ id: idLista('atp') })).d.ficha;
  assert.deepEqual(fechas(sin), ['20261110', '20261109', '20261108', '20261107', '20270102']);
  assert.deepEqual([v.fecha, 'anterior' in v, v.siguiente], ['2026-11-10', false, null]);
});

test('tenis: las cargas de los vecinos no alargan la caducidad del marcador en juego', async () => {
  const calendario = ['2026-11-09', '2026-11-10', '2026-11-11'];
  const hoy = marcadorTenis({ dias: ['2026-11-10'], calendario });
  encuentros(hoy)[0].status.type.name = 'STATUS_IN_PROGRESS';
  const b = banco({ porPeticion: 7000, respuestas: [hoy, marcadorTenis({ dias: ['2026-11-09'], calendario }),
    marcadorTenis({ dias: ['2026-11-11'], calendario })] });
  const { d, r } = await b.pedir({ id: idLista('atp'), fecha: '2026-11-10' });
  assert.deepEqual([d.ficha.anterior, d.ficha.siguiente], ['2026-11-09', '2026-11-11']);
  // El origen caduca 60 s después de llegar (+7 s); los vecinos llegan a +21 s.
  assert.equal(r.headers.get('cache-control'), 'public, max-age=46');
});

// El panel se ejecuta con sus módulos reales y un DOM mínimo, sin navegador ni red.
function panelTenis(idioma = 'es') {
  const peticiones = [];
  const panel = { dataset: {}, html: '', hidden: true, addEventListener() {}, querySelector() { return null; },
    set innerHTML(v) { this.html = v; } };
  const ctx = { ...stubsDeportes(), ESPN, admiteConsultaESPN, BALONCESTO, admiteConsultaBaloncesto, leerIdBaloncesto, fechaValida, sumarDiasCalendario, ACCES: { lang: idioma },
    BACKENDS: { deno: { buscar: 'https://voceiro.test' } },
    t: (k, v) => traducir(idioma, k, v), ico: () => '',
    escapeHtml: v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    Date, Intl, URLSearchParams, AbortSignal, setTimeout: () => 0, clearTimeout() {},
    document: { getElementById: id => (id === 'competicion-cab' ? null : panel), querySelector: () => null },
    fetch: async url => {
      const u = new URL(url), id = u.searchParams.get('id'); peticiones.push(u);
      const fecha = u.searchParams.get('fecha') || '2026-11-05';
      const f = id.startsWith('espn:tenis/') ? lista('atp', leerIdTenis(id).fecha).partidos.find(p => p.id === id) : lista('atp', fecha);
      return { ok: true, status: 200, json: async () => ({ tipo: id.startsWith('espn:tenis/') ? 'partido' : 'resultados',
        estado: 'ok', ficha: f, candidatos: [], fuente: 'Atribución incorrecta', enlace: 'https://incorrecta.test',
        caduca: new Date(Date.now() + 3600e3).toISOString() }) };
    } };
  runInNewContext(leer('../../front/app/14-consultas.js') + '\n' + leer('../../front/app/14-motor.js') + '\n' + leer('../../front/app/14-tenis.js') + '\n' + codigoDeportes
    + '\nthis.api = { PUNTUAL, abrirFichaConsulta, pulsarConsulta, consultarFechaResultados, idPartidoConsultaValido, ficha: VISTAS_CONSULTA.encuentro_tenis.ficha };', ctx);
  ctx.api.PUNTUAL.activa = { tipo: 'resultados', texto: 'atp' };
  const pulsar = dataset => ctx.api.pulsarConsulta({ target: { closest: () => ({ dataset }) } });
  return { ...ctx.api, panel, peticiones, pulsar };
}
const esperar = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };

test('panel: fecha, dobles, apertura y vuelta sin GET adicional ni campos de equipos', async () => {
  const p = panelTenis();
  await p.abrirFichaConsulta(idLista('atp'));
  assert.match(p.panel.html, /data-fecha-resultados value="2026-11-05"/);
  assert.match(p.panel.html, /UTC/); assert.match(p.panel.html, /Hora sin confirmar/);
  assert.match(p.panel.html, /Incomparecencia/); assert.match(p.panel.html, /Christian Harrison \/ Neal Skupski/);
  assert.doesNotMatch(p.panel.html, /Atribución incorrecta|incorrecta.test|Por determinar|1970/);
  const id = lista('atp', '2026-11-05').partidos.find(p => p.lados[0].participantes.length === 2).id;
  p.pulsar({ accion: 'partido', id }); await esperar();
  assert.match(p.panel.html, /Volver a resultados/); assert.match(p.panel.html, /Hora sin confirmar/);
  assert.doesNotMatch(p.panel.html, /data-fecha-resultados|<table|0–0|6–0/);
  p.pulsar({ accion: 'volver' });
  assert.match(p.panel.html, /data-fecha-resultados value="2026-11-05"/);
  assert.equal(p.peticiones.length, 2);
  p.consultarFechaResultados('2026-11-02', ''); await esperar();
  assert.equal(p.peticiones[2].searchParams.get('fecha'), '2026-11-02');
});

test('panel: retirada, desempates, traducciones y validación estricta en los cinco idiomas', () => {
  for (const idioma of ['es', 'gl', 'ca', 'eu', 'en']) {
    const p = panelTenis(idioma), f = lista('wta', '2026-10-31').partidos.find(p => p.id.endsWith('/187324'));
    const vista = p.ficha(f);
    assert.ok(vista.linea.includes(traducir(idioma, 'conRetiradaTenis')));
    assert.match(vista.cuerpo, /<td>6<\/td><td>2<\/td>/);
    assert.match(vista.cuerpo, /STATUS_RETIRED/);
    const doble = p.ficha(lista('atp', '2026-11-02').partidos.find(p => p.id.endsWith('/187298')));
    assert.match(doble.cuerpo, /<sup [^>]+>10<\/sup>/);
    assert.ok(doble.cuerpo.includes(traducir(idioma, 'conDesempateTenis', { n: 10 })));
    assert.doesNotMatch(doble.cuerpo, /undefined|null|con[A-Z]/);
    assert.ok(p.idPartidoConsultaValido(f.id));
    for (const id of [f.id + '/extra', f.id + '\n', f.id.replace('20261031', '20260230'), 'espn:partido/atp/187334']) assert.equal(p.idPartidoConsultaValido(id), false);
    const malicioso = structuredClone(f); malicioso.lados[0].participantes = ['<script>'];
    assert.doesNotMatch(p.ficha(malicioso).cuerpo, /<script>/);
  }
});
