import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crearConsultas, crearPresupuesto } from '../../workers/deno-buscar/src/consultas/index.js';
import { leerIdMotor, baseF1, baseMoto, filasF1, filasMoto, claveSesionMoto } from '../../workers/deno-buscar/src/consultas/motor-normalizar.js';

const muestra = n => JSON.parse(readFileSync(new URL(`./muestras/${n}.json`, import.meta.url)));
const evento = muestra('motogp-eventos')[0];
const sesionMoto = muestra('motogp-sesiones').find(s => s.type === 'RAC');
const idMoto = `motogp:sesion/2026/${evento.id}/${sesionMoto.id}`;
const idF1 = 'openf1:sesion/2026/11404';
// `eventos(terminados)`: los GP de 2026 que trae cada lista; por defecto, como fuera de
// temporada, todos terminados.
function banco({ resultadoF1, carreraMoto, categoria = sesionMoto.category.id, eventos = t => t ? muestra('motogp-eventos') : [] } = {}) {
  let tiempo = Date.parse('2026-11-06T12:00:00Z');
  const peticiones = [], guardadas = new Map(), pausas = [];
  const ahora = () => tiempo;
  const presupuesto = crearPresupuesto({ ahora, dormir: async ms => { pausas.push(ms); tiempo += ms; } });
  const consultar = crearConsultas({ ahora, presupuesto, entorno: () => undefined, abrirCache: async () => ({
    match: async r => guardadas.get(r.url)?.clone(), put: async (r, d) => { guardadas.set(r.url, d); },
  }), fetch: async (direccion, opciones) => {
    const u = new URL(direccion); peticiones.push(u);
    assert.match(opciones.headers['User-Agent'], /^Voceiro/);
    assert.deepEqual(Object.keys(opciones.headers).sort(), ['Accept', 'User-Agent']);
    if (u.host === 'api.openf1.org') {
      // Como OpenF1: un año sin calendario responde 404 «No results found».
      if (u.pathname === '/v1/sessions') return u.searchParams.get('year') === '2026' ? Response.json(muestra('openf1-sesiones'))
        : Response.json({ detail: 'No results found.' }, { status: 404 });
      if (u.pathname === '/v1/meetings') return Response.json(muestra('openf1-gp'));
      if (u.pathname === '/v1/session_result') return resultadoF1?.() || Response.json(muestra(u.searchParams.get('session_key') === '11400' ? 'openf1-qualifying' : 'openf1-race'));
      if (u.pathname === '/v1/drivers') return Response.json(muestra(u.searchParams.get('session_key') === '11400' ? 'openf1-pilotos-qualifying' : 'openf1-pilotos-race'));
    }
    const ruta = u.pathname.split('/results/')[1];
    const archivos = { seasons: 'motogp-temporadas', categories: 'motogp-categorias', events: 'motogp-eventos', sessions: 'motogp-sesiones' };
    if (archivos[ruta]) {
      if (ruta === 'categories') assert.equal(u.searchParams.get('seasonUuid'), evento.season.id);
      if (ruta === 'events') {
        assert.ok(['true', 'false'].includes(u.searchParams.get('isFinished')));
        // Otra temporada (2025, al cruzar de año) no tiene GP en la muestra.
        return Response.json(u.searchParams.get('seasonUuid') === evento.season.id ? eventos(u.searchParams.get('isFinished') === 'true') : []);
      }
      if (ruta === 'sessions') {
        assert.equal(u.searchParams.get('eventUuid'), evento.id);
        assert.equal(u.searchParams.get('categoryUuid'), categoria);
        // Las sesiones de otra categoría: las mismas de la muestra con su categoría.
        return Response.json(muestra('motogp-sesiones').map(x => ({ ...x, category: { ...x.category, id: categoria } })));
      }
      return Response.json(muestra(archivos[ruta]));
    }
    if (ruta === `session/${sesionMoto.id}/classification`) {
      assert.equal(u.searchParams.get('test'), 'false');
      return carreraMoto?.() || Response.json(muestra('motogp-carrera'));
    }
    assert.fail(`Petición no prevista: ${direccion}`);
  } });
  return { peticiones, guardadas, pausas, avanzar: ms => { tiempo += ms; }, async pedir(id, fecha, idioma) {
    const r = await consultar(new URL(`https://voceiro.test/consulta/ficha?${new URLSearchParams({ id, ...(fecha === undefined ? {} : { fecha }), ...(idioma ? { idioma } : {}) })}`));
    return { r, d: await r.json() };
  } };
}

