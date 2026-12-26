import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crearConsultas, crearPresupuesto } from '../../workers/deno-buscar/src/consultas/index.js';
import worker from '../../workers/deno-buscar/src/index.js';
import { resultados as normalizarResultados } from '../../workers/deno-buscar/src/consultas/normalizar.js';
import { normalizarPartido } from '../../workers/deno-buscar/src/consultas/partido.js';

const muestra = nombre => JSON.parse(readFileSync(new URL(`./muestras/${nombre}.json`, import.meta.url)));
function banco({ respuestas = [], entorno = {}, maxDiario, presupuesto: propio } = {}) {
  let tiempo = Date.parse('2026-10-29T12:00:00Z');
  const peticiones = [], guardadas = new Map(), pausas = [];
  const ahora = () => tiempo;
  const presupuesto = propio || crearPresupuesto({ ahora, dormir: async ms => { pausas.push(ms); tiempo += ms; } });
  const consultar = crearConsultas({ ahora, presupuesto, entorno: n => ({
    TMDB_API_READ_ACCESS_TOKEN: 'secreto-de-prueba', ESPN_MAX_PETICIONES_DIA: maxDiario, ...entorno,
  })[n], abrirCache: async () => ({
    match: async req => guardadas.get(req.url)?.clone(),
    put: async (req, r) => { guardadas.set(req.url, r); },
  }), fetch: async (u, opciones) => {
    peticiones.push({ url: new URL(u), opciones, tiempo });
    assert.ok(opciones.headers['User-Agent'].includes('Voceiro'));
    assert.ok(opciones.signal);
    if (!respuestas.length) throw new Error('Petición imprevista');
    const respuesta = respuestas.shift();
    if (respuesta instanceof Error) throw respuesta;
    if (respuesta instanceof Response) return respuesta;
    return Response.json(typeof respuesta === 'string' ? muestra(respuesta) : respuesta);
  } });
  return { peticiones, guardadas, pausas, avanzar: ms => { tiempo += ms; },
    async pedir(params, ficha = false) {
      const r = await consultar(new URL(`https://voceiro.test/consulta${ficha ? '/ficha' : ''}?${new URLSearchParams(params)}`));
      return { r, d: await r.json() };
    } };
}
const ficha = (b, id, idioma = 'es') => b.pedir({ id, idioma }, true);
const buscar = (b, tipo, texto = 'Almudena Grandes', idioma = 'es') => b.pedir({ tipo, texto, idioma });

function envoltorio(d, tipo) {
  assert.equal(d.tipo, tipo);
  for (const k of ['estado','candidatos','ficha','fuente','enlace','licencia','atribucion','consultado','caduca','incompleto']) assert.ok(k in d, k);
  assert.ok(Date.parse(d.consultado));
}

test('libro: candidatos deduplicados, sin elección automática y ficha por identidad', async () => {
  const b = banco({ respuestas: ['ol-buscar-libro', 'ol-obra', 'ol-buscar-libro'] });
  const { d } = await buscar(b, 'libro', 'Los besos en el pan');
  envoltorio(d, 'libro'); assert.equal(d.estado, 'ok'); assert.equal(d.ficha, null);
  assert.equal(d.candidatos.length, 1); assert.equal(d.candidatos[0].id, 'openlibrary:OL17317015W');
  assert.deepEqual(Object.keys(d.candidatos[0]), ['id','titulo','detalle','anio','imagen','enlace']);
  const f = await ficha(b, d.candidatos[0].id);
  assert.deepEqual(f.d.ficha.autores, [{ id: 'openlibrary:OL340785A', nombre: 'Almudena Grandes' }]);
  assert.equal(f.d.ficha.primer_anio, 2016); assert.equal(f.d.ficha.ediciones, 1);
  assert.deepEqual(f.d.ficha.idiomas, ['spa']); assert.match(f.d.ficha.portada, /7395640/);
  assert.equal(f.r.headers.get('cache-control'), 'public, max-age=604800');
  assert.equal(b.peticiones[2].url.searchParams.get('q'), 'key:/works/OL17317015W');
  assert.ok(b.peticiones.slice(1).every((p, i) => p.tiempo - b.peticiones[i].tiempo >= 1000));
});

test('autor: candidato y ficha con fechas, foto ausente y hasta diez obras sin duplicados', async () => {
  const b = banco({ respuestas: ['ol-buscar-autor','ol-autor','ol-autor-obras'] });
  const { d } = await buscar(b, 'autor');
  assert.equal(d.candidatos[0].titulo, 'Almudena Grandes'); assert.equal(d.ficha, null);
  const { d: f } = await ficha(b, d.candidatos[0].id);
  assert.equal(f.ficha.nacimiento, '1960'); assert.equal(f.ficha.fallecimiento, '2021');
  assert.equal(f.ficha.foto, null); assert.ok(f.ficha.obras_principales.length <= 10);
  assert.equal(f.ficha.obras_principales.filter(o => o.titulo === 'Escalera interior').length, 1);
});

test('Open Library: un título compartido por autores distintos conserva ambos candidatos', async () => {
  const datos = muestra('ol-buscar-libro');
  datos.docs.push({ ...datos.docs[0], key:'/works/OL123W', author_key:['OL123A'], author_name:['Otro autor'] });
  const b = banco({respuestas:[datos]});
  const { d } = await buscar(b,'libro');
  assert.equal(d.candidatos.length,2); assert.equal(d.ficha,null);
  assert.equal(d.candidatos[1].detalle,'Otro autor');
});

for (const [tipo, ruta, id] of [['pelicula','movie','1215185'], ['serie','tv','201420']]) {
  test(`${tipo}: búsqueda, ficha, reparto y proveedores de España con Bearer`, async () => {
    const b = banco({ respuestas: [`tmdb-buscar-${tipo}`,`tmdb-${tipo}`] });
    const { d } = await buscar(b, tipo, 'La infiltrada');
    assert.ok(d.candidatos.length); assert.equal(d.ficha, null);
    const { d: f, r } = await ficha(b, `tmdb:${ruta}/${id}`);
    envoltorio(f, tipo); assert.equal(f.estado, 'ok'); assert.ok(f.ficha.titulo_original);
    assert.equal(f.ficha.anio, tipo === 'serie' ? 2023 : 2024);
    assert.ok(f.ficha.reparto.length > 0 && f.ficha.reparto.length <= 8);
    assert.ok(f.ficha[ tipo === 'serie' ? 'creacion' : 'direccion' ].length);
    assert.ok(f.ficha.donde_ver.some(p => p.modo === 'suscripcion'));
    assert.equal(f.ficha.atribucion, 'JustWatch'); assert.match(f.atribucion, /JustWatch/);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=86400');
    assert.ok(b.peticiones.every(p => p.opciones.headers.Authorization === 'Bearer secreto-de-prueba'));
    assert.match(b.peticiones[1].url.searchParams.get('append_to_response'), /watch\/providers/);
    assert.ok(!JSON.stringify(f).includes('secreto-de-prueba'));
  });
}

