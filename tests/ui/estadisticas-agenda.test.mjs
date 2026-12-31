import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, tokenizeQuery } from '../../shared/parser.js';
import { leerConsultaCalendario } from '../../shared/calendario/consulta.js';
import { COMPETICIONES } from '../../shared/consultas/competiciones.js';
import { traducir } from '../../front/idiomas/index.js';

const codigo = ['agenda', 'medios', 'comparar', 'temas'].map(x => `14-estadisticas-${x}.js`).concat('14-estadisticas.js')
  .map(f => readFileSync(new URL('../../front/app/' + f, import.meta.url), 'utf8')).join('');
const FICHERO = 'estadisticas-agenda.json';
// Catorce lunes desde el 14 de diciembre de 2026; hoy, jueves 31: la semana del 28 es la tercera.
const LUNES = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 11, 14 + i * 7)).toISOString().slice(0, 10));
const semanas = (...v) => LUNES.map((_, i) => v[i] ?? null);
const llena = n => [0, 0, 0, 0, 0, 0, n];
const serie = (v, dias = {}) => ({ semanas: semanas(...v), dias: LUNES.map((_, i) => dias[i] || (v[i] == null ? null : llena(v[i]))) });
const comp = (nombre, deporte, v, mas = {}, dias) => ({ nombre, deporte, alta: '2026-12-31', fuentes: { x: '2026-12-31' }, desde: '2026-12-14', hasta: '2027-01-11', por_venir: 5, ...serie(v, dias), ...mas });
const datos = () => ({ version: 1, generado: '2026-12-31T03:01:29+00:00', hoy: '2026-12-31', zona: 'Europe/Madrid', historia_desde: '2026-12-31', semanas: LUNES,
  deportes: {
    motor: { unidad: 'carreras', competiciones: ['f2', 'dakar'], desde: '2026-12-14', hasta: '2027-01-23', por_venir: 13, ...serie([1, 0, 0, 2]) },
    futbol: { unidad: 'partidos', competiciones: ['primera', 'liga-f', 'supercopa'], desde: '2026-12-14', hasta: '2028-05-23', por_venir: 1486, ...serie([10, 2, 37, 1], { 3: [1, null, null, null, null, null, null] }) },
    atletismo: { unidad: 'pruebas', competiciones: ['atletismo-rfea', 'atletismo-fga'], desde: '2026-12-14', hasta: '2027-02-28', por_venir: 252, ...serie([4, 4, 3, 4], { 2: [1, 0, 0, 3, 0, 0, 1] }) } },
  competiciones: {
    primera: comp('LaLiga', 'futbol', [10, 1, 28, 1]), 'liga-f': comp('Liga <F>', 'futbol', [0, 1, 0]), supercopa: comp('Supercopa', 'futbol', [], { hasta: '2027-02-03', por_venir: 2 }),
    f2: comp('F2', 'motor', [1], { hasta: '2026-12-20', por_venir: 0 }), dakar: comp('Dakar', 'motor', [null, null, null, 2], { hasta: '2027-01-23', por_venir: 13 }),
    'atletismo-rfea': comp('RFEA', 'atletismo', [2, 2, 2, 2]), 'atletismo-fga': comp('Galicia · FGA', 'atletismo', [2, 2, 2, 2]) } });