test('F1: conserva posición, duración y diferencia null en DNF; Q1/Q2/Q3 mantienen orden y huecos', () => {
  const filas = filasF1(muestra('openf1-race'), muestra('openf1-pilotos-race'));
  assert.equal(filas[0].piloto, 'Max VERSTAPPEN');
  assert.equal(filas[0].puntos, 25);
  assert.deepEqual([filas[2].posicion, filas[2].tiempo, filas[2].diferencia], [null, null, null]);
  assert.equal(filas[2].condicion, 'retirada'); assert.equal(filas[2].condicion_original, 'dnf');
  const q = filasF1(muestra('openf1-qualifying'), muestra('openf1-pilotos-qualifying'));
  assert.deepEqual(q[0].tiempo, [77.341, 76.953, 76.514]);
  assert.deepEqual(q[0].diferencia, [0, 0.225, 0]);
  assert.equal(q[0].puntos, null);
  assert.ok(q.some(r => r.tiempo.includes(null)));
});

test('MotoGP: OUTSTND solo significa no clasificado, sin inventar retirada o cero vueltas', () => {
  const filas = filasMoto(muestra('motogp-carrera'));
  assert.equal(filas[0].piloto, 'Marc Marquez'); assert.equal(filas[0].dorsal, 93);
  assert.equal(filas[0].condicion, null); assert.equal(filas[0].condicion_original, 'INSTND');
  assert.deepEqual(filas[2].diferencia, { tiempo: '0.000', vueltas: '3' });
  assert.equal(filas[2].posicion, null); assert.equal(filas[2].vueltas, 17);
  assert.equal(filas[2].condicion, 'no clasificado'); assert.equal(filas[2].condicion_original, 'OUTSTND');
  assert.ok(!/dnf|dns|dsq/i.test(JSON.stringify(filas)));
  const s = baseMoto(sesionMoto, evento, 2026);
  assert.equal(s.inicio, null); assert.equal(s.estado, 'final'); assert.equal(s.estado_original, 'FINISHED');
  assert.deepEqual(s.referencias_agenda, [
    { proveedor: 'motogp', tipo: 'grand_prix_calendar_id', id: evento.toad_api_uuid },
    { proveedor: 'motogp', tipo: 'tipo_sesion', id: 'RAC' },
  ]);
  assert.notEqual(evento.id, evento.toad_api_uuid);
  assert.deepEqual(muestra('motogp-sesiones').map(claveSesionMoto), ['FP1','PR','FP2','Q1','Q2','SPR','WUP','RAC']);
});

test('MotoGP: la carrera reanudada se distingue de la interrumpida y enlaza con su sesión de la agenda', () => {
  const reanudada = { ...sesionMoto, number: 2 };
  assert.equal(claveSesionMoto(reanudada), 'RAC2');
  assert.equal(claveSesionMoto({ ...sesionMoto, number: null }), 'RAC');
  assert.equal(claveSesionMoto({ ...sesionMoto, number: 1 }), 'RAC');
  const f = baseMoto(reanudada, evento, 2026);
  assert.equal(f.sesion.nombre, 'RAC2');
  assert.deepEqual(f.referencias_agenda[1], { proveedor: 'motogp', tipo: 'tipo_sesion', id: 'RAC2' });
});

test('IDs de motor estrictos y separados: no aceptan parámetros, rutas ni categorías no expuestas', async () => {
  const b = banco();
  for (const id of ['openf1:sesion/2026/0', 'openf1:sesion/26/11404', `${idF1}?x=1`, `${idMoto}/x`, idMoto.toUpperCase(),
    'motogp:resultados/moto4', 'motogp:resultados/wrc', idMoto.replace('sesion/', 'sesion/motogp/'), idMoto.replace('sesion/', 'sesion/moto4/'),
    'openf1:resultados/motogp', 'espn:resultados/f1', 'espn:partido/f1/11404']) {
    assert.equal((await b.pedir(id)).r.status, 400, id);
    assert.equal(leerIdMotor(id), null);
  }
  assert.equal(b.peticiones.length, 0);
  for (const fecha of ['', '2026-02-30', '2026-11-01T12:00:00Z']) assert.equal((await b.pedir('openf1:resultados/f1', fecha)).r.status, 400);
  assert.equal((await b.pedir(idMoto, '2026-11-01')).r.status, 400);
});