for (const [codigo, grupos] of [['primera',1], ['nba',2], ['f1',2]]) {
  test(`clasificación ${codigo}: estructura real, posiciones y puntos`, async () => {
    const b = banco({ respuestas: [{ events: [] },`espn-clasificacion-${codigo}`] });
    const candidatos = await buscar(b, 'clasificacion', codigo);
    assert.equal(b.peticiones.length, 0);
    const { d, r } = await ficha(b, candidatos.d.candidatos[0].id);
    assert.equal(d.estado, 'ok'); assert.equal(d.ficha.competicion, codigo);
    assert.equal(d.ficha.grupos.length, grupos); assert.ok(d.ficha.temporada);
    const filas = d.ficha.grupos[0].filas;
    assert.equal(filas[0].pos, 1); assert.equal(filas[0].pts === null, codigo === 'nba');
    assert.equal(r.headers.get('cache-control'), 'public, max-age=900');
    if (codigo === 'primera') assert.deepEqual(filas[0], { pos:1,equipo:'Barcelona',pj:10,g:9,e:0,p:1,pts:27 });
    if (codigo === 'f1') {
      assert.equal(filas[0].equipo, 'Kimi Antonelli'); assert.equal(filas[0].pts, 365);
      assert.equal(d.ficha.grupos[1].filas[0].equipo, 'Mercedes'); assert.equal(d.ficha.grupos[1].filas[0].pts, 607);
    }
  });
}

test('resultados: programados y finales; marcador sigue local/visitante, no el orden del proveedor', async () => {
  const b = banco({ respuestas: ['espn-resultados-primera','espn-resultados-nba'] });
  b.avanzar(864e5);   // el día que declara la muestra
  const a = await ficha(b, 'espn:resultados/primera');
  assert.equal(a.d.ficha.partidos[0].estado, 'programado'); assert.equal(a.d.ficha.partidos[0].marcador, null);
  const n = await ficha(b, 'espn:resultados/nba');
  assert.equal(n.d.ficha.partidos[0].estado, 'final');
  assert.deepEqual(n.d.ficha.partidos[0].marcador, { local:'117',visitante:'129' });
  assert.equal(n.r.headers.get('cache-control'), 'public, max-age=3600');
});

test('resultados por fecha: un GET del día, caché separada y fecha inicial declarada por ESPN', async () => {
  const id='espn:resultados/primera';
  const anterior=muestra('espn-resultados-primera');
  anterior.day={date:'2026-10-29'};
  const b=banco({respuestas:['espn-resultados-primera',anterior,'espn-resultados-primera']});
  b.avanzar(864e5);
  const actual=await ficha(b,id);
  assert.equal(actual.d.ficha.fecha,'2026-10-30');
  assert.equal(b.peticiones[0].url.search,'');
  // Los vecinos salen del índice del propio marcador, sin otra petición.
  assert.deepEqual([actual.d.ficha.anterior,actual.d.ficha.siguiente,actual.d.ficha.desplazada],['2026-10-26','2026-10-31',undefined]);
  const a=await b.pedir({id,fecha:'2026-10-29'},true);
  assert.equal(a.d.ficha.fecha,'2026-10-29');
  assert.equal(a.d.estado,'ok');
  assert.deepEqual([a.d.ficha.anterior,a.d.ficha.siguiente],['2026-10-26','2026-10-30']);
  assert.equal(b.peticiones[1].url.searchParams.get('dates'),'20261029');
  assert.equal((await b.pedir({id,fecha:'2026-10-29'},true)).r.headers.get('x-cache'),'HIT');
  assert.equal((await ficha(b,id)).r.headers.get('x-cache'),'HIT');
  await b.pedir({id,fecha:'2026-10-30'},true);
  assert.equal(b.peticiones.length,3);
  assert.equal(b.guardadas.size,3);
});

test('resultados: valida fechas civiles y su ámbito antes de consultar o cachear',async()=>{
  const b=banco();
  for(const fecha of ['', '2026-02-29', '2026-02-30', '2026-13-01', '2026-1-02', '20261030', '2026-10-30-2026-11-02']){
    assert.equal((await b.pedir({id:'espn:resultados/nba',fecha},true)).r.status,400,fecha);
  }
  for(const id of ['espn:clasificacion/nba','espn:partido/nba/401909903','openlibrary:OL17317015W']){
    assert.equal((await b.pedir({id,fecha:'2026-10-30'},true)).r.status,400,id);
  }
  assert.equal((await b.pedir({tipo:'resultados',texto:'nba',fecha:'2026-10-30'})).r.status,400);
  assert.equal(b.peticiones.length,0); assert.equal(b.guardadas.size,0);
  const valido=banco({respuestas:[{events:[]}]});
  const vacio=await valido.pedir({id:'espn:resultados/nba',fecha:'2024-02-29'},true);
  assert.equal(vacio.d.estado,'vacio'); assert.equal(vacio.d.ficha.fecha,'2024-02-29');
  assert.equal(valido.peticiones.length,1);
});

test('resultados: conserva el día deportivo NBA y rechaza otro día al pedir una fecha',async()=>{
  const nba=muestra('espn-resultados-nba');
  nba.day={date:'2026-10-30'};
  const b=banco({respuestas:[nba,nba,{events:[]}]});
  assert.equal((await ficha(b,'espn:resultados/nba')).d.ficha.fecha,'2026-10-30');
  const params={id:'espn:resultados/nba',fecha:'2026-10-29'};
  assert.equal((await b.pedir(params,true)).d.estado,'no_disponible');
  assert.equal(b.guardadas.size,1);
  assert.equal((await b.pedir(params,true)).d.estado,'vacio');
  assert.equal(b.peticiones.length,3);
});