const copia = v => JSON.parse(JSON.stringify(v));
// La hora del aparato, parada: la semana de hoy sale de ella y no del fichero.
const reloj = iso => class extends Date { constructor(...a){ super(...(a.length ? a : [iso])); } static now(){ return Date.parse(iso); } };
function pantalla(p = datos(), ahora = '2026-12-31T12:00:00+01:00'){
  const c = { normalize, tokenizeQuery, COMPETICIONES, ACCES: { lang: 'es' }, Intl, Date: reloj(ahora), AbortController, AbortSignal, URL,
    DATA_BASE: 'https://datos.example', BACKENDS: {}, PRESETS: { lista: [], activo: '' }, PRESET_ACTIVO: false, CALENDARIO: { diaPedido: '' },
    CAL_NOMBRES_DEPORTE: { futbol: 'calFutbol', motor: 'calMotor', atletismo: 'calAtletismo' },
    escapeHtml: s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'), t: (k, v) => traducir('es', k, v), ico: () => '', movil: false };
  c.matchMedia = () => ({ matches: c.movil });
  runInNewContext(codigo + '\nthis.api = { s: ESTADISTICAS, ficheros: EST_FICHEROS, estCitas, estDetalleCita, estBarra, estPasos, estLunes, estVentanaSemanas, estElegirCita, estVerEnAgenda, estVolverTotal, estFicherosQueTocan, estPedirFicheros, estRenovar, estConDatos, estPantallaAgenda, cargarEstadisticas, wireEstadisticas, estDetalleArriba }; pintarEstadisticas = () => {}; estDetalleArriba = () => {};', c);
  Object.assign(c.api.s, { vista: 'agenda', abierto: true });
  if (p !== undefined) c.api.ficheros.set(FICHERO, { datos: p });
  return c;
}
const filas = h => [...h.matchAll(/<button type="button" class="est-fila.*?<\/button>/gs)].map(m => m[0]);
const fila = (c, clave) => filas(c.api.estCitas()).find(f => f.includes(`data-est="cita" data-valor="${clave}"`));
const casillas = f => f.match(/<i class="est-c.*?<\/i>/g);
const texto = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const espera = () => new Promise(r => setImmediate(r));
// Conecta el panel y devuelve cómo pulsar en él: `dentro`, de lo pulsado hacia fuera, los [accion, valor] que lo contienen.
function pulsador(c){
  const oyentes = {}, nodo = { addEventListener: (tipo, f) => { oyentes[tipo] ||= f; } }, otro = { addEventListener(){} };
  c.document = { getElementById: id => id === 'estadisticas-panel' ? nodo : otro, querySelectorAll: () => [] };
  c.matchMedia = () => ({ matches: c.movil, addEventListener(){} }); c.ResizeObserver = class { observe(){} };
  c.api.wireEstadisticas();
  return (...dentro) => {
    const b = dentro.reduceRight((fuera, [est, valor]) => ({ dataset: { est, valor }, fuera }), null);
    const closest = desde => q => { for (let x = desde; x; x = x.fuera) if (q === '[data-est]' || q === `[data-est="${x.dataset.est}"]`) return Object.assign(x, { closest: closest(x) }); return null; };
    oyentes.click({ target: { matches: () => false, closest: closest(b) } });
  };
}

test('una fila por deporte, con más citas por venir antes, y ninguna que los sume; se abre en la primera y en la semana de hoy', () => {
  const c = pantalla(), h = c.api.estCitas();
  assert.deepEqual(filas(h).map(f => f.match(/data-valor="([^"]+)"/)[1]), ['d:futbol', 'd:atletismo', 'd:motor']);
  assert.match(filas(h)[0], /aria-expanded="false" aria-current="true"/); assert.equal(h.match(/aria-current/g).length, 1);
  assert.match(texto(filas(h)[0]), /^Fútbol partidos .*28 dic – 3 ene: 37 partidos 37 por venir: 1\.486$/);
  assert.match(c.api.estBarra(), /data-valor="agenda" aria-current="page"/);
  assert.match(texto(c.api.estPasos('x')), /^28 dic – 3 ene$/);
  assert.match(texto(c.api.estDetalleCita()), /^Fútbol 37 ?Partidos, 28 dic – 3 ene 1\.486 De hoy en adelante|^Fútbol Partidos, 28 dic – 3 ene 37/);
});

test('sin fechas publicadas es un hueco con su texto; un cero, una casilla con su 0', () => {
  const c = pantalla(); c.api.s.abiertos.add('d:futbol');
  const liga = casillas(fila(c, 'c:liga-f')), super_ = casillas(fila(c, 'c:supercopa'));
  assert.match(liga[0], /class="est-c".*>0</); assert.match(liga[3], /class="est-c hueco".*><\/i>/); assert.doesNotMatch(liga[1], />0</);
  assert.match(super_[2], /class="est-c hueco est-hoy"/);
  assert.match(texto(fila(c, 'c:supercopa')), /28 dic – 3 ene: sin fechas publicadas — por venir: 2$/);
  assert.match(texto(fila(c, 'c:liga-f')), /28 dic – 3 ene: 0 partidos 0 /);
  c.api.s.cita = 'c:supercopa';
  const d = c.api.estDetalleCita();
  assert.match(texto(d), /28 dic – 3 ene: sin fechas publicadas/); assert.doesNotMatch(d, /est-diasem/);
  assert.match(d, /class="est-vacia"[^>]*aria-label="28 dic – 3 ene: sin fechas publicadas"/);
});

test('una semana con días sin fechas da la cifra de los conocidos, y se dice en la fila, en las barras y en el detalle', () => {
  const c = pantalla(); c.api.s.semana = LUNES[3];
  assert.match(fila(c, 'd:futbol'), /4–10 ene: 1 partido · 1 de 7 días con fechas<\/span><span aria-hidden="true">1<sup>\*/);
  const d = c.api.estDetalleCita();
  assert.match(d, /<p class="est-nota">1 de 7 días con fechas</); assert.match(d, /aria-label="4–10 ene: 1 partido · 1 de 7 días con fechas"/);
  assert.match(d, /mar, 5 ene: sin fechas publicadas/); assert.equal(d.match(/<span class="est-vacia"/g).length, 6);
});

test('el color va de cero al máximo de su propia fila', () => {
  const c = pantalla();
  assert.match(casillas(fila(c, 'd:futbol'))[2], /--est-p:100%/); assert.match(casillas(fila(c, 'd:motor'))[3], /--est-p:100%/);
  assert.match(casillas(fila(c, 'd:motor'))[1], /--est-p:0%/); assert.match(c.api.estCitas(), /de cero al máximo de su fila/);
});

test('al desplegar un deporte salen todas sus competiciones, también las acabadas, con su fecha', () => {
  const c = pantalla();
  c.api.estElegirCita('d:motor');
  assert.equal(c.api.s.cita, 'd:motor'); assert.match(fila(c, 'd:motor'), /aria-expanded="true" aria-current="true"/);
  assert.match(texto(fila(c, 'c:f2')), /^F2 hasta 20 dic /); assert.match(texto(fila(c, 'c:dakar')), /^Dakar hasta 23 ene /);
  // Otro toque lo pliega; desde el detalle de otro, primero lo enseña.
  c.api.estElegirCita('d:motor'); assert.equal(fila(c, 'c:f2'), undefined);
  c.api.estElegirCita('d:futbol'); c.api.estElegirCita('c:primera'); c.api.estElegirCita('d:futbol');
  assert.ok(fila(c, 'c:primera')); assert.equal(c.api.s.cita, 'd:futbol');
});

test('las tres cifras son las del fichero: ni días sumados en la semana ni competiciones en el deporte; si no cuadran, se dice por qué', () => {
  const c = pantalla(); c.api.s.cita = 'd:atletismo';
  const d = c.api.estDetalleCita();
  assert.match(d, /<dd>3<\/dd>/); assert.match(d, /Lo que dura varios días cuenta en cada uno/); assert.match(d, /Lo que está en varias cuenta una vez en el total/);
  c.api.s.cita = 'd:futbol';
  assert.doesNotMatch(c.api.estDetalleCita(), /varios días|en varias/);
});

test('el detalle de un deporte: sus competiciones de esa semana, de más a menos y las que no tienen fechas al final, con su «hasta»', () => {
  const c = pantalla(), tabla = c.api.estDetalleCita().match(/<table.*<\/table>/s)[0];
  assert.deepEqual([...tabla.matchAll(/<tr><th scope="row">.*?<\/tr>/gs)].map(m => texto(m[0])),
    ['LaLiga 28 11 ene', 'Liga &lt;F> 0 11 ene', 'Supercopa sin fechas publicadas — 3 feb']);
  c.api.s.cita = 'c:primera';
  assert.match(texto(c.api.estDetalleCita()), /^LaLiga Fútbol .*Calendario publicado hasta 11 ene/);
});

test('de una semana por venir se dice a qué competiciones les falta calendario; de una pasada o de una acabada, no', () => {
  const c = pantalla(), nota = () => c.api.estDetalleCita().match(/Sin calendario para toda la semana: ([^<]*)/)?.[1];
  assert.equal(nota(), undefined);
  c.api.s.semana = LUNES[4]; assert.equal(nota(), 'LaLiga, Liga &lt;F>');
  c.api.s.semana = LUNES[0]; assert.equal(nota(), undefined);
  c.api.s.semana = LUNES[4]; c.api.s.cita = 'd:motor'; assert.equal(nota(), undefined);
});

test('una fecha posterior a las semanas de la pantalla lleva el año', () => {
  const p = datos(); p.competiciones.primera.hasta = '2028-05-23';
  assert.match(texto(pantalla(p).api.estDetalleCita()), /LaLiga 28 23 may 2028/);
});

test('una fuente posterior al comienzo de la historia sale con su fecha; las del primer día, no', () => {
  const p = datos();
  assert.doesNotMatch(pantalla(p).api.estDetalleCita(), /Fuente nueva/);
  p.competiciones.primera.fuentes.y = '2027-02-05'; p.competiciones['liga-f'].alta = '2027-02-05'; p.competiciones['liga-f'].fuentes = { z: '2027-02-05' };
  const c = pantalla(p);
  assert.match(c.api.estDetalleCita(), /Fuente nueva: 5 feb: LaLiga, Liga &lt;F>/);
  c.api.s.cita = 'c:primera'; assert.match(c.api.estDetalleCita(), /Fuente nueva: 5 feb</);
});

test('‹ › va de semana en semana y se para en los extremos; una semana que ya no está vuelve a la de hoy', () => {
  const c = pantalla(), botones = () => c.api.estPasos('x').match(/<button.*?>/g);
  assert.match(botones()[0], /data-est="semana" data-valor="2026-12-21".*Semana anterior/); assert.match(botones()[1], /data-valor="2027-01-04".*Semana siguiente/);
  c.api.s.semana = LUNES[0]; assert.match(botones()[0], /disabled/);
  c.api.s.semana = LUNES.at(-1); assert.match(botones()[1], /disabled/);
  c.api.s.semana = '2026-06-01'; assert.equal(c.api.estLunes(), '2026-12-28');
});

test('en móvil, 12 semanas desde la anterior a hoy, siempre con la elegida dentro; el detalle solo al elegir, y el segundo toque pliega', () => {
  const c = pantalla(), ventana = () => copia(c.api.estVentanaSemanas());
  assert.equal(ventana().length, 14);
  c.movil = true;
  assert.deepEqual([ventana().length, ventana()[0]], [12, 1]);
  c.api.s.semana = LUNES[0]; assert.equal(ventana()[0], 0);
  c.api.s.semana = LUNES[13]; assert.equal(ventana().at(-1), 13);
  assert.equal(c.api.estDetalleCita(), '');
  c.api.estElegirCita('d:motor'); assert.match(c.api.estDetalleCita(true), /id="est-hoja-anterior".*id="est-hoja-titulo".*data-est="total"/s);
  c.api.s.cita = ''; c.api.estElegirCita('d:motor');
  assert.equal(c.api.s.cita, ''); assert.equal(c.api.s.abiertos.has('d:motor'), false);
});

test('cerrar la hoja del móvil devuelve el foco a su fila', () => {
  const c = pantalla(); let foco = '';
  c.document = { querySelectorAll: q => q === '.est-lista [data-est="cita"]' ? ['d:futbol', 'd:motor'].map(valor => ({ dataset: { valor }, focus: () => { foco = valor; } })) : [], getElementById: () => null };
  c.api.s.cita = 'd:motor'; c.api.estVolverTotal();
  assert.equal(foco, 'd:motor'); assert.equal(c.api.s.cita, '');
});

test('la semana entera del detalle es un solo alto en el tabulador', () => {
  const barras = pantalla().api.estDetalleCita().match(/<button[^>]*data-zona="barras"[^>]*>/g);
  assert.equal(barras.length, 14); assert.equal(barras.filter(b => b.includes('tabindex="0"')).length, 1); assert.match(barras[2], /tabindex="0" aria-current="date"/);
});

test('sin publicar (404) no es un fallo ni una carga, y la pantalla no pide el índice para pintarse', async () => {
  const c = pantalla(null);
  assert.match(c.api.estCitas(), /Aún no hay datos de la Agenda/); assert.equal(c.api.estDetalleCita(), '');
  assert.match(c.api.estBarra(), /data-valor="temas".*data-valor="medios"/s); assert.match(texto(c.api.estPasos('x')), /^—$/);
  c.api.ficheros.set(FICHERO, { error: true }); assert.match(c.api.estCitas(), /Error al cargar las citas.*data-est="reintentar-fichero" data-valor="estadisticas-agenda.json"/s);
  c.api.ficheros.delete(FICHERO); assert.match(c.api.estCitas(), /Cargando…/);
  assert.equal(c.api.s.indice, null); assert.deepEqual(copia(c.api.estFicherosQueTocan()), [FICHERO]);
});

test('se pide una vez por su nombre; un formato que no es el del contrato es un fallo, no «no hay datos»', async () => {
  for (const [r, esperado] of [[{ ok: true, json: async () => datos() }, 'datos'], [{ ok: false, status: 404 }, 'nada'], [{ ok: true, json: async () => ({ ...datos(), version: 2 }) }, 'error']]){
    const c = pantalla(null), pedidos = []; c.api.ficheros.clear();
    c.fetch = async url => { pedidos.push(url); return r; };
    c.api.estPedirFicheros(c.api.estFicherosQueTocan()); c.api.estPedirFicheros(c.api.estFicherosQueTocan()); await espera();
    const f = c.api.ficheros.get(FICHERO);
    assert.deepEqual(pedidos, ['https://datos.example/' + FICHERO]);
    assert.equal(f.error ? 'error' : f.datos ? 'datos' : 'nada', esperado);
  }
});

test('«Agenda» no pide el fichero del día de «Medios»', async () => {
  const c = pantalla(), pedidos = [];
  c.fetch = async url => { pedidos.push(url.split('/').at(-1)); return { ok: true, json: async () => ({ generado: '2026-12-30T04:00:00+01:00', medios: {}, dias: [{ fecha: '2026-12-29' }], serie_dias: ['2026-12-29'], serie: {} }) }; };
  await c.api.cargarEstadisticas();
  assert.deepEqual(pedidos, ['estadisticas.json']);
});

test('«Ver en la Agenda» escribe la orden de las competiciones y pide el lunes elegido, también si ya estaba escrita', () => {
  const c = pantalla(), escrito = []; let cerrado = false;
  c.api.s.semana = LUNES[3]; c.api.s.origen = null;
  c.window = { scrollTo(){} }; c.requestAnimationFrame = () => {}; c.document = { getElementById: () => null };
  c.conPaso = f => { cerrado = !c.api.s.abierto; f(); };
  c.escribirBusqueda = q => escrito.push([q, c.CALENDARIO.diaPedido]);
  c.api.estVerEnAgenda();
  assert.deepEqual(escrito, [['', '2027-01-04'], ['calendario:primera,liga-f,supercopa', '2027-01-04']]);
  assert.equal(cerrado, true); assert.equal(c.CALENDARIO.diaPedido, '');
  assert.deepEqual(leerConsultaCalendario(escrito[1][0]), { ambitos: ['primera', 'liga-f', 'supercopa'], circuitos: [], tipos: ['calendario'], desconocidos: [], resto: '' });
});

test('una competición que esta versión no conoce se cuenta, pero no va en la orden; si no queda ninguna, no hay botón', () => {
  const p = datos(); p.competiciones.nueva = comp('Nueva', 'petanca', [1, 1, 1]);
  p.deportes = { petanca: { unidad: 'partidas', competiciones: ['nueva'], hasta: null, por_venir: 3, ...serie([1, 1, 1]) } };
  const d = pantalla(p).api.estDetalleCita();
  assert.match(texto(d), /^Petanca .*Partidas/); assert.doesNotMatch(d, /ver-agenda/);
});

test('pulsar una casilla elige la semana y su fila, sin plegar ni desplegar; el eje y las barras cambian solo la semana', () => {
  const c = pantalla(), pulsar = pulsador(c), { s } = c.api, esta = () => [s.semana, s.cita, s.abiertos.has('d:motor')];
  pulsar(['semana', LUNES[3]], ['cita', 'd:motor']); assert.deepEqual(esta(), [LUNES[3], 'd:motor', false]);
  pulsar(['cita', 'd:motor']); assert.deepEqual(esta(), [LUNES[3], 'd:motor', true]);
  pulsar(['semana', LUNES[1]], ['cita', 'd:motor']); assert.deepEqual(esta(), [LUNES[1], 'd:motor', true]);
  pulsar(['semana', LUNES[2]], ['cita', 'c:primera']); assert.deepEqual(esta(), [LUNES[2], 'c:primera', true]);
  pulsar(['semana', LUNES[0]]); assert.deepEqual(esta(), [LUNES[0], 'c:primera', true]);
});

test('lo que se ve no caduca solo; al cambiar de semana o de fila se renueva lo de hace más de una hora y, si falla, queda lo que había', async () => {
  for (const cambio of [['semana', LUNES[3]], ['cita', 'd:motor']]){
    const c = pantalla(), pulsar = pulsador(c), viejo = datos(); let pedidos = 0;
    const guardar = minutos => c.api.ficheros.set(FICHERO, { datos: viejo, en: c.Date.now() - minutos * 6e4 });
    c.fetch = async () => { pedidos++; return { ok: false, status: 503 }; };
    guardar(61); c.api.estPedirFicheros(c.api.estFicherosQueTocan()); assert.equal(pedidos, 0);
    guardar(59); pulsar(cambio); assert.equal(pedidos, 0);
    guardar(61); pulsar(cambio); assert.equal(pedidos, 1); await espera(); await espera();
    assert.equal(c.api.ficheros.get(FICHERO).datos, viejo); assert.match(c.api.estCitas(), /Fútbol/);
  }
});

test('un fichero estropeado por dentro ofrece reintentar', () => {
  const p = datos(); p.deportes.futbol.competiciones = ['no-esta'];
  for (const movil of [false, true]){
    const c = pantalla(p); c.console = { warn(){} }; c.movil = movil; c.api.s.cita = 'd:futbol';
    c.api.ficheros.set(FICHERO, { datos: p });
    assert.match(c.api.estConDatos(c.api.estPantallaAgenda).lista, /reintentar-fichero/);
  }
});

test('con un fichero de otro día se abre en la semana de hoy en Madrid, y «por venir» dice desde qué día cuenta', () => {
  // En Madrid ya es lunes 4; en UTC, aún domingo.
  const c = pantalla(datos(), '2027-01-04T00:30:00+01:00'), h = c.api.estCitas();
  assert.equal(c.api.estLunes(), LUNES[3]);
  assert.match(texto(h.match(/<div class="est-fila est-cab.*?<\/div>/s)[0]), /por venir desde el 31 dic$/);
  assert.match(texto(filas(h)[0]), /por venir desde el 31 dic: 1\.486$/);
  assert.match(texto(c.api.estDetalleCita()), /Desde el 31 dic 1\.486/); assert.doesNotMatch(c.api.estDetalleCita(), /De hoy en adelante/);
  const hoy = pantalla(); assert.doesNotMatch(hoy.api.estCitas() + hoy.api.estDetalleCita(), /desde el/i);
  // Tan atrasado que hoy ya no está: la semana de su último día.
  assert.equal(pantalla(datos(), '2028-05-01T12:00:00+02:00').api.estLunes(), LUNES[2]);
});

test('el detalle de un deporte dice cuántas competiciones no tienen fechas esa semana, aunque la tabla se recorte', () => {
  const p = datos(), nota = c => c.api.estDetalleCita().match(/Competiciones sin fechas: ([^<]*)/)?.[1];
  const c = pantalla(p);
  assert.equal(nota(c), '1 de 3');
  c.api.s.semana = LUNES[1]; c.api.s.cita = 'd:atletismo'; assert.equal(nota(c), undefined);
  c.api.s.cita = 'c:primera'; assert.equal(nota(c), undefined);
  // Con todas sin fechas, la semana entera ya dice que no las hay.
  c.api.s.cita = 'd:futbol'; c.api.s.semana = LUNES[5]; assert.equal(nota(c), undefined); assert.match(c.api.estDetalleCita(), /ene: sin fechas publicadas/);
  for (let i = 0; i < 12; i++){ p.competiciones['x' + i] = comp('X' + i, 'futbol', i < 6 ? [1, 1, 1] : [], { hasta: '2027-06-01' }); p.deportes.futbol.competiciones.push('x' + i); }
  const larga = pantalla(p), d = larga.api.estDetalleCita();
  assert.equal(d.match(/<th scope="row">/g).length, 8); assert.doesNotMatch(d.match(/<tbody>.*<\/tbody>/s)[0], /sin fechas/); assert.equal(nota(larga), '7 de 15');
});

test('una serie sin ninguna fecha no tiene máximo; una de ceros, sí', () => {
  const c = pantalla(); c.api.s.cita = 'c:supercopa';
  assert.doesNotMatch(c.api.estDetalleCita(), /máx\./);
  c.api.s.cita = 'c:dakar'; assert.match(c.api.estDetalleCita(), /máx\. 2</);
  const p = datos(); p.competiciones.supercopa.semanas[2] = 0; const cero = pantalla(p); cero.api.s.cita = 'c:supercopa';
  assert.match(cero.api.estDetalleCita(), /máx\. 0</);
});

test('con el dedo, ni la parrilla ni la serie de semanas se pulsan: son más estrechas que un dedo', () => {
  // De la serie, solo las barras: sin ella, el toque caería en la hoja y la cerraría.
  const css = readFileSync(new URL('../../front/estilos/09-estadisticas.css', import.meta.url), 'utf8');
  const [, regla] = css.match(/@media\(pointer:coarse\)\{([^{]*)\{pointer-events:none\}\}/);
  assert.deepEqual(regla.split(','), ['.est-ejes', '.est-citas .est-tira', '.est-serie>*']);
});

test('al volver a la pantalla en móvil no se abre la hoja sola; en escritorio sigue lo elegido', () => {
  for (const [movil, cita] of [[true, ''], [false, 'c:primera']]){
    const c = pantalla(), pulsar = pulsador(c); c.fetch = async () => ({ ok: false, status: 503 });
    c.document.querySelector = () => ({});
    pulsar(['cita', 'c:primera']); pulsar(['vista', 'temas']);
    c.movil = movil; pulsar(['vista', 'agenda']);
    assert.equal(c.api.s.cita, cita); assert.equal(!!c.api.estPantallaAgenda().ficha, false);
  }
});

test('una competición que ya no está en el fichero deja de estar elegida, y no vuelve sola con otro', () => {
  const c = pantalla(), sin = datos(); c.api.s.cita = 'c:f2';
  delete sin.competiciones.f2; sin.deportes.motor.competiciones = ['dakar'];
  c.api.ficheros.set(FICHERO, { datos: sin }); c.api.estPantallaAgenda(); assert.equal(c.api.s.cita, '');
  // Mientras llega el fichero no se sabe: lo elegido se conserva.
  c.api.s.cita = 'c:f2'; c.api.ficheros.set(FICHERO, {}); c.api.estPantallaAgenda(); assert.equal(c.api.s.cita, 'c:f2');
});