test('F1: lista por fecha cuesta 2 GET y abrir sesión añade 2; vuelta y repetición usan caché', async () => {
  const b = banco();
  const lista = await b.pedir('openf1:resultados/f1', '2026-11-01');
  assert.equal(lista.d.ficha.partidos.length, 1); assert.equal(lista.d.ficha.partidos[0].vista, 'sesion_motor');
  assert.equal(lista.d.ficha.fecha, '2026-11-01'); assert.equal(b.peticiones.length, 2);
  assert.deepEqual([lista.d.ficha.anterior, lista.d.ficha.siguiente], ['2026-10-31', '2026-12-06']);
  const { d } = await b.pedir(idF1);
  assert.equal(d.ficha.vista, 'sesion_motor'); assert.equal(d.ficha.estado, 'final');
  assert.equal(d.ficha.estado_original, null); assert.equal(d.ficha.filas.length, 3);
  assert.equal(d.fuente, 'OpenF1'); assert.equal(d.licencia.nombre, 'CC BY-NC-SA 4.0');
  assert.equal(d.ficha.fuente.nombre, 'OpenF1'); assert.equal(b.peticiones.length, 4);
  assert.equal((await b.pedir(idF1)).r.headers.get('X-Cache'), 'HIT');
  await b.pedir('openf1:resultados/f1', '2026-11-01'); assert.equal(b.peticiones.length, 4);
  const vacio = await b.pedir('openf1:resultados/f1', '2026-11-02');
  assert.equal(vacio.d.estado, 'vacio'); assert.equal(b.peticiones.length, 4);
  assert.ok(!/headshot|country_flag|records/.test(JSON.stringify(d.ficha)));
});

test('F1: al cruzar de año se mira el contiguo; un año sin calendario cierra el lado y las canceladas cuentan', async () => {
  const b = banco();
  const fin = await b.pedir('openf1:resultados/f1', '2026-12-06');
  assert.deepEqual([fin.d.ficha.anterior, fin.d.ficha.siguiente], ['2026-11-01', null]);
  assert.deepEqual(b.peticiones.map(u => `${u.pathname}?${u.searchParams}`), ['/v1/sessions?year=2026', '/v1/sessions?year=2027', '/v1/meetings?year=2026']);
  const inicio = await b.pedir('openf1:resultados/f1', '2026-04-10');
  assert.deepEqual(inicio.d.ficha.partidos.map(p => p.estado), ['cancelado', 'cancelado']);
  assert.deepEqual([inicio.d.ficha.anterior, inicio.d.ficha.siguiente], [null, '2026-04-11']);
});

test('F1 sin fecha: hoy sin sesiones abre el último día con ellas; en enero, el del año anterior', async () => {
  const b = banco();
  const { d } = await b.pedir('openf1:resultados/f1');
  assert.deepEqual([d.ficha.fecha, d.ficha.desplazada, d.ficha.anterior, d.ficha.siguiente], ['2026-11-01', true, '2026-10-31', '2026-12-06']);
  const enero = banco();
  enero.avanzar(70 * 864e5);
  const e = await enero.pedir('openf1:resultados/f1');
  assert.deepEqual([e.d.ficha.fecha, e.d.ficha.temporada, e.d.ficha.desplazada, e.d.ficha.siguiente], ['2026-12-06', 2026, true, null]);
  // El año vacío se pide una sola vez en la consulta.
  assert.deepEqual(enero.peticiones.map(u => `${u.pathname}?${u.searchParams}`), ['/v1/sessions?year=2027', '/v1/sessions?year=2026', '/v1/meetings?year=2026']);
});

test('F1 sin fecha que cruza medianoche por la espera entre peticiones no se guarda con el día de ayer', async () => {
  const b = banco();
  b.avanzar(Date.parse('2026-11-06T23:59:59.500Z') - Date.parse('2026-11-06T12:00:00Z'));
  const a = await b.pedir('openf1:resultados/f1');
  assert.ok(b.pausas.length && Date.parse(a.d.consultado) < Date.parse('2026-11-07T00:00:00Z'));
  assert.equal(a.r.headers.get('cache-control'), 'no-store');
  assert.equal((await b.pedir('openf1:resultados/f1')).r.headers.get('x-cache'), null);
});

test('F1: detalle frío cuesta 4 GET y clasificación conserva las tres tandas', async () => {
  const b = banco(); const { d } = await b.pedir('openf1:sesion/2026/11400');
  assert.equal(b.peticiones.length, 4); assert.equal(d.estado, 'ok');
  assert.deepEqual(d.ficha.filas[0].tiempo, [77.341,76.953,76.514]);
});