test('ESPN en juego: caché de 60 segundos para resultados y clasificación', async () => {
  const jugando = muestra('espn-resultados-primera');
  jugando.events[0].status.type.state = 'in'; jugando.events[0].competitions[0].status.type.state = 'in';
  const b = banco({ respuestas: [jugando,jugando,'espn-clasificacion-primera'] });
  b.avanzar(864e5);
  for (const tipo of ['resultados','clasificacion']) {
    const { d, r } = await ficha(b, `espn:${tipo}/primera`);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=60');
    assert.equal(Date.parse(d.caduca) - Date.parse(d.consultado), 60000);
    if (tipo === 'resultados') assert.equal(d.ficha.partidos[0].estado, 'en_juego');
  }
});

// Marcador mínimo con índice diario (calendarType=day), como el de LaLiga o la NBA.
const marcadorDia = ({ dias, temporada = 2026, inicio = '2026-06-01T04:00Z', fin = '2027-06-01T03:59Z', dia, eventos = [] }) => ({
  leagues: [{ calendarType: 'day', calendar: dias.map(d => `${d}T07:00Z`), calendarStartDate: inicio, calendarEndDate: fin, season: { year: temporada } }],
  ...(dia ? { day: { date: dia } } : {}), events: eventos,
});
const eventoESPN = (id, fecha, estado = 'STATUS_FINAL') => ({ id, date: fecha, competitions: [{ date: fecha,
  status: { type: { name: estado, state: estado === 'STATUS_SCHEDULED' ? 'pre' : 'post', completed: estado !== 'STATUS_SCHEDULED' } },
  competitors: [{ homeAway: 'home', team: { displayName: 'Local' }, score: '1' }, { homeAway: 'away', team: { displayName: 'Visitante' }, score: '0' }] }] });

test('ESPN sin fecha: el día propio futuro se descarta, abre el último con partidos y caduca a medianoche', async () => {
  // La muestra declara el 30/10 y el reloj está en el 29/10, sin partidos. Con
  // `dates`, ESPN no repite el día.
  const sinDia = () => { const m = muestra('espn-resultados-primera'); delete m.day; return m; };
  const b = banco({ respuestas: ['espn-resultados-primera', sinDia(), 'espn-resultados-primera', sinDia(), sinDia()] });
  const { d, r } = await ficha(b, 'espn:resultados/primera');
  assert.deepEqual(b.peticiones.map(p => p.url.searchParams.get('dates')), [null, '20261026']);
  assert.deepEqual([d.ficha.fecha, d.ficha.desplazada, d.ficha.anterior, d.ficha.siguiente], ['2026-10-26', true, '2026-10-25', '2026-10-30']);
  assert.equal(r.headers.get('cache-control'), 'public, max-age=3600');
  // A las 23:30 UTC la entrada sin fecha no pasa de medianoche; con fecha, sí.
  b.avanzar(11.5 * 3600e3);
  assert.equal((await ficha(b, 'espn:resultados/primera')).r.headers.get('cache-control'), 'public, max-age=1800');
  assert.equal((await b.pedir({ id: 'espn:resultados/primera', fecha: '2026-10-26' }, true)).r.headers.get('cache-control'), 'public, max-age=3600');
  assert.equal(b.peticiones.length, 5);
});

test('ESPN: NBA de madrugada conserva la jornada de anoche y cruza de temporada para el día anterior', async () => {
  const nba = marcadorDia({ dias: ['2026-10-28', '2026-10-29'], temporada: 2027, inicio: '2026-09-30T07:00Z', fin: '2027-06-26T06:59Z',
    dia: '2026-10-28', eventos: [eventoESPN('401', '2026-10-29T02:00Z')] });
  const previa = marcadorDia({ dias: ['2026-06-13'], temporada: 2026, inicio: '2025-09-30T07:00Z', fin: '2026-09-30T06:59Z' });
  const b = banco({ respuestas: [nba, previa] });
  b.avanzar(-3 * 3600e3);   // 09:00 UTC del 29/10: en Nueva York aún es la noche anterior
  const { d } = await ficha(b, 'espn:resultados/nba');
  assert.deepEqual([d.ficha.fecha, d.ficha.desplazada, d.ficha.anterior, d.ficha.siguiente], ['2026-10-28', undefined, '2026-06-13', '2026-10-29']);
  assert.equal(b.peticiones[1].url.searchParams.get('dates'), '20260929');
});

test('ESPN sin fecha entre temporadas: abre el último partido de la anterior sin volver a pedir la actual', async () => {
  const actual = marcadorDia({ dias: ['2026-08-15', '2026-08-22'], dia: '2026-08-15' });
  const previa = dia => marcadorDia({ dias: ['2026-05-17', '2026-05-24'], temporada: 2025, inicio: '2025-06-01T04:00Z', fin: '2026-06-01T03:59Z',
    eventos: dia ? [eventoESPN('403', `${dia}T19:00Z`)] : [] });
  const b = banco({ respuestas: [actual, previa(), previa('2026-05-24')] });
  b.avanzar(Date.parse('2026-07-10T12:00:00Z') - Date.parse('2026-10-29T12:00:00Z'));
  const { d } = await ficha(b, 'espn:resultados/primera');
  assert.deepEqual(b.peticiones.map(p => p.url.searchParams.get('dates')), [null, '20260531', '20260524']);
  assert.deepEqual([d.ficha.fecha, d.ficha.desplazada, d.ficha.anterior, d.ficha.siguiente], ['2026-05-24', true, '2026-05-17', '2026-08-15']);
});

test('ESPN: temporada contigua sin publicar cierra el lado; si falla o no hay índice, queda sin comprobar', async () => {
  const ultimo = marcadorDia({ dias: ['2027-05-23', '2027-05-30'], eventos: [eventoESPN('402', '2027-05-30T19:00Z')] });
  const misma = marcadorDia({ dias: ['2027-05-23', '2027-05-30'] });
  let b = banco({ respuestas: [ultimo, misma] });
  let { d } = await b.pedir({ id: 'espn:resultados/primera', fecha: '2027-05-30' }, true);
  assert.equal(b.peticiones[1].url.searchParams.get('dates'), '20270602');
  assert.deepEqual([d.ficha.anterior, d.ficha.siguiente], ['2027-05-23', null]);
  b = banco({ respuestas: [ultimo, new Error('red')] });
  ({ d } = await b.pedir({ id: 'espn:resultados/primera', fecha: '2027-05-30' }, true));
  assert.equal(d.estado, 'ok');
  assert.deepEqual([d.ficha.anterior, 'siguiente' in d.ficha], ['2027-05-23', false]);
});

// Champions y Copa traen fases, no días: su índice es el marcador del mes.
const mesESPN = dias => ({ leagues: [{ calendarType: 'list', season: { year: 2026 } }],
  events: dias.map((d, i) => eventoESPN(String(500 + i), `${d}T20:00Z`)) });
const diaESPN = dia => ({ events: [eventoESPN('601', `${dia}T20:00Z`)] });
const parametro = (b, nombre) => b.peticiones.map(p => p.url.searchParams.get(nombre));
const caducaMes = (b, codigo, mes) => b.guardadas.get(`https://voceiro.invalid/consulta/origen-espn-mes/v1/${codigo}/${mes}`).clone().json();

test('Copa sin fecha: el último día con partidos del mes, nunca el futuro, y › cruza al mes siguiente', async () => {
  const b = banco({ respuestas: [mesESPN(['2026-11-10', '2026-11-12', '2026-11-13', '2026-11-18']), diaESPN('2026-11-18'),
    mesESPN(['2026-12-01', '2026-12-02', '2026-12-03']), diaESPN('2026-11-13')] });
  b.avanzar(Date.parse('2026-11-30T12:00:00Z') - Date.parse('2026-10-29T12:00:00Z'));
  // Sin fecha, ESPN propone el 1/12: no se pide el marcador sin fecha.
  const { d } = await ficha(b, 'espn:resultados/copa-del-rey');
  assert.deepEqual(parametro(b, 'dates'), ['202611', '20261118', '202612']);
  assert.deepEqual(parametro(b, 'limit'), ['1000', null, '1000']);
  assert.deepEqual([d.ficha.fecha, d.ficha.desplazada, d.ficha.anterior, d.ficha.siguiente], ['2026-11-18', true, '2026-11-13', '2026-12-01']);
  // El mes en curso caduca en una hora; otro día de esos meses solo pide su marcador.
  assert.equal((await caducaMes(b, 'copa-del-rey', '202611')).caduca - Date.parse('2026-11-30T12:00:00Z'), 3600e3);
  const otro = await b.pedir({ id: 'espn:resultados/copa-del-rey', fecha: '2026-11-13' }, true);
  assert.deepEqual([otro.d.ficha.anterior, otro.d.ficha.siguiente, b.peticiones.length], ['2026-11-12', '2026-11-18', 4]);
});

test('Copa: dos días del mismo mes pedidos a la vez comparten la descarga del índice', async () => {
  const b = banco({ respuestas: [diaESPN('2026-11-13'), diaESPN('2026-11-18'), mesESPN(['2026-11-10', '2026-11-12', '2026-11-13', '2026-11-18', '2026-11-24'])] });
  const [a, c] = await Promise.all(['2026-11-13', '2026-11-18'].map(fecha => b.pedir({ id: 'espn:resultados/copa-del-rey', fecha }, true)));
  assert.deepEqual([a.d.ficha.anterior, a.d.ficha.siguiente, c.d.ficha.anterior, c.d.ficha.siguiente], ['2026-11-12', '2026-11-18', '2026-11-13', '2026-11-24']);
  assert.deepEqual(parametro(b, 'limit').filter(Boolean), ['1000']);
});

test('Champions y Copa: los meses vacíos se recorren hasta seis; más allá el lado se cierra y un fallo lo deja sin comprobar', async () => {
  // Copa: de la previa de septiembre a la final de abril hay cuatro meses vacíos.
  let b = banco({ respuestas: [diaESPN('2026-09-26'), mesESPN(['2026-09-26', '2026-09-27']), ...Array(4).fill(mesESPN([])), mesESPN(['2026-04-18'])] });
  let { d } = await b.pedir({ id: 'espn:resultados/copa-del-rey', fecha: '2026-09-26' }, true);
  assert.deepEqual(parametro(b, 'dates').slice(1), ['202609', '202608', '202607', '202606', '202605', '202604']);
  assert.deepEqual([d.ficha.anterior, d.ficha.siguiente], ['2026-04-18', '2026-09-27']);
  // Un mes pasado (el reloj marca octubre) caduca en un día.
  assert.equal((await caducaMes(b, 'copa-del-rey', '202609')).caduca - Date.parse('2026-10-29T12:00:00Z'), 864e5);
  // Siete meses vacíos (el del día y seis más): extremo comprobado.
  b = banco({ respuestas: [diaESPN('2026-09-08'), mesESPN(['2026-09-08', '2026-09-09']), ...Array(6).fill(mesESPN([]))] });
  ({ d } = await b.pedir({ id: 'espn:resultados/champions', fecha: '2026-09-08' }, true));
  assert.deepEqual([d.ficha.anterior, d.ficha.siguiente, b.peticiones.length], [null, '2026-09-09', 8]);
  // Los años 0-99 no se leen como 1900-1999, y tras diciembre de 9999 no hay meses.
  b = banco({ respuestas: [diaESPN('0099-11-15'), mesESPN(['0099-11-02', '0099-11-28']), diaESPN('9999-12-15'), mesESPN(['9999-12-01'])] });
  ({ d } = await b.pedir({ id: 'espn:resultados/champions', fecha: '0099-11-15' }, true));
  assert.deepEqual([d.ficha.anterior, d.ficha.siguiente], ['0099-11-02', '0099-11-28']);
  ({ d } = await b.pedir({ id: 'espn:resultados/champions', fecha: '9999-12-15' }, true));
  assert.deepEqual([d.ficha.anterior, d.ficha.siguiente], ['9999-12-01', null]);
  assert.deepEqual(parametro(b, 'dates'), ['00991115', '009911', '99991215', '999912']);
  // Si el índice falla, ‹ › siguen moviendo un día civil.
  b = banco({ respuestas: [diaESPN('2026-09-08'), new Error('red')] });
  ({ d } = await b.pedir({ id: 'espn:resultados/champions', fecha: '2026-09-08' }, true));
  assert.deepEqual([d.estado, 'anterior' in d.ficha, 'siguiente' in d.ficha, b.peticiones.length], ['ok', false, false, 2]);
});

test('contexto: homónimos, resumen y Wikidata con licencia enlazada', async () => {
  const b = banco({ respuestas: ['wp-buscar','wp-resumen','wd-entidad'] });
  const a = await buscar(b, 'contexto');
  assert.equal(a.d.candidatos.length, 5); assert.equal(a.d.ficha, null);
  const { d, r } = await ficha(b, a.d.candidatos[0].id);
  assert.equal(d.ficha.qid, 'Q274348'); assert.ok(d.ficha.resumen.includes('escritora'));
  assert.deepEqual(d.ficha.ids.openlibrary, ['OL340785A']); assert.deepEqual(d.ficha.ids.tmdb, []);
  assert.equal(d.licencia.nombre, 'CC BY-SA'); assert.match(d.licencia.enlace, /by-sa/);
  assert.equal(r.headers.get('cache-control'), 'public, max-age=604800');
});