test('F1: sin resultados o dentro de la ventana no gratuita conserva ficha sin error', async () => {
  for (const respuesta of [() => Response.json([]), () => new Response(null, { status: 404 })]) {
    const b = banco({ resultadoF1: respuesta }); const { d } = await b.pedir(idF1);
    assert.equal(d.estado, 'ok'); assert.deepEqual(d.ficha.filas, []); assert.equal(b.peticiones.length, 3);
  }
  const futuro = banco(); const { d } = await futuro.pedir('openf1:sesion/2026/11436');
  assert.equal(d.estado, 'ok'); assert.deepEqual(d.ficha.filas, []); assert.equal(futuro.peticiones.length, 2);
  const sesion = muestra('openf1-sesiones').find(s => s.is_cancelled);
  const cancelado = banco(); const f = await cancelado.pedir(`openf1:sesion/2026/${sesion.session_key}`);
  assert.equal(f.d.ficha.estado, 'cancelado'); assert.deepEqual(f.d.ficha.filas, []); assert.equal(cancelado.peticiones.length, 2);
  const pruebas = await futuro.pedir('openf1:resultados/f1', '2026-02-11'); assert.equal(pruebas.d.estado, 'vacio');
});

test('F1: el nombre del GP sale de meeting_key, sin unir country_name y location', () => {
  const s = muestra('openf1-sesiones').find(s => s.meeting_key === 1308);
  const gp = muestra('openf1-gp').find(g => g.meeting_key === s.meeting_key);
  assert.equal(baseF1(s, gp).gp.nombre, gp.meeting_name);
  assert.equal(baseF1(s).gp.nombre, null);
});

test('MotoGP: lista fría 5 GET, detalle añade 1; metadatos y fechas comparten caché', async () => {
  const b = banco(); const { d } = await b.pedir('motogp:resultados/motogp', '2026-11-01');
  assert.equal(d.estado, 'ok'); assert.equal(d.ficha.partidos.length, 2); assert.equal(b.peticiones.length, 5);
  assert.ok(d.ficha.partidos.every(p => p.inicio === null && p.vista === 'sesion_motor'));
  const detalle = await b.pedir(idMoto); assert.equal(b.peticiones.length, 6);
  assert.equal(detalle.d.fuente, 'MotoGP'); assert.equal(detalle.d.ficha.filas.length, 4);
  assert.equal(detalle.d.ficha.id, idMoto); assert.equal(detalle.d.ficha.sesion.nombre, 'RAC');
  const otroDia = await b.pedir('motogp:resultados/motogp', '2026-10-31');
  assert.equal(otroDia.d.ficha.partidos.length, 4); assert.equal(b.peticiones.length, 6);
  const vacio = await b.pedir('motogp:resultados/motogp', '2026-11-02');
  assert.equal(vacio.d.estado, 'vacio'); assert.equal(b.peticiones.length, 6);
  const prueba = muestra('motogp-eventos')[1];
  assert.equal((await b.pedir('motogp:resultados/motogp', prueba.date_start)).d.estado, 'vacio');
  assert.ok(!/records|session_files|constructor|event_files/.test(JSON.stringify(detalle.d.ficha)));
});

test('Moto2 y Moto3: su categoría en la lista y en el detalle; MotoGP conserva sus ID', async () => {
  const categorias = muestra('motogp-categorias');
  assert.equal(leerIdMotor(idMoto).competicion, 'motogp');
  for (const [competicion, nombre] of [['moto2', 'Moto2'], ['moto3', 'Moto3']]) {
    const categoria = categorias.find(c => c.name === nombre + '™').id;
    assert.deepEqual(leerIdMotor(`motogp:resultados/${competicion}`), { proveedor: 'motogp', competicion, lista: true });
    const id = `motogp:sesion/${competicion}/2026/${evento.id}/${sesionMoto.id}`;
    assert.deepEqual(leerIdMotor(id), { proveedor: 'motogp', competicion, temporada: 2026, evento: evento.id, sesion: sesionMoto.id });
    const b = banco({ categoria });
    const { d } = await b.pedir(`motogp:resultados/${competicion}`, '2026-11-01');
    assert.equal(d.estado, 'ok'); assert.equal(d.ficha.competicion, competicion);
    assert.ok(d.ficha.partidos.length && d.ficha.partidos.every(p => p.id.startsWith(`motogp:sesion/${competicion}/2026/`)
      && p.categoria === nombre && p.competicion === competicion && p.referencias_agenda.every(r => r.proveedor === competicion)));
    const detalle = await b.pedir(id);
    assert.equal(detalle.d.estado, 'ok'); assert.equal(detalle.d.ficha.id, id); assert.equal(detalle.d.ficha.categoria, nombre);
  }
});