test('Wikidata: extrae las propiedades TMDB, Open Library y MusicBrainz', async () => {
  const wd = muestra('wd-entidad');
  for (const [p, valor] of [['P4947','123'],['P4983','456'],['P434','mbid']]) wd.entities.Q274348.claims[p] = [{ mainsnak: { datavalue: { value: valor } } }];
  const b = banco({ respuestas: ['wp-resumen',wd] });
  const { d } = await ficha(b, 'wikipedia:Almudena_Grandes');
  assert.deepEqual(d.ficha.ids, { tmdb:['123','456'],openlibrary:['OL340785A'],musicbrainz:['mbid'] });
});

test('vacío no es un fallo de proveedor; errores HTTP, JSON y de red no se cachean', async () => {
  for (const [tipo, respuesta] of [['libro',{docs:[]}],['autor',{docs:[]}],['pelicula',{results:[]}],['serie',{results:[]}],['contexto',{pages:[]}]]) {
    const b = banco({ respuestas:[respuesta] }); const { d } = await buscar(b, tipo);
    assert.equal(d.estado, 'vacio'); assert.equal(b.guardadas.size, 1);
  }
  for (const respuesta of [new Response('fallo',{status:500}),new Error('sin red'),new Response('no JSON'),{}]) {
    const b = banco({ respuestas:[respuesta] }); const { d, r } = await buscar(b, 'libro');
    assert.equal(d.estado, 'no_disponible'); assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store'); assert.equal(b.guardadas.size, 0);
  }
  const b = banco({ respuestas:[{events:[]}] }); assert.equal((await ficha(b,'espn:resultados/nba')).d.estado,'vacio');
});

test('validación: competiciones explícitas, tipos, idiomas e identificadores', async () => {
  const b = banco();
  for (const texto of ['Barcelona','wrc','motogp','nba?x=1','__proto__']) {
    const { r, d } = await buscar(b, 'clasificacion', texto); assert.equal(r.status,400); assert.match(d.motivo,/equivalencia/);
  }
  assert.equal((await buscar(b,'otro')).r.status,400);
  assert.equal((await buscar(b,'libro','hola','xx')).r.status,400);
  assert.equal((await ficha(b,'tmdb:../../x')).r.status,400);
  assert.equal((await ficha(b,'espn:resultados/f1')).r.status,400);
  assert.equal(b.peticiones.length,0);
});

test('sin token TMDB: respuesta no_disponible, sin salida ni caché', async () => {
  const b = banco({entorno:{TMDB_API_READ_ACCESS_TOKEN:''}});
  const { d } = await buscar(b,'pelicula'); assert.equal(d.estado,'no_disponible');
  assert.equal(b.peticiones.length,0); assert.equal(b.guardadas.size,0);
});

test('presupuesto ESPN diario configurable y reinicio al día siguiente', async () => {
  const b = banco({maxDiario:1,respuestas:['espn-resultados-nba','espn-resultados-nba']});
  assert.equal((await ficha(b,'espn:resultados/nba')).d.estado,'ok');
  assert.equal((await ficha(b,'espn:resultados/primera')).d.estado,'no_disponible');
  assert.equal(b.peticiones.length,1);
  b.avanzar(86400000);
  assert.equal((await ficha(b,'espn:resultados/nba')).d.estado,'ok');
  const cero = banco({maxDiario:0}); assert.equal((await ficha(cero,'espn:resultados/nba')).d.estado,'no_disponible');
});

test('Open Library: cola acotada y separación incluso con peticiones concurrentes', async () => {
  let t = 0; const inicios = [];
  const presupuesto = crearPresupuesto({ahora:()=>t,dormir:async ms=>{t+=ms;}});
  const tareas = Array.from({length:7},()=>presupuesto('openlibrary',async()=>{inicios.push(t);}));
  const r = await Promise.allSettled(tareas);
  assert.equal(r.filter(x=>x.status==='fulfilled').length,6);
  assert.equal(r[6].status,'rejected'); assert.deepEqual(inicios,[0,1000,2000,3000,4000,5000]);
  const b = banco({presupuesto:async()=>{throw new Error('Presupuesto agotado');}});
  assert.equal((await buscar(b,'libro')).d.estado,'no_disponible'); assert.equal(b.guardadas.size,0);
});

test('caché: misma consulta efectiva, separación por tipo, idioma e ID y caducidad real', async () => {
  const b = banco({respuestas:['ol-buscar-libro','ol-buscar-libro','ol-buscar-autor','ol-buscar-libro']});
  await buscar(b,'libro','  Los  besos en el pan ');
  const hit = await buscar(b,'libro','Los besos en el pan');
  assert.equal(hit.r.headers.get('x-cache'),'HIT'); assert.equal(b.peticiones.length,1);
  await buscar(b,'libro','Los besos en el pan','gl'); await buscar(b,'autor');
  assert.equal(b.peticiones.length,3); b.avanzar(7*86400000);
  await buscar(b,'libro','Los besos en el pan'); assert.equal(b.peticiones.length,4);
  const f = banco({respuestas:['tmdb-pelicula','tmdb-pelicula','tmdb-serie']});
  await ficha(f,'tmdb:movie/1215185');
  f.avanzar(1000);
  assert.equal((await ficha(f,'tmdb:movie/1215185')).r.headers.get('cache-control'),'public, max-age=86399');
  await ficha(f,'tmdb:movie/1215185','en'); await ficha(f,'tmdb:tv/201420');
  assert.equal(f.peticiones.length,3);
});

test('rutas del worker: límite por IP, CORS y método', async () => {
  const req = () => new Request('https://voceiro.test/consulta?tipo=incorrecto&texto=x');
  for (let n=0;n<30;n++) assert.equal((await worker.fetch(req(),{remoteAddr:{hostname:'192.0.2.45'}})).status,400);
  const limitado = await worker.fetch(req(),{remoteAddr:{hostname:'192.0.2.45'}});
  assert.equal(limitado.status,429); assert.equal(limitado.headers.get('access-control-allow-origin'),'*');
  assert.equal((await worker.fetch(req(),{remoteAddr:{hostname:'192.0.2.46'}})).status,400);
  assert.equal((await worker.fetch(new Request(req(),{method:'POST'}))).status,405);
  assert.equal((await worker.fetch(new Request(req(),{method:'OPTIONS'}))).status,204);
});

for (const [codigo, evento] of [['primera','401882817'], ['segunda','401883124'], ['nba','401909903'], ['wnba','401918311']]) {
  test(`partido ${codigo}: un resumen, identidad validada y bloques del deporte`, async () => {
    const b = banco({ respuestas: [`espn-partido-${codigo}`] });
    const { d, r } = await ficha(b, `espn:partido/${codigo}/${evento}`);
    envoltorio(d, 'partido'); assert.equal(d.estado, 'ok');
    assert.equal(b.peticiones.length, 1);
    assert.match(b.peticiones[0].url.pathname, /\/summary$/);
    assert.equal(b.peticiones[0].url.searchParams.get('event'), evento);
    assert.equal(d.ficha.id, `espn:partido/${codigo}/${evento}`);
    assert.equal(d.ficha.estado, 'final'); assert.ok(d.ficha.local); assert.ok(d.ficha.visitante);
    assert.ok(d.ficha.lugar); assert.ok(d.ficha.estadisticas.length);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=3600');
    assert.equal('news' in d.ficha, false); assert.equal('commentary' in d.ficha, false);
    assert.equal('plays' in d.ficha, false);
    if (['nba','wnba'].includes(codigo)) {
      assert.equal(d.ficha.parciales.length,4); assert.equal(d.ficha.alineaciones.length,0);
      assert.equal(d.ficha.jugadores.length,2); assert.ok(d.ficha.destacados.length);
      if (codigo === 'nba') {
        assert.deepEqual(d.ficha.marcador,{local:'97',visitante:'108'});
        assert.deepEqual(d.ficha.parciales[0],{periodo:1,local:'23',visitante:'24'});
      }
    } else {
      assert.equal(d.ficha.parciales.length,0); assert.equal(d.ficha.jugadores.length,0);
      assert.equal(d.ficha.alineaciones.length,2);
      assert.ok(d.ficha.incidencias.some(e=>e.tipo==='gol'));
    }
    assert.equal((await ficha(b,`espn:partido/${codigo}/${evento}`)).r.headers.get('x-cache'),'HIT');
    assert.equal(b.peticiones.length,1);
  });
}

test('partido: lista de encuentros elegibles y misma identidad desde resultados', async () => {
  const b = banco({respuestas:['espn-resultados-nba','espn-resultados-nba']});
  const candidatos = await buscar(b,'partido','nba');
  const resultados = await ficha(b,'espn:resultados/nba');
  assert.equal(candidatos.d.ficha,null); assert.ok(candidatos.d.candidatos.length);
  assert.equal(candidatos.d.candidatos[0].id,resultados.d.ficha.partidos[0].id);
  assert.match(candidatos.d.candidatos[0].id,/^espn:partido\/nba\/[1-9]\d+$/);
  assert.ok(candidatos.d.candidatos[0].inicio); assert.equal(candidatos.d.candidatos[0].estado,'final');
  assert.equal((await buscar(b,'partido','nba')).r.headers.get('x-cache'),'HIT');
});

test('partido: rechaza identidades y competiciones ajenas antes de red y valida el resumen recibido', async () => {
  const b=banco();
  for (const id of ['espn:partido/f1/123','espn:partido/atp/123','espn:partido/nba/0','espn:partido/nba/123?x=1','espn:partido/nba/../123']) {
    assert.equal((await ficha(b,id)).r.status,400,id);
  }
  assert.equal((await buscar(b,'partido','f1')).r.status,400);
  assert.equal((await buscar(b,'partido','nba/123')).r.status,400);
  assert.equal(b.peticiones.length,0);
  for (const cambiar of [d=>{d.header.id='123';},d=>{d.header.competitions[0].id='123';},d=>{d.header.league.slug='wnba';},d=>{d.header.competitions[0].competitors.pop();},d=>{delete d.header.competitions[0].competitors[0].id;}]) {
    const d=muestra('espn-partido-nba'); cambiar(d);
    const otro=banco({respuestas:[d]});
    assert.equal((await ficha(otro,'espn:partido/nba/401909903')).d.estado,'no_disponible');
    assert.equal(otro.guardadas.size,0);
  }
});

test('partido: reloj en juego, actualización al caducar y sin campos inventados antes de empezar', async () => {
  const jugando=muestra('espn-partido-nba');
  jugando.header.competitions[0].status={displayClock:'3:42',type:{name:'STATUS_IN_PROGRESS',state:'in',completed:false}};
  const b=banco({respuestas:[jugando,'espn-partido-nba']});
  const a=await ficha(b,'espn:partido/nba/401909903');
  assert.equal(a.d.ficha.estado,'en_juego'); assert.equal(a.d.ficha.reloj,'3:42');
  assert.equal(a.r.headers.get('cache-control'),'public, max-age=60');
  b.avanzar(60001);
  const final=await ficha(b,'espn:partido/nba/401909903');
  assert.equal(final.d.ficha.estado,'final'); assert.equal(final.d.ficha.reloj,null);
  assert.equal(b.peticiones.length,2);
  const previo=muestra('espn-partido-nba');
  previo.header.competitions[0].status={type:{state:'pre',name:'STATUS_SCHEDULED',completed:false}};
  for (const k of ['boxscore','leaders','gameInfo']) delete previo[k];
  const p=await ficha(banco({respuestas:[previo]}),'espn:partido/nba/401909903');
  assert.equal(p.d.ficha.marcador,null); assert.deepEqual(p.d.ficha.parciales,[]);
  assert.deepEqual(p.d.ficha.estadisticas,[]); assert.deepEqual(p.d.ficha.jugadores,[]); assert.equal(p.d.ficha.lugar,null);
});

test('lo programado caduca en su saque: resultados y partido ofrecen Actualizar al empezar', async () => {
  const saque = offset => new Date(Date.parse('2026-10-29T12:00:00Z') + offset).toISOString();
  const pre = { type: { name: 'STATUS_SCHEDULED', state: 'pre', completed: false } };
  const dia = muestra('espn-resultados-nba');
  dia.events = dia.events.slice(0, 2).map((e, i) => ({ ...e, date: saque((i + 1) * 1800e3),
    competitions: e.competitions.map(c => ({ ...c, date: saque((i + 1) * 1800e3), status: pre })) }));
  const b = banco({ respuestas: [dia] });
  // Saques a los 30 y 60 minutos: caduca en el primero, no en una hora.
  assert.equal((await ficha(b, 'espn:resultados/nba')).r.headers.get('cache-control'), 'public, max-age=1800');
  // Saque pasado sin empezar (retraso): se vigila cada minuto.
  dia.events[0].competitions[0].date = dia.events[0].date = saque(-600e3);
  const r = (await banco({ respuestas: [dia] }).pedir({ id: 'espn:resultados/nba' }, true)).r;
  assert.equal(r.headers.get('cache-control'), 'public, max-age=60');
  const previo = muestra('espn-partido-nba');
  previo.header.competitions[0].status = pre;
  previo.header.competitions[0].date = saque(300e3);
  const p = await ficha(banco({ respuestas: [previo] }), 'espn:partido/nba/401909903');
  assert.equal(p.d.ficha.estado, 'programado');
  assert.equal(p.r.headers.get('cache-control'), 'public, max-age=300');
});