test('MotoGP: detalle frío 6 GET y un día sin GP 3 GET; sin clasificación conserva ficha', async () => {
  const b = banco(); await b.pedir(idMoto); assert.equal(b.peticiones.length, 6);
  const vacio = banco(); assert.equal((await vacio.pedir('motogp:resultados/motogp', '2026-11-02')).d.estado, 'vacio');
  assert.equal(vacio.peticiones.length, 3);
  const sinFilas = banco({ carreraMoto: () => Response.json({ classification: [] }) });
  const { d } = await sinFilas.pedir(idMoto); assert.equal(d.estado, 'ok'); assert.deepEqual(d.ficha.filas, []);
});

test('MotoGP: el GP en curso entra aunque no esté terminado; sin fecha abre su último día y › se cierra sin 2027', async () => {
  // Como podría pasar en temporada: isFinished=true aún no trae el GP del fin de semana.
  const b = banco({ eventos: terminados => terminados ? [] : muestra('motogp-eventos') });
  const { d } = await b.pedir('motogp:resultados/motogp', '2026-10-31');
  assert.equal(d.estado, 'ok'); assert.equal(d.ficha.partidos.length, 4);
  assert.deepEqual(b.peticiones.filter(u => u.pathname.endsWith('/events')).map(u => u.searchParams.get('isFinished')), ['true', 'false']);
  assert.deepEqual([d.ficha.anterior, d.ficha.siguiente], ['2026-10-30', '2026-11-01']);
  // Sin fecha, el 6/11: el domingo del GP con la nota. La temporada 2027 aún no existe.
  const sin = (await b.pedir('motogp:resultados/motogp')).d.ficha;
  assert.deepEqual([sin.fecha, sin.desplazada, sin.anterior, sin.siguiente, sin.partidos.length], ['2026-11-01', true, '2026-10-31', null, 2]);
  // Fuera de temporada la lista sin terminar está vacía y también se guarda.
  const fuera = banco();
  await fuera.pedir('motogp:resultados/motogp', '2026-10-31'); await fuera.pedir('motogp:resultados/motogp', '2026-11-01');
  assert.equal(fuera.peticiones.filter(u => u.searchParams.get('isFinished') === 'false').length, 1);
});

test('un fallo real de clasificación no se presenta como vacío ni se cachea como ficha', async () => {
  let llamadas = 0;
  const b = banco({ carreraMoto: () => ++llamadas === 1 ? new Response(null, { status: 503 }) : Response.json(muestra('motogp-carrera')) });
  const fallo = await b.pedir(idMoto); assert.equal(fallo.d.estado, 'no_disponible'); assert.equal(fallo.d.fuente, 'MotoGP');
  assert.equal((await b.pedir(idMoto)).d.estado, 'ok'); assert.equal(llamadas, 2);
});

test('presupuestos: OpenF1 queda por debajo de 30/min y MotoGP a una petición/segundo', async () => {
  let t = 0; const inicios = [];
  const presupuesto = crearPresupuesto({ ahora: () => t, dormir: async ms => { t += ms; } });
  for (let i = 0; i < 31; i++) await presupuesto('openf1', async () => { inicios.push(t); });
  assert.equal(inicios[30], 63000);
  for (const inicio of inicios) assert.ok(inicios.filter(t => t >= inicio && t < inicio + 60000).length <= 30);
  const moto = []; for (let i = 0; i < 3; i++) await presupuesto('motogp', async () => { moto.push(t); });
  assert.deepEqual(moto.map(t => t - moto[0]), [0, 1000, 2000]);
});

test('Euroliga y Open Library no comparten cola: seis pendientes de una no bloquean la otra', async () => {
  let t = 0, soltar; const espera = new Promise(r => { soltar = r; });
  const presupuesto = crearPresupuesto({ ahora: () => t, dormir: async ms => { t += ms; } });
  const pendientes = Array.from({ length: 6 }, () => presupuesto('euroliga', () => espera));
  assert.equal(await presupuesto('openlibrary', async () => 'libro'), 'libro');
  soltar(); await Promise.all(pendientes);
});

test('una sesión sin resultados no se guarda como vacío en la caché de origen', async () => {
  let vacio = true;
  const b = banco({ resultadoF1: () => vacio ? new Response(null, { status: 404 }) : null });
  assert.deepEqual((await b.pedir(idF1)).d.ficha.filas, []);
  const antes = b.peticiones.filter(u => u.pathname === '/v1/session_result').length;
  vacio = false;
  const d = (await b.pedir(idF1, undefined, 'gl')).d;
  assert.equal(b.peticiones.filter(u => u.pathname === '/v1/session_result').length, antes + 1);
  assert.equal(d.ficha.filas.length, 3);
});