for (const [nombre,estado] of [['STATUS_POSTPONED','aplazado'],['STATUS_CANCELED','cancelado'],['STATUS_DELAYED','retrasado'],['STATUS_SUSPENDED','suspendido'],['STATUS_UNKNOWN','desconocido']]) {
  test(`partido y resultados: ${nombre} no se confunde con final`,async()=>{
    const d=muestra('espn-partido-nba'), r=muestra('espn-resultados-nba');
    const status={type:{name:nombre,state:'post',completed:false}};
    d.header.competitions[0].status=status;
    r.events[0].competitions[0].status=status;
    const b=banco({respuestas:[d,r]});
    assert.equal((await ficha(b,'espn:partido/nba/401909903')).d.ficha.estado,estado);
    assert.equal((await ficha(b,'espn:resultados/nba')).d.ficha.partidos[0].estado,estado);
  });
}

test('partido: lados por identidad, estadística ausente no es cero y prórrogas conservadas',async()=>{
  const d=muestra('espn-partido-nba');
  d.header.competitions[0].competitors.reverse(); d.boxscore.teams.reverse();
  d.boxscore.teams.find(t=>t.team.id==='19').statistics=[];
  for (const p of d.header.competitions[0].competitors) p.linescores.push({displayValue:'10'});
  const {d:r}=await ficha(banco({respuestas:[d]}),'espn:partido/nba/401909903');
  assert.equal(r.ficha.local,'Orlando Magic');
  assert.deepEqual(r.ficha.marcador,{local:'97',visitante:'108'});
  assert.equal(r.ficha.estadisticas.find(s=>s.id==='rebotes').local,null);
  assert.equal(r.ficha.parciales.length,5); assert.equal(r.ficha.parciales[4].periodo,5);
});

test('partido: peticiones concurrentes comparten el GET y los errores permiten reintentar',async()=>{
  let terminar;
  const pendiente=new Promise(resolve=>{terminar=resolve;});
  const b=banco({presupuesto:async(_,tarea)=>{await pendiente;return tarea();},respuestas:['espn-partido-nba']});
  const a=ficha(b,'espn:partido/nba/401909903'), c=ficha(b,'espn:partido/nba/401909903');
  terminar();
  const respuestas=await Promise.all([a,c]);
  assert.equal(b.peticiones.length,1); assert.ok(respuestas.every(r=>r.d.estado==='ok'));
  const fallo=banco({respuestas:[new Error('sin red'),'espn-partido-nba']});
  assert.equal((await ficha(fallo,'espn:partido/nba/401909903')).d.estado,'no_disponible');
  assert.equal(fallo.guardadas.size,0);
  assert.equal((await ficha(fallo,'espn:partido/nba/401909903')).d.estado,'ok');
});

for (const [codigo, slug, evento] of [['copa-del-rey', 'esp.copa_del_rey', '401928490'],
  ['champions', 'uefa.champions', '401862895'], ['liga-f', 'esp.w.1', '401882476']]) {
  test(`${codigo}: resultados por día, candidatos y summary por el slug acreditado, con caché`, async () => {
    const datos = muestra(`espn-resultados-${codigo}`);
    const fecha = datos.day?.date || datos.events[0].date.slice(0, 10);
    // Champions y Copa piden además el marcador del mes, con un día antes y otro después.
    const vecinos = [fecha.slice(0, 8) + '01', fecha.slice(0, 8) + '30'];
    const mes = codigo === 'liga-f' ? [] : [mesESPN([vecinos[0], fecha, vecinos[1]])];
    const b = banco({ respuestas: [datos, ...mes, datos, `espn-partido-${codigo}`] });
    const params = { id: `espn:resultados/${codigo}`, fecha };
    const { d, r } = await b.pedir(params, true);
    assert.equal(d.estado, 'ok');
    assert.equal(d.ficha.fecha, fecha);
    assert.ok(d.ficha.partidos.some(p => p.id === `espn:partido/${codigo}/${evento}`));
    assert.equal(b.peticiones.length, 1 + mes.length);
    assert.equal(b.peticiones[0].url.pathname, `/apis/site/v2/sports/soccer/${slug}/scoreboard`);
    assert.equal(b.peticiones[0].url.search, `?dates=${fecha.replaceAll('-', '')}`);
    if (mes.length) {
      assert.equal(b.peticiones[1].url.search, `?dates=${fecha.slice(0, 7).replace('-', '')}&limit=1000`);
      assert.deepEqual([d.ficha.anterior, d.ficha.siguiente], vecinos);
      b.peticiones.splice(1, 1);
    }
    assert.equal(r.headers.get('cache-control'), 'public, max-age=3600');
    assert.equal((await b.pedir(params, true)).r.headers.get('x-cache'), 'HIT');
    const candidatos = await buscar(b, 'partido', codigo);
    assert.ok(candidatos.d.candidatos.some(p => p.id === `espn:partido/${codigo}/${evento}`));
    const f = await ficha(b, `espn:partido/${codigo}/${evento}`);
    assert.equal(f.d.estado, 'ok'); assert.equal(f.d.ficha.competicion, codigo);
    assert.equal(b.peticiones[2].url.pathname, `/apis/site/v2/sports/soccer/${slug}/summary`);
    assert.equal(b.peticiones[2].url.search, `?event=${evento}`);
    assert.equal(f.r.headers.get('cache-control'), 'public, max-age=3600');
    assert.equal((await ficha(b, f.d.ficha.id)).r.headers.get('x-cache'), 'HIT');
    assert.equal(b.peticiones.length, 3);
    assert.ok(b.peticiones.every(p => !('Origin' in p.opciones.headers)));
  });
}

test('Copa sin tabla: rechaza búsqueda y ficha antes de caché, red o presupuesto; previas fuera', async () => {
  const b = banco({ maxDiario: 2, respuestas: [mesESPN(['2026-10-29']), 'espn-resultados-copa-del-rey'] });
  for (const codigo of ['copa-del-rey', 'liga-f', 'champions_qual', 'uefa.champions_qual']) {
    assert.equal((await buscar(b, 'clasificacion', codigo)).r.status, 400);
    assert.equal((await ficha(b, `espn:clasificacion/${codigo}`)).r.status, 400);
  }
  assert.equal((await ficha(b, 'espn:resultados/champions_qual')).r.status, 400);
  assert.equal(b.peticiones.length, 0); assert.equal(b.guardadas.size, 0);
  // Sin fecha: el mes y el día. Los meses contiguos ya no caben en el presupuesto.
  assert.equal((await ficha(b, 'espn:resultados/copa-del-rey')).d.estado, 'ok');
  assert.equal(b.peticiones.length, 2);
});

test('Champions standings conserva dos GET, tabla completa y caducidad actual', async () => {
  const b = banco({ respuestas: [{ events: [] }, 'espn-clasificacion-champions'] });
  const { d, r } = await ficha(b, 'espn:clasificacion/champions');
  assert.equal(d.estado, 'ok'); assert.equal(d.ficha.grupos[0].filas.length, 36);
  assert.equal(b.peticiones.length, 2);
  assert.equal(b.peticiones[1].url.pathname, '/apis/v2/sports/soccer/uefa.champions/standings');
  assert.equal(r.headers.get('cache-control'), 'public, max-age=900');
  assert.equal((await ficha(b, 'espn:clasificacion/champions')).r.headers.get('x-cache'), 'HIT');
  assert.equal(b.peticiones.length, 2);
});

test('Selecciones: se piden en español, con países y plazas por decidir corregidos', async () => {
  const lado = (homeAway, id, displayName) => ({ homeAway, id, team: { id, displayName } });
  const partido = (id, ...lados) => ({ id, date: '2027-06-30T18:00Z', status: { type: { name: 'STATUS_SCHEDULED', state: 'pre' } },
    competitions: [{ id, date: '2027-06-30T18:00Z', status: { type: { name: 'STATUS_SCHEDULED', state: 'pre' } }, competitors: lados }] });
  const dia = { events: [partido('401936952', lado('home', '10343', 'Italy U21'), lado('away', '18414', 'Portugal sub21')),
    partido('401936975', lado('home', '131556', 'TBD Home'), lado('away', '131554', 'TBD Away'))] };
  const b = banco({ respuestas: [dia, mesESPN(['2027-06-16', '2027-06-30']), ...Array(6).fill(mesESPN([]))] });
  const { d } = await b.pedir({ id: 'espn:resultados/europeo-sub21', fecha: '2027-06-30' }, true);
  assert.equal(d.estado, 'ok');
  assert.deepEqual(d.ficha.partidos.map(p => [p.local, p.visitante]), [['Italia', 'Portugal'], [null, null]]);
  assert.ok(d.ficha.partidos.every(p => p.eliminatoria));
  assert.ok(b.peticiones.every(p => p.url.searchParams.get('lang') === 'es' && p.url.pathname.includes('/soccer/uefa.euro_u21/')));
});

test('Nations League: la clasificación lleva sus grupos y países en español; los clubes no cambian', async () => {
  const tabla = (name, equipo) => ({ children: [{ name, standings: { entries: [{ team: { displayName: equipo }, stats: [{ name: 'rank', value: 1 }] }] } }] });
  let b = banco({ respuestas: [{ events: [] }, tabla('Group A1', 'North Macedonia')] });
  let { d } = await ficha(b, 'espn:clasificacion/nations-league');
  assert.deepEqual([d.ficha.grupos[0].nombre, d.ficha.grupos[0].filas[0].equipo], ['Grupo A1', 'Macedonia del Norte']);
  b = banco({ respuestas: [{ events: [] }, tabla('League Phase', 'Celtic')] });
  ({ d } = await ficha(b, 'espn:clasificacion/europa-league'));
  assert.deepEqual([d.ficha.grupos[0].nombre, d.ficha.grupos[0].filas[0].equipo], ['League Phase', 'Celtic']);
  assert.ok(b.peticiones.every(p => !p.url.searchParams.has('lang')));
});

test('Una hora sin confirmar se marca en la lista, la ficha y los candidatos, salvo en lo jugado', async () => {
  const estado = (name, state, shortDetail) => ({ type: { name, state, shortDetail } });
  const lados = [{ homeAway: 'home', id: '1', team: { id: '1', displayName: 'España' } }, { homeAway: 'away', id: '2', team: { id: '2', displayName: 'Türkiye' } }];
  const partido = (id, timeValid, status) => ({ id, date: '2027-03-02T20:00Z', competitions: [{ id, date: '2027-03-02T20:00Z', timeValid, status, competitors: lados }] });
  const previo = estado('STATUS_SCHEDULED', 'pre', 'Agendado'), jugado = { type: { ...estado('STATUS_FINAL', 'post', 'FT').type, completed: true } };
  const { partidos } = normalizarResultados({ events: [partido('10', false, previo), partido('11', true, previo), partido('12', false, jugado),
    partido('13', false, estado('STATUS_POSTPONED', 'post', 'Aplazado'))] }, 'nations-league-femenina');
  assert.deepEqual(partidos.map(p => p.sin_hora), [true, undefined, undefined, true]);
  assert.equal(partidos[0].visitante, 'Turquía');
  for (const [texto, esperado] of [['TBD', true], ['Por def.', true], ['Agendado', undefined]]) {
    const c = { id: '10', date: '2027-03-02T20:00Z', status: estado('STATUS_SCHEDULED', 'pre', texto), competitors: lados };
    assert.equal(normalizarPartido({ header: { id: '10', league: { slug: 'uefa.w.nations' }, competitions: [c] } }, 'nations-league-femenina', 'soccer', 'uefa.w.nations', '10').sin_hora, esperado);
  }
  const b = banco({ respuestas: [{ events: [partido('10', false, previo), partido('11', true, previo)] }] });
  assert.deepEqual((await buscar(b, 'partido', 'primera')).d.candidatos.map(p => p.sin_hora), [true, undefined]);
});

test('Supercopa, Copa de la Reina y Europa Cup femenina no tienen tabla: se rechaza antes de la red', async () => {
  const b = banco({ respuestas: [] });
  for (const codigo of ['supercopa', 'copa-de-la-reina', 'europa-cup-femenina']) assert.equal((await buscar(b, 'clasificacion', codigo)).r.status, 400);
  assert.equal(b.peticiones.length, 0);
});
