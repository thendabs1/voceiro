import { readFileSync } from 'node:fs';
import { runInNewContext, runInContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fechas from '../../shared/calendario/fechas.js';
import * as consulta from '../../shared/calendario/consulta.js';
import * as nombres from '../../shared/calendario/nombres.js';
import { parseQuery, tokenizeQuery, normalize } from '../../shared/parser.js';
import { indexar, sugerirMunicipios, provinciaDe } from '../../shared/tiempo/lugares.js';
import { ADMINISTRACION } from '../../shared/territorios/administracion.js';
import { traducir } from '../../front/idiomas/index.js';

// La capa de datos se prueba encendida también si se apagara el cliente.
import { COMPETICIONES } from '../../shared/consultas/competiciones.js';
import { destinoResultados } from '../../shared/consultas/registro.js';

const fuente = readFileSync(new URL('../../front/app/14-calendario.js', import.meta.url), 'utf8');
// «Hoy» lo fija cada prueba (c.hoy), no el reloj.
const codigo = fuente.replace(/^const CALENDARIO_ACTIVO = (true|false);$/m, 'const CALENDARIO_ACTIVO = true;')
  .replace(/^const calHoy = .*$/m, 'const calHoy = () => globalThis.hoy;');
assert.notEqual(codigo.match(/^const CALENDARIO_ACTIVO = true;$/m), null);
const BASES = { cf: { data: 'https://cf.test' }, deno: { data: 'https://deno.test' } };
const extremo = (fecha, hora = null) => ({ fecha, certeza_fecha: fecha ? 'confirmado' : 'desconocida',
  ...(hora ? { instante: `${fecha}T${hora}:00Z`, certeza_hora: 'confirmado' } : { certeza_hora: 'desconocida' }) });
const tarjeta = (id, dia, { hora = null, presentacion = 'cita', ...extra } = {}) => ({ id, clase: 'actividad', nombres: { es: id }, territorios: [],
  programacion: { valor: { modalidad: presentacion === 'prolongada' ? 'intervalo' : 'puntual',
    cuando: { inicio: extremo(dia || null, hora), fin: extremo(presentacion === 'prolongada' && dia ? fechas.sumarDiasCalendario(dia, 60) : null) } } },
  lugar: { nombre: 'Sala', municipio: 'Vigo' }, resultado_disponible: false, fuentes: ['galicia'], presentacion, dia, ...extra });
// Día del mes sin nada que enseñar: el único que se raya más allá de lo publicado.
const vaciarDia = (c, dia) => Object.assign(c.api.s.mes.dias.find(d => d.dia === dia), { chips: 0, citas: 0, programas: 0, en_curso: 0, competiciones: {}, muestras: [] });
const META = { version: 1, revision: 'r1', generado: '2026-10-25T06:00:00Z',
  horizonte: { desde: '2026-09-10', hasta: '2027-10-27' }, cobertura: [{ fuente: 'galicia', comprobado: '2026-10-25T05:00:00Z' }],
  colecciones: [{ coleccion: 'nba', calendario_completo: false }, { coleccion: 'f1', calendario_completo: true }] };
const CONCEPTOS = { cultura: { nombres: { es: 'Cultura' }, padres: [] }, teatro: { nombres: { es: 'Teatro' }, padres: ['cultura'] },
  deportes: { nombres: { es: 'Deportes' }, padres: [] }, tenis: { nombres: { es: 'Tenis' }, padres: ['deportes'] },
  ajedrez: { nombres: { es: 'Ajedrez' }, padres: ['deportes'] },
  economia: { nombres: { es: 'Economía' }, padres: [] } };
const esperar = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };

// API simulada: cada día, 26 citas (la primera a las 17:00, concierto gratis) y
// 4 en curso, de cultura; el 27, además un GP en curso (deportes). Listas
// paginadas por un cursor que es el desplazamiento.
function api(u){
  const p = u.searchParams, ruta = u.pathname;
  if (ruta === '/calendario/catalogo') return { ...META, catalogo: { conceptos: CONCEPTOS }, fuentes: { galicia: { nombre: 'Galicia' } },
    ...(p.get('disponibilidad') ? { disponibilidad: { territorio: p.get('territorio') || null, temas: { teatro: 12, tenis: 2 }, raices: { cultura: 15, deportes: 2 },
      sin_subcategoria: { cultura: 3 }, circuitos: { f1: 23, nba: 113 } } } : {}) };
  if (ruta === '/calendario/resumen') {
    const dias = [], n = Number(p.get('muestras') ?? 2);
    for (let d = p.get('desde'); d < p.get('hasta'); d = fechas.sumarDiasCalendario(d, 1)) {
      const categorias = { cultura: { citas: 25, programas: 1, en_curso: 4 } }, competiciones = { wta: { citas: 0, programas: 0, en_curso: 2 } };
      if (d === '2026-10-27'){
        categorias.deportes = { citas: 0, programas: 0, en_curso: 1 };
        Object.assign(competiciones, { nba: { citas: 13, programas: 0, en_curso: 0 }, f1: { citas: 0, programas: 1, en_curso: 0 }, atp: { citas: 1, programas: 0, en_curso: 0 } });
      }
      dias.push({ dia: d, cantidad: 30, citas: 25, programas: 1, en_curso: 4, categorias, competiciones, chips: 26, muestras: [
        tarjeta('A' + d, d, { hora: '17:00', formatos: ['concierto'], precio: 'gratis', categoria: 'cultura' }), tarjeta('B' + d, d), tarjeta('C' + d, d)].slice(0, n) });
    }
    return { ...META, dias, ...(p.get('barras') ? { barras: [{ ...tarjeta('GP de México', '2026-10-30', { presentacion: 'programa', competiciones: ['f1'], categoria: 'deportes' }),
      programacion: { valor: { modalidad: 'puntual', cuando: { inicio: extremo('2026-10-30'), fin: extremo('2026-11-01') } } },
      desde: '2026-10-30', hasta: '2026-11-02' }] } : {}) };
  }
  if (ruta.startsWith('/calendario/eventos/')) return { ...META, entidades: {}, evento: { ...tarjeta(decodeURIComponent(ruta.slice(20)), '2026-10-25'),
    lugar: { valor: { nombre: 'Circuito', municipio_literal: 'Jerez' }, conflicto: false },
    participaciones: [], enlaces: [], fuentes: [{ fuente: 'galicia', url: 'https://galicia.test/1' }],
    programa: [tarjeta('Libres 1', '2026-10-24'), tarjeta('Carrera', '2026-10-26')] } };
  const dia = p.get('desde');
  if (p.get('circuitos')) return { ...META, siguiente: null, eventos: [
    tarjeta('GP de México', '2026-10-30', { presentacion: 'programa', competiciones: ['f1'] }),
    ...Array.from({ length: 6 }, (_, i) => tarjeta('Torneo ' + i, '2026-10-0' + (i + 1), { presentacion: 'prolongada', competiciones: ['wta'] }))] };
  const todos = p.get('pendientes') === '1' ? Array.from({ length: 26 }, (_, i) => tarjeta('Pendiente ' + i, ''))
    : p.get('presentacion') === 'prolongada' ? Array.from({ length: 4 }, (_, i) => tarjeta(`Expo ${i} ${dia}`, dia, { presentacion: 'prolongada' }))
    : Array.from({ length: 26 }, (_, i) => tarjeta(`Cita ${String(i).padStart(2, '0')} ${dia}`, dia, i < 20 ? { hora: `${String(8 + (i >> 1)).padStart(2, '0')}:00` } : {}));
  const desde = Number(p.get('cursor') || 0), limite = Number(p.get('limite'));
  return { ...META, eventos: todos.slice(desde, desde + limite), siguiente: desde + limite < todos.length ? String(desde + limite) : null };
}
function contexto({ intl = Intl, responder = api, sitios = [{ nombre: 'Vigo', lugar: { ine: '36057' } }], almacen = {}, guardarFalla = false } = {}){
  const listeners = {}, pedidas = [], sugerencias = {}, buscar = { value: '', addEventListener(){} }, aplicadas = [], temporizadores = [];
  const panel = { addEventListener: (tipo, fn) => { listeners[tipo] = fn; }, querySelector: () => null, querySelectorAll: () => [] };
  const dialogo = { innerHTML: '', open: false, showModal(){ this.open = true; }, setAttribute(){}, removeAttribute(){},
    addEventListener(){}, querySelector: () => ({ focus(){} }) };
  const fetch = async (url, opciones = {}) => {
    const u = new URL(url);
    u.cache = opciones.cache;
    pedidas.push(u);
    const r = await responder(u);
    // Como fetch: una petición cortada no entrega su respuesta.
    if (opciones.signal?.aborted) throw new DOMException('Cortada', 'AbortError');
    return r instanceof Response ? r : Response.json(r);
  };
  const c = { ...fechas, ...consulta, ...nombres, COMPETICIONES, destinoResultados, accionesCompeticion: () => [], conPaso: fn => fn(), pintarCabeceraCompeticion(){}, pulsarBotonDeportes(){}, parseQuery, tokenizeQuery, normalize, sugerirMunicipios, provinciaDe, ADMINISTRACION,
    Intl: intl, ACCES: { lang: 'es' }, t: (k, v) => traducir('es', k, v), fetch, URL, URLSearchParams, AbortController, AbortSignal,
    setTimeout: fn => { temporizadores.push(fn); return 0; }, clearTimeout(){}, requestAnimationFrame(){}, cerrarEstadisticas(){}, pintarIconosDeportes(){}, cerrarAjustes(){ c.ajustesCerrados = true; }, window: { scrollY: 0, scrollTo(){} },
    DATA_BASE: BASES.cf.data, BACKENDS: BASES, sitiosTiempo: () => sitios, toast(){},
    localStorage: { getItem: k => almacen[k] ?? null, setItem: (k, v) => { if (guardarFalla) throw new Error('lleno'); almacen[k] = String(v); } },
    TIEMPO: { indice: indexar([['Vigo', '36057', 293652], ['Vilagarcía de Arousa', '36060', 37479]]) }, municipiosTiempo: async () => {},
    escapeHtml: s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    partirConsulta: raw => ({ antes: raw, consulta: '' }), aplicarFiltros: () => aplicadas.push(buscar.value),
    document: { activeElement: null, getElementById: id => id === 'calendario-panel' ? panel : id === 'cal-evento-dialogo' ? dialogo : id === 'buscar' ? buscar
      : id.startsWith('cal-sug-') ? (sugerencias[id] ??= { innerHTML: '' }) : { addEventListener(){}, setAttribute(){}, focus(){} } },
  };
  runInNewContext(codigo + `\nthis.api = { s: CALENDARIO, calPartidosEnMes, calCompeticionesPedidas, calCuentas, calContenido, calChips, calChipsDeportes, calTituloPeriodo, calMarcasHtml, calDonde, calAsistente, wireCalendario, abrirCalendario,
    calCancelarAsistente, cerrarCalendario, actualizarConsultaCalendario, calOtraPublicacion }; pintarCalendario = () => {};`, c);
  c.api.wireCalendario();
  c.api.s.zona = 'Europe/Madrid';
  c.hoy = '2026-10-25';
  c.temporizadores = temporizadores;
  c.almacen = almacen; c.panel = panel; c.pedidas = pedidas; c.dialogo = dialogo; c.sugerencias = sugerencias; c.buscar = buscar; c.aplicadas = aplicadas;
  c.ultima = () => pedidas.at(-1);
  c.resumen = () => pedidas.findLast(u => u.pathname === '/calendario/resumen').searchParams;
  c.click = async (cal, valor = '', extra = {}) => {
    listeners.click({ target: { closest: () => ({ dataset: { cal, valor, ...extra } }) } }); await esperar();
  };
  c.listeners = listeners;
  c.escribir = async (id, value) => { listeners.input({ target: { id, value } }); await esperar(); };
  c.marcar = async (name, value, checked = true, nombre = '') => { listeners.change({ target: { name, value, checked, id: '', dataset: { nombre } } }); await esperar(); };
  c.abrir = async () => { c.api.s.fecha = c.hoy; c.api.abrirCalendario(); await esperar(); };
  c.deportes = async () => { c.api.s.fecha = c.hoy; c.api.abrirCalendario(null, 'deportes'); await esperar(); };
  return c;
}

test('Liga F aparece entre las competiciones de fútbol y se puede seguir y consultar', async () => {
  const c = contexto();
  await c.deportes();
  await c.click('deporte', 'futbol');
  const chips = c.api.calChipsDeportes();
  // La marca solo acompaña si no se lee ya en el nombre.
  assert.match(chips, /data-cal="capa" data-valor="primera"[^>]*><b class="cal-chip-marca">1ª<\/b> /);
  assert.match(chips, /data-cal="capa" data-valor="liga-f"[^>]*>Liga F</);
  assert.match(chips, /data-cal="capa" data-valor="copa-del-rey"[^>]*>Copa del Rey</);
  // La ★ no va en la tira: sale en las acciones al ver la competición sola.
  assert.doesNotMatch(chips, /data-cal="seguir"/);
  await c.click('solo', 'liga-f');
  assert.equal(c.resumen().get('q'), 'deporte:liga-f');
  assert.match(runInContext('calEnlacesDeportes()', c), /data-cal="seguir" data-valor="liga-f" class="cal-seguir" aria-pressed="false" aria-label="Seguir Liga F">☆ Seguir</);
  await c.click('seguir', 'liga-f');
  assert.ok(c.almacen['voceiro-calendario-preferencias-v1'].includes('liga-f'));
});
const cantidad = html => (html.match(/class="cal-cita"/g) || []).length;
const secciones = html => (html.match(/<section class="cal-dia[^"]*"/g) || []).length;

test('el rango mostrado descuenta la medianoche y el día civil exclusivos', () => {
  const c = contexto();
  for (const fin of [extremo('2026-11-04'), extremo('2026-11-04', '00:00')]){
    c.evento = { programacion: { valor: { cuando: { inicio: extremo('2026-11-02'), fin, fin_exclusivo: true } } } };
    c.api.s.zona = 'UTC';
    assert.equal(runInContext('calRango(evento)', c), '2 nov–3 nov');
    c.evento.programacion.valor.cuando.fin_exclusivo = false;
    assert.equal(runInContext('calRango(evento)', c), '2 nov–4 nov');
  }
});

test('la lista pide una semana desde hoy con tres muestras; un día abre sus citas de 20 en 20', async () => {
  const c = contexto();
  await c.abrir();
  assert.deepEqual(c.pedidas.map(u => u.pathname), ['/calendario/catalogo', '/calendario/resumen']);
  const p = c.ultima().searchParams;
  assert.deepEqual([p.get('desde'), p.get('hasta'), p.get('muestras'), p.get('zona')], ['2026-10-25', '2026-11-01', '3', 'Europe/Madrid']);
  let html = c.api.calContenido();
  assert.equal(secciones(html), 7);
  assert.equal(cantidad(html), 21);
  assert.match(html, /Hoy · domingo, 25 oct[\s\S]*?26 citas/);
  // Tarjeta: hora en su columna, lugar y tipo de plan con precio; sin hora, bajo su rótulo.
  assert.match(html, /<span class="cal-hora">18:00<\/span>[\s\S]*?Sala · Vigo[\s\S]*?<p class="cal-plan">Concierto · Gratis<\/p>/);
  assert.match(html, /<p class="cal-sin-hora">Sin hora confirmada<\/p>/);
  // La agenda no pide barras: solo las tienen las competiciones, que van en Deportes.
  assert.equal(p.get('barras'), null);
  assert.doesNotMatch(html, /cal-todo-dia/);
  // Abrir un día pide sus chips (los mismos que cuenta y muestra), no los eventos padre.
  await c.click('ver-dia', '2026-10-26');
  let q = c.ultima().searchParams;
  assert.deepEqual([c.ultima().pathname, q.get('desde'), q.get('hasta'), q.get('chips'), q.get('limite')],
    ['/calendario/eventos', '2026-10-26', '2026-10-27', '1', '20']);
  await c.click('mas-dia', '2026-10-26');
  assert.equal(c.ultima().searchParams.get('cursor'), '20');
  html = c.api.calContenido();
  assert.equal(new Set(html.match(/data-valor="2026-10-26~~Cita \d+ 2026-10-26"/g)).size, 26);
  assert.doesNotMatch(html, /data-cal="mas-dia"/);
  await c.click('ocultar-dia', '2026-10-26');
  assert.match(c.api.calContenido(), /data-cal="ver-dia" data-valor="2026-10-26"/);
  // Una categoría rehace el resumen y cierra las listas abiertas.
  await c.click('categoria', 'cultura');
  q = c.ultima().searchParams;
  assert.deepEqual([c.ultima().pathname, q.get('temas')], ['/calendario/resumen', 'cultura']);
  assert.equal(c.api.s.dias.size, 0);
  // Repetir la misma consulta no vuelve a pedirla.
  const antes = c.pedidas.length;
  c.api.abrirCalendario(); await c.click('categoria', 'cultura');
  assert.equal(c.pedidas.length, antes);
  // Más días: la semana siguiente, hasta cuatro.
  await c.click('mas-semanas');
  assert.deepEqual([c.resumen().get('desde'), c.resumen().get('hasta')], ['2026-10-25', '2026-11-08']);
  assert.equal(secciones(c.api.calContenido()), 14);
});

test('una muestra de chip usa su hora del día y lleva encima su GP', async () => {
  const c = contexto({ responder: u => u.pathname === '/calendario/resumen' ? { ...META, dias: [{ dia: '2026-10-25', citas: 0, programas: 1, en_curso: 0,
    categorias: {}, competiciones: {}, chips: 1, muestras: [tarjeta('gp', '2026-10-23', { presentacion: 'cita', tiene_programa: true,
      hora_muestra: '20:00', nombres: { es: 'Carrera' }, padre: { es: 'GP de México' } })] }] } : api(u) });
  await c.abrir();
  assert.match(c.api.calContenido(), /<span class="cal-hora">20:00<\/span>[\s\S]*?cal-padre">GP de México<\/p>[\s\S]*?>Carrera<\/button>/);
});

test('En cartel: un bloque de todo el período, plegado; al abrirlo pide lo prolongado de esos días', async () => {
  const c = contexto({ responder: u => u.searchParams.get('presentacion') === 'prolongada' ? { ...META, siguiente: null, eventos: [
    tarjeta('Expo A', '2026-10-25', { presentacion: 'prolongada' }), tarjeta('Expo B', '2026-10-27', { presentacion: 'prolongada' })] } : api(u) });
  await c.abrir();
  const clave = '2026-10-25~2026-11-01';
  let html = c.api.calContenido();
  assert.match(html, new RegExp(`data-cal="curso" data-valor="${clave}" aria-expanded="false">▸ En cartel estos días`));
  assert.equal((html.match(/class="cal-en-curso"/g) || []).length, 1);
  await c.click('curso', clave);
  const q = c.ultima().searchParams;
  assert.deepEqual([q.get('presentacion'), q.get('desde'), q.get('hasta'), q.get('revision')], ['prolongada', '2026-10-25', '2026-11-01', 'r1']);
  html = c.api.calContenido();
  // Lo que abre después del primer día lleva su día de apertura.
  assert.match(html, /aria-expanded="true"[\s\S]*Expo A[\s\S]*Abre el mar[\s\S]*Expo B/);
  assert.doesNotMatch(html.slice(0, html.indexOf('Expo A')), /Abre el/);
  const antes = c.pedidas.length;
  await c.click('curso', clave);
  await c.click('curso', clave);
  assert.equal(c.pedidas.length, antes, 'cerrar y volver a abrir no repite la petición');
  // Un solo día (Hoy): su cuenta.
  await c.click('rango', 'hoy', { dia: '2026-10-25' });
  assert.match(c.api.calContenido(), /data-valor="2026-10-25~2026-10-26" aria-expanded="false">▸ En cartel · 4/);
});

test('sin citas pero con algo en cartel a mitad de semana, la lista no dice que esté vacía (F04)', async () => {
  const c = contexto({ responder: u => u.pathname === '/calendario/resumen' ? { ...META, dias: Array.from({ length: 7 }, (_, i) => ({
    dia: fechas.sumarDiasCalendario('2026-10-25', i), citas: 0, programas: 0, en_curso: i === 1 ? 1 : 0, categorias: {}, competiciones: {}, chips: 0, muestras: [] })) } : api(u) });
  await c.abrir();
  const html = c.api.calContenido();
  assert.match(html, /En cartel estos días/);
  assert.match(html, /mira lo que está en cartel/);
});

test('si la publicación cambia entre páginas, se rehacen cuentas y listas: nada de mezclar lecturas (F03)', async () => {
  const c = contexto({ responder: u => u.searchParams.get('cursor')
    ? Response.json({ error: 'La publicación cambió' }, { status: 409 }) : api(u) });
  await c.abrir();
  await c.click('ver-dia', '2026-10-25');
  // Las listas piden con la revisión del resumen que se ve.
  assert.equal(c.ultima().searchParams.get('revision'), 'r1');
  await c.click('mas-dia', '2026-10-25');
  assert.deepEqual(c.pedidas.slice(-3).map(u => u.pathname), ['/calendario/eventos', '/calendario/catalogo', '/calendario/resumen']);
  assert.deepEqual([c.api.s.dias.size, c.api.s.error], [0, '']);
});

// Como el worker: otra revisión da 409 con la vigente; el catálogo pedido sin
// revisión sale de la caché del navegador con r1.
function publicador(){
  const p = { actual: { revision: 'r1', generado: '2026-10-25T06:00:00Z' }, fallos: {} };
  p.publicar = revision => { p.actual = { revision, generado: '2026-10-26T06:00:00Z' }; };
  p.responder = u => {
    // fallos[ruta?revisión] = [código, veces]: un 5xx se reintenta en el otro backend.
    const pedida = u.searchParams.get('revision'), fallo = p.fallos[u.pathname + '?' + pedida];
    if (fallo && fallo[1]-- > 0) return Response.json({ error: 'caído' }, { status: fallo[0] });
    if (u.pathname === '/calendario/catalogo' && !pedida && !u.searchParams.get('disponibilidad'))
      return { ...api(u), revision: 'r1', generado: '2026-10-25T06:00:00Z' };
    if (pedida && pedida !== p.actual.revision) return Response.json({ error: 'cambió', revision: p.actual.revision }, { status: 409 });
    const d = api(u);
    return d instanceof Response ? d : { ...d, ...p.actual };
  };
  return p;
}
const catalogosDe = c => c.pedidas.filter(u => u.pathname === '/calendario/catalogo' && !u.searchParams.get('disponibilidad'))
  .map(u => u.searchParams.get('revision'));

test('todas las peticiones llevan la revisión del catálogo; otra publicación recarga por la vigente, sin bucles por la caché', async () => {
  // Codex (3/11/2026): deducir la revisión de respuestas cacheadas recargaba en bucle hasta un 429.
  const p = publicador(), c = contexto({ responder: p.responder });
  await c.abrir();
  await c.click('ver-dia', '2026-10-25');
  assert.equal(c.api.s.dias.size, 1);
  assert.ok(c.pedidas.filter(u => u.pathname !== '/calendario/catalogo').every(u => u.searchParams.get('revision') === 'r1'));
  // Se publica r2: el mes, con r1, recibe 409 y la vigente.
  p.publicar('r2');
  const antes = c.pedidas.length;
  await c.click('mes'); await esperar();
  assert.deepEqual(catalogosDe(c), [null, 'r2'], 'una sola recarga, con el catálogo de la vigente');
  assert.deepEqual([c.api.s.meta.revision, c.api.s.dias.size, c.api.s.error, c.api.s.cargando], ['r2', 0, '', false]);
  assert.ok(c.pedidas.slice(antes).some(u => u.pathname === '/calendario/resumen' && u.searchParams.get('revision') === 'r2'));
  assert.ok(c.pedidas.length - antes < 10, 'sin bucle');
  // Un 409 tardío de una petición con r1 no recarga ni deja nada a medias.
  c.api.calOtraPublicacion({ status: 409, pedida: 'r1', vigente: 'r3' });
  await esperar();
  assert.deepEqual([catalogosDe(c).length, c.api.s.cargando], [2, false]);
});

test('una recarga fallida no bloquea la siguiente', async () => {
  const p = publicador(), c = contexto({ responder: p.responder });
  await c.abrir();
  p.publicar('r2');
  p.fallos['/calendario/catalogo?r2'] = [503, 2];  // Los dos backends.
  await c.click('mes'); await esperar();
  assert.equal(c.api.s.error, 'calError');
  await c.click('mes'); await c.click('mes'); await esperar();
  // r2 falla en los dos backends; la siguiente acción vuelve a recargar.
  assert.deepEqual([catalogosDe(c), c.api.s.meta.revision, c.api.s.error], [[null, 'r2', 'r2', 'r2'], 'r2', '']);
});

test('una recarga cortada por otro filtro no bloquea la siguiente', async () => {
  // Codex (3/11/2026): el aborto salía antes de limpiar la recarga en curso.
  const p = publicador();
  let soltar = null;
  const c = contexto({ responder: u => u.pathname === '/calendario/catalogo' && u.searchParams.get('revision') === 'r2' && !soltar
    ? new Promise(r => { soltar = () => r(p.responder(u)); }) : p.responder(u) });
  await c.abrir();
  p.publicar('r2');
  c.api.calOtraPublicacion({ status: 409, pedida: 'r1', vigente: 'r2' });
  await esperar();
  await c.click('dia', '2026-11-03');  // Otra ventana: corta la recarga.
  soltar(); await esperar();
  await c.click('mes'); await esperar();
  assert.deepEqual([catalogosDe(c), c.api.s.meta.revision, c.api.s.error], [[null, 'r2', 'r2'], 'r2', '']);
});

test('una ficha tardía de otra publicación no hace retroceder la revisión', async () => {
  // Codex (3/11/2026): calAnotar adoptaba la revisión de cualquier respuesta.
  const p = publicador();
  let soltar = null;
  const c = contexto({ responder: u => u.pathname.startsWith('/calendario/eventos/') && !soltar
    ? new Promise(r => { soltar = () => r({ ...api(u), revision: 'r1', evento: tarjeta('Tarde', '2026-10-25') }); }) : p.responder(u) });
  await c.abrir();
  const ficha = c.click('evento', 'Tarde');
  await esperar();
  p.publicar('r2');
  await c.click('mes'); await esperar();
  assert.equal(c.api.s.meta.revision, 'r2');
  soltar(); await ficha; await esperar();
  assert.equal(c.api.s.meta.revision, 'r2');
  assert.match(c.dialogo.innerHTML, /cal-aviso/);
});

test('el asistente que pide antes del primer catálogo no se queda cargando ante un 409', async () => {
  // Codex (3/11/2026): sin revisión pedida, el 409 se descartaba y no había reintento.
  let soltar = null;
  const c = contexto({ responder: u => {
    if (u.searchParams.get('disponibilidad')) return Response.json({ error: 'cambió', revision: 'r2' }, { status: 409 });
    if (u.pathname === '/calendario/catalogo' && !soltar) return new Promise(r => { soltar = () => r(api(u)); });
    return api(u);
  } });
  c.api.s.fecha = c.hoy; c.api.abrirCalendario(); await esperar();
  assert.equal(c.api.s.meta, null);
  await c.click('asistente', '0');
  await c.marcar('cal-as-sitio', '', true);
  await c.click('as-siguiente'); await esperar();
  const a = c.api.s.asistente;
  assert.equal(c.pedidas.filter(u => u.searchParams.get('disponibilidad')).at(-1).searchParams.get('revision'), null);
  assert.deepEqual([a.error, a.clave], [c.t('calError'), null]);
  soltar(); await esperar();
});

test('Escape sale del asistente como Cancelar: aborta lo pedido y devuelve el foco', async () => {
  const eventos = readFileSync(new URL('../../front/app/27-eventos.js', import.meta.url), 'utf8');
  assert.match(eventos, /if \(CALENDARIO\.asistente\)\{ calCancelarAsistente\(\); return; \}/);
  for (const salir of [c => c.click('as-cancelar'), c => c.api.calCancelarAsistente()]){
    const c = contexto();
    await c.abrir();
    await c.click('asistente', '0');
    const controller = new AbortController();
    let enfocado = false;
    c.api.s.asistente.controller = controller;
    c.panel.querySelector = sel => sel === '[data-cal="asistente"]' ? { focus(){ enfocado = true; } } : null;
    await salir(c);
    assert.deepEqual([controller.signal.aborted, c.api.s.asistente, enfocado], [true, null, true]);
  }
});

test('el asistente vuelve a pedir la disponibilidad con la publicación nueva', async () => {
  const p = publicador(), c = contexto({ responder: p.responder });
  await c.abrir();
  await c.click('asistente', '0');
  p.publicar('r2');
  await c.marcar('cal-as-sitio', '', true);
  await c.click('as-siguiente'); await esperar();
  const a = c.api.s.asistente;
  assert.deepEqual([c.api.s.meta.revision, a.error, Boolean(a.disp)], ['r2', '', true]);
  assert.equal(c.pedidas.filter(u => u.searchParams.get('disponibilidad')).at(-1).searchParams.get('revision'), 'r2');
});

test('un 409 sin la vigente (worker anterior) recarga una vez sin caché y después avisa', async () => {
  let fallar = false;
  const c = contexto({ responder: u => fallar && u.pathname === '/calendario/resumen'
    ? Response.json({ error: 'cambió' }, { status: 409 }) : api(u) });
  await c.abrir();
  fallar = true;
  await c.click('renovar'); await esperar();
  const catalogos = c.pedidas.filter(u => u.pathname === '/calendario/catalogo');
  assert.deepEqual(catalogos.slice(-2).map(u => u.cache), ['reload', 'reload']);
  // Abrir, «Actualizar», una recarga que sigue con la misma revisión y otra que ya avisa.
  assert.equal(catalogos.length, 4);
  assert.equal(c.api.s.error, 'calError');
});

test('tira: la semana con puntos por categoría y el pasado atenuado; se despliega en mes', async () => {
  const c = contexto();
  c.hoy = '2026-10-27';
  await c.abrir();
  let html = c.api.calContenido();
  // Lunes 26 ya pasó y no tiene cuentas; el 27 (hoy) lleva cultura y el GP (deportes, en curso).
  assert.match(html, /class="cal-celda cal-pasado" data-cal="dia" data-valor="2026-10-26"\s+aria-pressed="false"/);
  assert.match(html, /data-valor="2026-10-27"\s+aria-pressed="true" aria-current="date" aria-label="martes, 27 de octubre: 26 citas · 4 en curso · Cultura, Deportes">[\s\S]*?cal-cat-cultura[\s\S]*?cal-cat-deportes/);
  // Lo prolongado de cultura no pinta punto por sí solo; el de deportes sí.
  assert.doesNotMatch(html.match(/data-valor="2026-10-28"[\s\S]*?<\/button>/)[0], /cal-cat-deportes/);
  assert.equal((html.match(/data-cal="dia"/g) || []).length, 7);
  // Desplegado, cuatro semanas desde la de hoy (sin resultados, lo pasado no
  // aporta; caben en una ventana baja): sin días «de otro mes», y el 1 lleva el suyo.
  await c.click('mes');
  assert.deepEqual([c.resumen().get('desde'), c.resumen().get('hasta'), c.resumen().get('muestras')], ['2026-10-26', '2026-11-23', '0']);
  html = c.api.calContenido();
  assert.equal((html.match(/data-cal="dia"/g) || []).length, 28);
  assert.match(html, /title="lunes"/);
  assert.match(c.api.s.navEnBarra, /data-cal="mes"[^>]*>oct – nov 2026 ▴/);
  assert.match(html, /data-valor="2026-11-01"[\s\S]*?<span class="cal-num">1 nov<\/span>/);
  assert.doesNotMatch(html, /cal-otro-mes/);
  // ‹ › van de cuatro en cuatro semanas, sin huecos: su lunes, u hoy si cae en ellas.
  await c.click('anterior');
  assert.deepEqual([c.api.s.fecha, c.resumen().get('desde'), c.resumen().get('hasta')], ['2026-09-28', '2026-09-28', '2026-10-05']);
  await c.click('siguiente');
  assert.equal(c.api.s.fecha, '2026-10-27');
  c.api.calContenido();
  assert.match(c.api.s.navEnBarra, /data-cal="mes"[^>]*>oct – nov 2026 ▴/);
  await c.click('siguiente');
  assert.deepEqual([c.api.s.fecha, c.resumen().get('desde'), c.resumen().get('hasta')], ['2026-11-23', '2026-11-23', '2026-11-30']);
  c.api.calContenido();
  assert.match(c.api.s.navEnBarra, /data-cal="mes"[^>]*>nov – dic 2026 ▴/);
  assert.doesNotMatch(c.api.calContenido(), /cal-otro-mes/);
  await c.click('anterior');
  // Tocar un día lo elige, pliega el mes y la lista empieza en él.
  await c.click('dia', '2026-10-30');
  assert.deepEqual([c.api.s.fecha, c.api.s.mesAbierto, c.resumen().get('desde')], ['2026-10-30', false, '2026-10-30']);
  // Semanas vecinas: su lunes, u hoy si cae en ellas.
  await c.click('siguiente');
  assert.equal(c.api.s.fecha, '2026-11-02');
  await c.click('anterior');
  assert.equal(c.api.s.fecha, '2026-10-27');
});

test('atajos de fecha: hoy, mañana y el finde enseñan solo sus días', async () => {
  const c = contexto();
  c.hoy = '2026-10-22';   // jueves
  await c.abrir();
  assert.match(c.api.calContenido(), /class="cal-tira"/);
  await c.click('rango', 'manana', { dia: '2026-10-23' });
  assert.deepEqual([c.api.s.fecha, secciones(c.api.calContenido())], ['2026-10-23', 1]);
  // Directos a la lista: sin la semana, con ‹ mes › en la barra.
  assert.doesNotMatch(c.api.calContenido(), /class="cal-tira"/);
  assert.match(c.api.s.navEnBarra, /data-cal="mes"[^>]*aria-expanded="false"/);
  await c.click('rango', 'finde');
  assert.equal(c.api.s.fecha, '2026-10-24');
  assert.deepEqual(c.api.calContenido().match(/id="cal-dia-[\d-]+"/g), ['id="cal-dia-2026-10-24"', 'id="cal-dia-2026-10-25"']);
  // El mes abierto a mano se ve; otro atajo lo pliega.
  await c.click('mes');
  assert.match(c.api.calContenido(), /class="cal-tira"/);
  await c.click('rango', 'hoy', { dia: '2026-10-22' });
  assert.deepEqual([c.api.s.mesAbierto, c.api.s.rango], [false, 'hoy']);
  assert.doesNotMatch(c.api.calContenido(), /class="cal-tira"/);
  // Pulsar otra vez el atajo activo vuelve a hoy sin atajo, con su semana.
  await c.click('rango', 'hoy', { dia: '2026-10-22' });
  assert.deepEqual([c.api.s.fecha, c.api.s.rango], ['2026-10-22', '']);
  assert.match(c.api.calContenido(), /class="cal-tira"/);
});

test('chips: Todo, categorías con su segunda fila, deporte local y Gratis', async () => {
  const c = contexto();
  await c.abrir();
  let chips = c.api.calChips();
  assert.match(chips, /data-valor="" class="" aria-pressed="true">Todo/);
  assert.match(chips, /data-valor="cultura" class="cal-cat cal-cat-cultura" aria-pressed="false">Cultura/);
  assert.doesNotMatch(chips, /Economía|cal-subchips/);
  await c.click('categoria', 'cultura');
  assert.match(c.api.calChips(), /cal-subchips[\s\S]*data-valor="teatro"/);
  await c.click('tema', 'teatro');
  assert.equal(c.resumen().get('temas'), 'teatro');
  await c.click('tema', 'teatro');
  assert.equal(c.resumen().get('temas'), 'cultura');
  // En la agenda, «Deportes» es el deporte del sitio, con sus subcategorías; las competiciones tienen su vista.
  assert.match(c.api.calChips(), /data-valor="deportes" class="cal-cat cal-cat-deportes" aria-pressed="false">Deporte local/);
  await c.click('categoria', 'deportes');
  // Solo las subcategorías con algo en el sitio: sin ajedrez.
  assert.match(c.api.calChips(), /cal-subchips[\s\S]*data-valor="tenis"/);
  assert.doesNotMatch(c.api.calChips(), /data-valor="ajedrez"/);
  assert.deepEqual([c.resumen().get('temas'), c.resumen().get('q'), c.resumen().get('barras')], ['deportes', null, null]);
  assert.equal(c.api.s.capas, null);
  await c.click('gratis');
  assert.equal(c.resumen().get('precio'), 'gratis');
  await c.click('categoria', '');
  assert.deepEqual([c.resumen().get('temas'), c.resumen().get('q'), c.resumen().get('precio')], [null, null, 'gratis']);
});

test('Deportes abre el mes con marcas por competición y «Este mes en deportes»', async () => {
  const c = contexto();
  c.hoy = '2026-10-26';
  await c.deportes();
  assert.equal(c.api.s.mesAbierto, true);
  // «Próximas semanas en deportes» va plegado y no se pide hasta abrirlo.
  assert.equal(c.pedidas.some(u => u.searchParams.get('circuitos')), false);
  assert.match(c.api.calContenido(), /data-cal="temporada"[^>]*aria-expanded="false">▸ Próximas semanas en deportes/);
  await c.click('temporada');
  const temporada = c.pedidas.findLast(u => u.searchParams.get('circuitos'));
  assert.deepEqual([temporada.searchParams.get('desde'), temporada.searchParams.get('hasta'), temporada.searchParams.get('presentacion')],
    ['2026-10-26', '2026-11-23', 'prolongada,programa']);
  const html = c.api.calContenido();
  // El 27: F1 primero, NBA con sus partidos, ATP y WTA, todas sin «+N» y con el color de su deporte. Sin puntos ni leyenda.
  const celda = html.match(/data-valor="2026-10-27"[\s\S]*?<\/button>/)[0];
  assert.match(celda, /aria-label="martes, 27 de octubre: [^"]*F1, NBA · 13 partidos, ATP · 1 partido, WTA"/);
  assert.match(celda, /<span class="cal-marca cal-dep cal-dep-motor"[^>]*>F1<\/span><span class="cal-marca cal-dep cal-dep-baloncesto"[^>]*>NBA 13<\/span><span class="cal-marca cal-dep cal-dep-tenis"[^>]*>ATP<\/span><span class="cal-marca cal-dep cal-dep-tenis"[^>]*>WTA<\/span>/);
  assert.doesNotMatch(celda, /cal-marcas-mas/);
  // Pasadas cinco, el «+N» que el CSS solo enseña en móvil.
  const seis = ['f1', 'motogp', 'primera', 'segunda', 'nba', 'atp'].map(x => ({ c: x, texto: x, nombre: x }));
  assert.match(c.api.calMarcasHtml(seis), /<span class="cal-marcas-mas">\+1<\/span>/);
  // Sin la leyenda de puntos de la agenda (la de siglas es otra).
  assert.doesNotMatch(html, /<p class="cal-leyenda">/);
  // El bloque: partidos por liga, programación parcial y los torneos (cuatro y «y 2 más»).
  assert.match(html, /aria-expanded="true">▾ Próximas semanas en deportes/);
  assert.match(html, /data-valor="f1"[^>]*>F1<\/button>[\s\S]*?GP de México/);
  assert.match(html, /data-valor="nba"[^>]*>NBA<\/button>\s*<span class="cal-nota">13 partidos<\/span><span class="cal-nota">· programación parcial/);
  assert.match(html, /Torneo 3[\s\S]*y 2 más/);
  // Tocar una competición del bloque deja solo su capa.
  await c.click('solo', 'nba');
  assert.equal(c.resumen().get('q'), 'deporte:nba');
  // Con una competición el bloque repetiría la rejilla: no se pinta.
  assert.doesNotMatch(c.api.calContenido(), /cal-temporada/);
  await c.click('capas-todas');
  // Las cuatro semanas siguientes: el bloque sigue abierto y pide esas semanas.
  await c.click('siguiente');
  const otro = c.pedidas.findLast(u => u.searchParams.get('circuitos')).searchParams;
  assert.deepEqual([c.api.s.fecha, otro.get('desde'), otro.get('hasta')], ['2026-11-23', '2026-11-23', '2026-12-21']);
  assert.match(c.api.calContenido(), /▾ Próximas semanas en deportes/);
  await c.click('temporada');
  assert.match(c.api.calContenido(), /aria-expanded="false">▸ Próximas semanas en deportes<\/button><\/section>/);
});

test('calendario deportivo: deportes en chips arriba y sus competiciones al elegir uno, sin ciudad ni lateral', async () => {
  const c = contexto({ sitios: [{ nombre: 'Vigo', lugar: { ine: '36057' } }] });
  await c.deportes();
  let chips = c.api.calChipsDeportes();
  // Las 34 capas, sin capa de ciudad; con todas, ningún deporte elegido ni fila de competiciones.
  assert.deepEqual([c.resumen().get('q').split(',').length, c.resumen().get('territorio'), c.resumen().get('temas')], [34, null, null]);
  assert.match(chips, /data-cal="capas-todas" data-valor="" class="" aria-pressed="true">Todas/);
  assert.match(chips, /data-cal="deporte" data-valor="futbol" class="cal-dep cal-dep-futbol" aria-pressed="false">Fútbol/);
  assert.doesNotMatch(chips, /cal-subchips|data-cal="capa"/);
  // Elegir competiciones no es un filtro: sin seguir ninguna, una pista hacia la ★.
  assert.doesNotMatch(chips, /data-cal="asistente"/);
  assert.match(chips, /cal-pista-seguir">Elige una competición y pulsa ☆ Seguir/);
  assert.doesNotMatch(c.api.calContenido(), /cal-lateral/);
  // Elegir un deporte deja solo el suyo y enseña sus competiciones, con su marca y su nombre (la leyenda).
  await c.click('deporte', 'baloncesto');
  assert.equal(c.resumen().get('q'), 'deporte:nba,wnba,acb,euroliga,eurocup,feb-endesa,feb-primera,feb-challenge');
  chips = c.api.calChipsDeportes();
  assert.match(chips, /data-valor="baloncesto" class="cal-dep cal-dep-baloncesto" aria-pressed="true"/);
  assert.match(chips, /aria-label="Competiciones · 8 de 8"><button type="button" data-cal="capa" data-valor="nba" class="cal-dep cal-dep-baloncesto" aria-pressed="false">NBA<\/button>/);
  assert.match(chips, /data-valor="feb-endesa"[^>]*>Liga Femenina Endesa</);
  assert.doesNotMatch(chips, /data-valor="primera"/);
  // Con el deporte entero, ninguna marcada; pulsar una la deja sola, la
  // siguiente se suma y quitar la última vuelve al deporte entero.
  await c.click('capa', 'nba');
  assert.equal(c.resumen().get('q'), 'deporte:nba');
  chips = c.api.calChipsDeportes();
  assert.match(chips, /data-valor="baloncesto" class="cal-dep cal-dep-baloncesto" aria-pressed="mixed"/);
  assert.match(chips, /data-valor="nba" class="cal-dep cal-dep-baloncesto" aria-pressed="true"/);
  assert.match(chips, /Competiciones · 1 de 8/);
  await c.click('capa', 'wnba');
  assert.equal(c.resumen().get('q'), 'deporte:nba,wnba');
  await c.click('capa', 'nba'); await c.click('capa', 'wnba');
  assert.equal(c.resumen().get('q'), 'deporte:nba,wnba,acb,euroliga,eurocup,feb-endesa,feb-primera,feb-challenge');
  // A medias, el deporte vuelve a entero, no a todas.
  await c.click('capa', 'nba');
  await c.click('deporte', 'baloncesto');
  assert.equal(c.resumen().get('q'), 'deporte:nba,wnba,acb,euroliga,eurocup,feb-endesa,feb-primera,feb-challenge');
  // Otro deporte lo sustituye; pulsar el elegido vuelve a todas.
  await c.click('deporte', 'motor');
  assert.equal(c.resumen().get('q'), 'deporte:f1,f2,f3,motogp,moto2,moto3,wrc');
  await c.click('deporte', 'motor');
  assert.equal(c.resumen().get('q').split(',').length, 34);
  // Nunca sin capas: con una sola, quitarla vuelve a su deporte entero.
  await c.click('solo', 'f1');
  assert.match(c.api.calChipsDeportes(), /data-valor="motor" class="cal-dep cal-dep-motor" aria-pressed="mixed"/);
  await c.click('capa', 'f1');
  assert.deepEqual([c.resumen().get('q'), c.resumen().get('territorio')], ['deporte:f1,f2,f3,motogp,moto2,moto3,wrc', null]);
  await c.click('capas-todas');
  assert.deepEqual([c.resumen().get('q').split(',').length, c.resumen().get('territorio')], [34, null]);
  // La agenda lleva sus chips de temas y va a su sitio.
  await c.abrir();
  assert.doesNotMatch(c.api.calChips(), /data-cal="deporte"|data-cal="capa"/);
  assert.deepEqual([c.resumen().get('territorio'), c.resumen().get('q')], ['es:provincia:36', null]);
});

// GP con programa: sesiones reales y su carrera como chip del día, igual que la API.
const sesionGp = (tipo, dia, hora) => ({ ...tarjeta('s' + tipo, dia, { hora }), agenda: { rol: 'sesion', tipo_sesion: tipo } });
const conProgramaGp = (programa, { fallo = false } = {}) => u => {
  const r = api(u);
  if (u.pathname === '/calendario/resumen') return { ...r, barras: r.barras?.map(b => ({ ...b, tiene_programa: true })) };
  if (u.pathname.startsWith('/calendario/eventos/')) return fallo ? new Response('{}', { status: 500 }) : { ...r, evento: { ...r.evento, nombres: { es: 'GP de México' }, programa } };
  if (u.searchParams.get('chips')) return { ...META, siguiente: null, eventos: u.searchParams.get('desde') === '2026-10-31' ? [{ ...tarjeta('GP de México', '2026-10-31', { hora_muestra: '20:00', competiciones: ['f1'] }), padre: { es: 'GP de México' }, nombres: { es: 'Carrera' }, tipo_sesion: 'Race' }] : [] };
  return r;
};
const diaDeportes = (c, dia) => c.api.calContenido().match(new RegExp(`<section class="cal-dia[^"]*" id="cal-dia-${dia}"[\\s\\S]*?</section>`))[0];

test('en Deportes, cada día del GP lleva sus sesiones con su hora y nunca «todo el día»', async () => {
  const c = contexto({ responder: conProgramaGp([sesionGp('FP1', '2026-10-30', '15:30'), sesionGp('Race', '2026-10-31', '19:00'), sesionGp('Qualifying', '2026-10-31', '23:30')]) });
  await c.deportes();
  assert.equal(c.resumen().get('barras'), '1');
  // Antes de verlo, sin pedir la ficha.
  assert.match(diaDeportes(c, '2026-10-31'), /GP de México[\s\S]*Cargando/);
  assert.equal(c.pedidas.filter(u => u.pathname.startsWith('/calendario/eventos/')).length, 0);
  await c.click('grupo', '2026-10-31|motor', { abierto: 'false' });
  await esperar();
  const html = diaDeportes(c, '2026-10-31');
  assert.doesNotMatch(html, /cal-todo-dia|Todo el día/);
  // Hora de Madrid; la clasificación de las 23:30 UTC cae en el día siguiente.
  assert.match(html, /F1 · GP de México[\s\S]*?<span class="cal-hora">20:00<\/span><span class="cal-cita-cuerpo">Carrera<\/span>/);
  assert.doesNotMatch(html, /Clasificación/);
  assert.match(diaDeportes(c, '2026-10-30'), /16:30<\/span><span class="cal-cita-cuerpo">Libres 1/);
  // La carrera del día va con su GP, no además como cita; el rótulo se despliega.
  assert.equal((html.match(/Carrera/g) || []).length, 1);
  assert.match(html, /data-valor="2026-10-31~\*~GP de México"/);
  // La ficha se pide una vez, aunque se vean más días.
  const pedidas = c.pedidas.filter(u => u.pathname.startsWith('/calendario/eventos/')).length;
  await c.click('grupo', '2026-10-30|motor', { abierto: 'false' });
  await esperar();
  assert.equal(pedidas, 1);
  assert.equal(c.pedidas.filter(u => u.pathname.startsWith('/calendario/eventos/')).length, 1);
});

test('en Deportes, si la ficha del GP falla la carrera sigue como cita y el día dice cuál es', async () => {
  const c = contexto({ responder: conProgramaGp([], { fallo: true }) });
  await c.deportes();
  await c.click('grupo', '2026-10-31|motor', { abierto: 'false' });
  await esperar();
  const html = diaDeportes(c, '2026-10-31');
  assert.match(html, /Día 2 de 3/);
  assert.match(html, /<span class="cal-hora">20:00<\/span>[\s\S]*?>Carrera<\/button>/);
  assert.doesNotMatch(html, /cal-todo-dia|Cargando/);
});

test('en Deportes, lo de antes de las 6:00 va bajo «Madrugada»; en la agenda, no', async () => {
  const partido = (id, hora) => tarjeta(id, '2026-10-27', { hora, clase: 'encuentro', competiciones: ['nba'], categoria: 'deportes' });
  const c = contexto({ responder: u => u.pathname === '/calendario/eventos' && u.searchParams.get('chips')
    ? { ...META, siguiente: null, eventos: [partido('Heat — Wizards', '00:30'), partido('Bulls — Cavaliers', '03:00'), partido('Lakers — Suns', '19:00')] } : api(u) });
  await c.deportes();
  await c.click('grupo', '2026-10-27|baloncesto', { abierto: 'false' });
  await esperar();
  const html = diaDeportes(c, '2026-10-27');
  assert.equal((html.match(/Madrugada/g) || []).length, 1);
  assert.match(html, /<p class="cal-sin-hora">Madrugada<\/p><article[^>]*><span class="cal-hora">01:30<[\s\S]*?04:00<[\s\S]*?20:00</);
  // En la agenda una cita de las 2:00 es de ese día: sin rótulo.
  const agenda = contexto({ responder: u => { const r = api(u);
    return u.pathname === '/calendario/resumen' ? { ...r, dias: r.dias.map(d => ({ ...d, muestras: [tarjeta('Pronto ' + d.dia, d.dia, { hora: '01:00' })] })) } : r; } });
  await agenda.abrir();
  assert.match(agenda.api.calContenido(), /<span class="cal-hora">02:00</);
  assert.doesNotMatch(agenda.api.calContenido(), /Madrugada/);
});

// Fin de semana de F1 con F2: dos barras, cada una con su ficha y su carrera como chip.
const barraMotor = (id, c) => ({ ...tarjeta(id, '2026-10-30', { presentacion: 'programa', competiciones: [c], categoria: 'deportes', tiene_programa: true }),
  programacion: { valor: { modalidad: 'puntual', cuando: { inicio: extremo('2026-10-30'), fin: extremo('2026-11-01') } } }, desde: '2026-10-30', hasta: '2026-11-02' });
const PROGRAMAS_MOTOR = { 'GP de México': [sesionGp('FP1', '2026-10-31', '12:30'), sesionGp('Race', '2026-10-31', '19:00')],
  'Ronda de México': [sesionGp('Practice', '2026-10-31', null), sesionGp('Qualifying', '2026-10-31', '11:00'), sesionGp('Race', '2026-10-31', '14:00')] };
const carreraMotor = (id, c, hora) => ({ ...tarjeta(id, '2026-10-31', { hora_muestra: hora, competiciones: [c] }), padre: { es: id }, nombres: { es: 'Carrera' }, tipo_sesion: 'Race' });
const motorFinde = ({ falla = '' } = {}) => u => {
  const r = api(u);
  // La F2 llega primero: el bloque va igualmente a nombre de la F1.
  if (u.pathname === '/calendario/resumen') return { ...r, barras: r.barras && [barraMotor('Ronda de México', 'f2'), barraMotor('GP de México', 'f1')] };
  if (u.pathname.startsWith('/calendario/eventos/')){
    const id = decodeURIComponent(u.pathname.slice(20));
    return id === falla ? new Response('{}', { status: 500 }) : { ...r, evento: { ...r.evento, nombres: { es: id }, programa: PROGRAMAS_MOTOR[id] } };
  }
  if (u.searchParams.get('chips')) return { ...META, siguiente: null, eventos: u.searchParams.get('desde') === '2026-10-31'
    ? [carreraMotor('Ronda de México', 'f2', '15:00'), carreraMotor('GP de México', 'f1', '20:00')] : [] };
  return r;
};
const filasGp = html => [...html.matchAll(/<span class="cal-hora">([\d:]*)<\/span><span class="cal-cita-cuerpo">(?:<span class="cal-marca cal-dep cal-dep-motor" title="[^"]+">(\w+)<\/span> )?([^<]+)<\/span>/g)]
  .map(m => m.slice(1).filter(Boolean).join(' '));

test('en Deportes, el motor del mismo fin de semana va en un bloque: sesiones por hora con su categoría', async () => {
  const c = contexto({ responder: motorFinde() });
  c.hoy = '2026-10-31';
  await c.deportes();
  await c.click('grupo', '2026-10-31|motor', { abierto: 'false' });
  await esperar();
  const html = diaDeportes(c, '2026-10-31');
  // Un bloque con el rótulo de la barra del mes; título, ficha y resultados, los de la F1.
  // Lo que no tiene hora (F2 la publica tarde) va al final.
  assert.equal((html.match(/<article class="cal-gp">/g) || []).length, 1);
  assert.match(html, /data-valor="2026-10-31~\*~GP de México"[^>]*>F1 F2 · GP de México<\/button>/);
  assert.deepEqual(filasGp(html), ['12:00 F2 Clasificación', '13:30 F1 Libres 1', '15:00 F2 Carrera', '20:00 F1 Carrera', 'F2 Libres']);
  assert.deepEqual([...html.matchAll(/data-cal="ver-resultados" data-valor="([^"]+)"/g)].map(m => m[1]), ['f1']);
  // Cada categoría pide su ficha, y su carrera no sale además como cita.
  assert.deepEqual(c.pedidas.filter(u => u.pathname.startsWith('/calendario/eventos/')).map(u => decodeURIComponent(u.pathname.slice(20))).sort(), ['GP de México', 'Ronda de México']);
  assert.doesNotMatch(html, /<article class="cal-cita/);  // Si una ficha aún no ha llegado (la de F1 ya estaba de otro día), el bloque lo dice.
  c.api.s.detalles.set('Ronda de México', undefined);
  assert.match(diaDeportes(c, '2026-10-31'), /13:30<\/span>[\s\S]*?<p class="cal-nota">Cargando calendario…<\/p><\/article>/);
});

test('en Deportes, si falla la ficha de una categoría del bloque, su carrera sale como cita suelta', async () => {
  const c = contexto({ responder: motorFinde({ falla: 'Ronda de México' }) });
  await c.deportes();
  await c.click('grupo', '2026-10-31|motor', { abierto: 'false' });
  await esperar();
  const html = diaDeportes(c, '2026-10-31');
  assert.deepEqual(filasGp(html.match(/<article class="cal-gp">[\s\S]*?<\/article>/)[0]), ['13:30 F1 Libres 1', '20:00 F1 Carrera']);
  assert.match(html, /<\/article><p class="cal-competicion">F2<\/p>[\s\S]*?<span class="cal-hora">15:00<\/span>[\s\S]*?>Carrera<\/button>/);
});

test('en Deportes, el rally sin sesiones sale en sus días con su sede; en la agenda sigue fuera', async () => {
  const rally = { ...tarjeta('Rally Saudi Arabia', '2026-10-30', { presentacion: 'prolongada', competiciones: ['wrc'], categoria: 'deportes' }),
    lugar: { nombre: 'Jeddah', municipio: 'Jeddah' }, programacion: { valor: { cuando: { inicio: extremo('2026-10-30'), fin: extremo('2026-11-01') } } }, desde: '2026-10-30', hasta: '2026-11-02' };
  const c = contexto({ responder: u => { const r = api(u); return u.pathname === '/calendario/resumen' ? { ...r, barras: r.barras && [rally] } : r; } });
  await c.deportes();
  const html = diaDeportes(c, '2026-10-30');
  assert.match(html, /WRC · Rally de Arabia Saudí[\s\S]*?Día 1 de 3 · Jeddah/);
  assert.match(html, /data-valor="2026-10-30\|motor" data-abierto="true"[\s\S]*?cal-grupo-cuentas">WRC</);
  assert.doesNotMatch(html, /cal-todo-dia/);
  assert.equal(c.pedidas.filter(u => u.pathname.startsWith('/calendario/eventos/')).length, 0);
});

test('en Deportes, un partido es una línea: el estadio queda al desplegarlo y cada liga va bajo su rótulo', async () => {
  const partido = (id, c, hora) => tarjeta(id, '2026-10-27', { hora, clase: 'encuentro', competiciones: [c], categoria: 'deportes' });
  const c = contexto({ responder: u => u.pathname === '/calendario/eventos' && u.searchParams.get('chips')
    ? { ...META, siguiente: null, eventos: [partido('Liga F', 'liga-f', '12:00'), partido('Sevilla — Alavés', 'primera', '21:00'), tarjeta('Cros', '2026-10-27', { competiciones: ['atletismo-rfea'] })] } : api(u) });
  await c.deportes();
  await c.click('grupo', '2026-10-27|baloncesto', { abierto: 'false' });
  await esperar();
  const html = c.api.calContenido();
  assert.match(html, /<article class="cal-cita cal-fila"><span class="cal-hora">22:00/);
  // Primero la liga masculina por el orden del deporte, no por la hora.
  assert.ok(html.indexOf('Sevilla') < html.indexOf('>Liga F<'));
  assert.match(html, /<p class="cal-competicion">/);
  assert.doesNotMatch(html.match(/<article class="cal-cita cal-fila">[\s\S]*?<\/article>/)[0], /Sala|cal-etiqueta/);
  // Lo que no es un partido conserva su sede.
  assert.match(html, /Cros[\s\S]*?Sala/);
  c.api.s.detalles.set('Sevilla — Alavés', { ...tarjeta('Sevilla — Alavés', '2026-10-27'), participaciones: [], enlaces: [], fuentes: [] });
  c.api.s.desplegado = '2026-10-27~~Sevilla — Alavés';
  assert.match(c.api.calContenido(), /cal-desplegado[\s\S]*?Sala/);
});

test('en Deportes, el día va por deporte: cuentas del resumen sin pedir nada; abrir un grupo pide el día entero', async () => {
  const responder = u => u.pathname === '/calendario/eventos' && u.searchParams.get('chips') ? { ...META, siguiente: null, eventos: [
    tarjeta('Lakers — Celtics', '2026-10-27', { hora: '01:00', competiciones: ['nba'] }),
    tarjeta('Sinner — Alcaraz', '2026-10-27', { hora: '15:00', competiciones: ['atp'] })] } : api(u);
  const c = contexto({ responder });
  await c.deportes();
  const dia = () => c.api.calContenido().match(/<section class="cal-dia" id="cal-dia-2026-10-27"[\s\S]*?<\/section>/)[0];
  let html = dia();
  // Sin pedir: el día espera a verse; los grupos llevan las cuentas del resumen.
  assert.equal(c.pedidas.filter(u => u.pathname === '/calendario/eventos').length, 0);
  assert.match(html, /data-cargar="2026-10-27"/);
  assert.match(html, /data-valor="2026-10-27\|baloncesto" data-abierto="false" aria-expanded="false">\s*<span class="cal-grupo-nombre">▸ Baloncesto<\/span> <span class="cal-grupo-cuentas">NBA 13<\/span>/);
  // Pocas citas: abierto de entrada (cargando hasta que llegue el día).
  assert.match(html, /data-valor="2026-10-27\|motor" data-abierto="true"[\s\S]*?▾ Motor[\s\S]*?F1<\/span>[\s\S]*?Cargando/);
  assert.ok(html.indexOf('|baloncesto') < html.indexOf('|motor') && html.indexOf('|motor') < html.indexOf('|tenis'));
  await c.click('grupo', '2026-10-27|baloncesto', { abierto: 'false' });
  const p = c.ultima().searchParams;
  assert.deepEqual([c.ultima().pathname, p.get('desde'), p.get('limite'), p.get('chips')], ['/calendario/eventos', '2026-10-27', '50', '1']);
  assert.deepEqual(JSON.parse(c.almacen['voceiro-calendario-grupos-v1']), { baloncesto: true });
  html = dia();
  assert.doesNotMatch(html, /data-cargar|Cargando/);
  assert.match(html, /\|baloncesto" data-abierto="true"[\s\S]*?Lakers — Celtics[\s\S]*?\|motor"[\s\S]*?\|tenis"[\s\S]*?Sinner — Alcaraz/);
  // Con una sola competición, el grupo ya la dice: ni rótulo ni etiquetas.
  assert.doesNotMatch(html, /cal-competicion|cal-etiqueta/);
  const pedidas = c.pedidas.length;
  await c.click('grupo', '2026-10-27|baloncesto', { abierto: 'true' });
  assert.equal(c.pedidas.length, pedidas);
  assert.doesNotMatch(dia(), /Lakers/);
});

test('en Deportes, lo que sigo va primero y abierto; lo elegido a mano se recuerda', async () => {
  const c = contexto({ almacen: { 'voceiro-calendario-preferencias-v1': JSON.stringify({ v: 1, estado: 'omitido', competiciones: ['nba'] }),
    'voceiro-calendario-grupos-v1': JSON.stringify({ motor: false, tenis: 'x' }) } });
  await c.deportes();
  const html = c.api.calContenido().match(/id="cal-dia-2026-10-27"[\s\S]*?<\/section>/)[0];
  assert.match(html, /^[^]*?data-valor="2026-10-27\|baloncesto" data-abierto="true"/);
  assert.match(html, /\|motor" data-abierto="false"/);
  assert.match(html, /\|tenis" data-abierto="true"/);
});

test('sin configurar, el calendario invita al asistente; «Ahora no» lo recuerda', async () => {
  const c = contexto();
  await c.abrir();
  // Una línea: la explicación está en el primer paso del asistente.
  assert.match(c.api.calContenido(), /<p class="cal-invitacion cal-invitacion-linea"><span>Tu calendario, a tu manera<\/span><button[^>]*data-cal="asistente"[^>]*>Configurar<\/button><button[^>]*data-cal="ahora-no"/);
  await c.click('asistente', '0');
  assert.match(c.api.calAsistente(), /Elige tu sitio, los planes que te interesan y las competiciones que sigues\. Usaremos este sitio/);
  await c.click('as-cancelar');
  await c.click('ahora-no');
  assert.deepEqual(JSON.parse(c.almacen['voceiro-calendario-preferencias-v1']), { v: 1, estado: 'omitido' });
  assert.doesNotMatch(c.api.calContenido(), /cal-invitacion/);
});

test('asistente: sitio de Mis sitios, intereses y competiciones con datos, y «Lo mío» al guardar', async () => {
  const c = contexto({ sitios: [{ nombre: 'Vigo', lugar: { ine: '36057' } }] });
  await c.abrir();
  await c.click('asistente', '0');
  let html = c.api.calAsistente();
  assert.match(html, /Paso 1 de 4[\s\S]*value="es:municipio:36057" data-nombre="Vigo"[\s\S]*value="es:provincia:36" data-nombre="Provincia de Pontevedra"[\s\S]*Sin sitio/);
  await c.marcar('cal-as-sitio', 'es:municipio:36057', true, 'Vigo');
  await c.click('as-siguiente');
  const q = c.ultima().searchParams;
  assert.deepEqual([c.ultima().pathname, q.get('disponibilidad'), q.get('territorio')], ['/calendario/catalogo', '1', 'es:municipio:36057']);
  html = c.api.calAsistente();
  // Solo lo que hay: Teatro (12), Otra cultura (3) y Deporte local (2); no el resto del catálogo.
  assert.match(html, /¿Qué te interesa en Vigo\?[\s\S]*value="teatro"[^>]*>\s*<span>Teatro <small>· 12/);
  assert.match(html, /value="otra"[^>]*checked[\s\S]*Otra cultura <small>· 3/);
  assert.match(html, /Deporte local <small>· 2/);
  await c.marcar('cal-as-interes', 'teatro');
  await c.click('as-siguiente');
  assert.match(c.api.calAsistente(), /Baloncesto[\s\S]*value="nba"[\s\S]*Motor[\s\S]*value="f1"/);
  assert.doesNotMatch(c.api.calAsistente(), /value="wta"/);
  await c.marcar('cal-as-comp', 'f1');
  await c.click('as-siguiente');
  assert.match(c.api.calAsistente(), /Vigo[\s\S]*Teatro, Otra cultura[\s\S]*F1/);
  await c.click('as-guardar');
  const guardado = JSON.parse(c.almacen['voceiro-calendario-preferencias-v1']);
  assert.deepEqual([guardado.estado, guardado.sitio, guardado.intereses, guardado.competiciones],
    ['configurado', { id: 'es:municipio:36057', nombre: 'Vigo' }, { cultura: ['teatro'], otraCultura: true, deporteLocal: false }, ['f1']]);
  assert.deepEqual([c.api.s.asistente, c.api.s.mio, c.resumen().get('temas'), c.resumen().get('territorio')],
    [null, true, 'teatro,otra:cultura', 'es:municipio:36057']);
  assert.match(c.api.calChips(), /data-valor="mio" class="" aria-pressed="true">Lo mío[\s\S]*data-valor="" class="" aria-pressed="false">Todo/);
  // Deportes: las competiciones que sigo, sin ciudad ni temas.
  await c.deportes();
  assert.deepEqual([[...c.api.s.capas], c.resumen().get('q'), c.resumen().get('territorio'), c.resumen().get('temas')], [['f1'], 'deporte:f1', null, null]);
  // Otra sesión: arranca con lo guardado.
  const d = contexto({ almacen: c.almacen });
  await d.abrir();
  assert.deepEqual([d.resumen().get('temas'), d.resumen().get('territorio')], ['teatro,otra:cultura', 'es:municipio:36057']);
});

test('«Sin sitio» son solo competiciones: el asistente salta los intereses y no los guarda', async () => {
  const c = contexto();
  await c.abrir();
  await c.click('asistente', '0');
  await c.marcar('cal-as-sitio', '', true);
  await c.click('as-siguiente');
  assert.equal(c.api.s.asistente.paso, 2);
  await c.marcar('cal-as-comp', 'f1');
  await c.click('as-siguiente');
  assert.doesNotMatch(c.api.calAsistente(), /data-valor="1"/);
  await c.click('as-anterior'); await c.click('as-anterior');
  assert.equal(c.api.s.asistente.paso, 0);
  await c.click('as-ir', '3');
  await c.click('as-guardar');
  const guardado = JSON.parse(c.almacen['voceiro-calendario-preferencias-v1']);
  // «Otra cultura» venía marcada de inicio: sin sitio no se guarda.
  assert.deepEqual([guardado.sitio, guardado.intereses, guardado.competiciones],
    [null, { cultura: [], otraCultura: false, deporteLocal: false }, ['f1']]);
});

test('★ sigue una competición sin asistente: guarda la preferencia, no cambia lo que se ve y «Las que sigo» la junta', async () => {
  const c = contexto({ sitios: [{ nombre: 'Vigo', lugar: { ine: '36057' } }] });
  await c.deportes();
  await c.click('deporte', 'motor');
  // Ningún ★ con el deporte entero; sí al ver una competición sola.
  assert.doesNotMatch(runInContext('calEnlacesDeportes()', c), /data-cal="seguir"/);
  await c.click('capa', 'f1');
  const antes = c.resumen().get('q');
  await c.click('seguir', 'f1');
  // Sin asistente hecho no se da por hecho: el sitio de la agenda sigue saliendo de «Mis sitios».
  assert.deepEqual(JSON.parse(c.almacen['voceiro-calendario-preferencias-v1']).competiciones, ['f1']);
  assert.equal(JSON.parse(c.almacen['voceiro-calendario-preferencias-v1']).estado, 'omitido');
  assert.equal(c.resumen().get('q'), antes);
  assert.match(runInContext('calEnlacesDeportes()', c), /data-cal="seguir" data-valor="f1" class="cal-seguir" aria-pressed="true" aria-label="Dejar de seguir F1">★ Seguir/);
  assert.match(c.api.calChipsDeportes(), /data-cal="capas-sigo"/);
  await c.click('capas-sigo');
  assert.equal(c.resumen().get('q'), 'deporte:f1');
  await c.click('seguir', 'f1');
  assert.deepEqual(JSON.parse(c.almacen['voceiro-calendario-preferencias-v1']).competiciones, []);
  // Con el asistente hecho, la ★ conserva sitio e intereses.
  c.almacen['voceiro-calendario-preferencias-v1'] = JSON.stringify({ v: 1, estado: 'configurado', sitio: { id: 'es:municipio:36057', nombre: 'Vigo' },
    intereses: { cultura: ['teatro'], otraCultura: false, deporteLocal: false }, competiciones: [] });
  c.api.s.prefs = null;
  await c.click('seguir', 'nba');
  const p = JSON.parse(c.almacen['voceiro-calendario-preferencias-v1']);
  assert.deepEqual([p.estado, p.sitio.nombre, p.intereses.cultura, p.competiciones], ['configurado', 'Vigo', ['teatro'], ['nba']]);
});

test('Ajustes → Asistentes cierra Ajustes y abre el asistente del calendario desde el principio', async () => {
  const c = contexto();
  runInContext('asistenteCalendarioDesdeAjustes()', c);
  await esperar();
  assert.equal(c.ajustesCerrados, true);
  assert.deepEqual([c.api.s.abierto, c.api.s.asistente?.paso], [true, 0]);
});

test('mes con títulos en ancho: la agenda con chips «hora título» y «+N»', async () => {
  const c = contexto();
  c.panel.clientWidth = 1000;
  c.hoy = '2026-10-26';
  await c.abrir(); await c.click('mes');
  assert.deepEqual([c.resumen().get('muestras'), c.resumen().get('barras')], ['4', null]);
  const html = c.api.calContenido();
  assert.equal((html.match(/class="cal-mg-semana"/g) || []).length, 4);
  // El día: hora y título de cada muestra, coloreados por categoría, y el resto en «+N».
  const dia = html.match(/data-valor="2026-10-28"[\s\S]*?<\/button>/)[0];
  assert.match(dia, /<span class="cal-mg-chip cal-cat-cultura"><b>18:00<\/b> A2026-10-28<\/span>/);
  assert.match(dia, /\+23 más/);
  // Ventana baja: las semanas se encogen para que quepa el mes y el resto va a «+N».
  c.window.innerHeight = 400;
  const bajo = c.api.calContenido().match(/data-valor="2026-10-28"[\s\S]*?<\/button>/)[0];
  assert.equal((bajo.match(/cal-mg-chip/g) || []).length, 1);
  assert.match(bajo, /\+25 más/);
  delete c.window.innerHeight;
  // Lo que hay encima del mes se mide: con la barra del calendario más alta, caben menos.
  const sinBarra = c.panel.querySelector;
  c.panel.querySelector = sel => sel === '.cal-barra' ? { offsetHeight: 450 } : null;
  const alta = c.api.calContenido().match(/data-valor="2026-10-28"[\s\S]*?<\/button>/)[0];
  assert.equal((alta.match(/cal-mg-chip/g) || []).length, 2);
  c.panel.querySelector = sinBarra;
  // Sin repetir el mes: uno si no cruza, los dos si cruza, con año en ambos si cambia.
  assert.equal(c.api.calTituloPeriodo('2026-11-02', '2026-11-29'), 'noviembre de 2026');
  assert.match(c.api.calTituloPeriodo('2026-11-09', '2026-12-06'), /^nov\.? – dic\.?( de)? 2026$/);
  assert.match(c.api.calTituloPeriodo('2026-12-14', '2027-01-10'), /^dic\.?( de)? 2026 – ene\.?( de)? 2027$/);
  // ‹ mes › va en la barra del calendario; la tira no lo repite.
  assert.doesNotMatch(html, /cal-tira-cabecera/);
  assert.match(c.api.s.navEnBarra, /^<div class="cal-tira-cabecera">[\s\S]*data-cal="mes"/);
  // En estrecho, la tira con puntos de siempre (y sin pedir títulos).
  c.panel.clientWidth = 360;
  await c.click('mes'); await c.click('mes');
  assert.deepEqual([c.resumen().get('muestras'), c.resumen().get('barras')], ['0', null]);
  assert.doesNotMatch(c.api.calContenido(), /cal-mg-semana/);
  assert.doesNotMatch(c.api.calContenido(), /cal-tira-cabecera/);
  assert.match(c.api.s.navEnBarra, /^<div class="cal-tira-cabecera">/);
  // El ancho se cuenta en em: con la letra grande de Aa, 1000 px es estrecho.
  c.panel.clientWidth = 1000;
  c.getComputedStyle = () => ({ fontSize: '28.8px' });
  await c.click('mes'); await c.click('mes');
  assert.doesNotMatch(c.api.calContenido(), /cal-mg-semana/);
});

test('mes de Deportes en ancho: marcas por competición, todas, y el motor en barra', async () => {
  const c = contexto();
  c.panel.clientWidth = 1000;
  c.hoy = '2026-10-26';
  await c.deportes();
  // Sin muestras: los días llevan marcas, que salen de las cuentas.
  const mes = c.pedidas.find(u => u.pathname === '/calendario/resumen' && u.searchParams.get('hasta') === '2026-11-23').searchParams;
  assert.deepEqual([mes.get('desde'), mes.get('muestras'), mes.get('barras')], ['2026-10-26', '0', '1']);
  // El GP también tiene marca el viernes: va en la barra, no se repite.
  c.api.s.mes.dias.find(d => d.dia === '2026-10-30').competiciones.f1 = { citas: 0, programas: 1, en_curso: 0 };
  const html = c.api.calContenido();
  // El 27, todas sus competiciones por deporte (baloncesto, motor, tenis), con su nombre al pasar;
  // la semana crece lo que haga falta (sin alto fijo ni «+N»).
  const dia = html.match(/data-valor="2026-10-27"[\s\S]*?<\/button>/)[0];
  assert.match(dia, /<span class="cal-marcas" aria-hidden="true"><span class="cal-marca cal-dep cal-dep-baloncesto" title="NBA · 13 partidos">NBA 13<\/span><span class="cal-marca cal-dep cal-dep-motor" title="F1">F1<\/span><span class="cal-marca cal-dep cal-dep-tenis" title="ATP · 1 partido">ATP<\/span><span class="cal-marca cal-dep cal-dep-tenis" title="WTA">WTA<\/span><\/span>/);
  assert.doesNotMatch(html, /cal-mg-chip|cal-mg-mas|;height:/);
  // La semana mide lo que lleva: sin alto fijo ni mínimo.
  assert.match(html, /class="cal-mg-semana" style="--carriles:1;--carril:24px">/);
  // GP del 30-10 al 1-11: del viernes al domingo de esa semana, y nada en la siguiente.
  assert.match(html, /class="cal-mg-barra cal-dep cal-dep-motor" style="grid-column:5\/8;grid-row:2"[^>]*>F1 · GP de México/);
  assert.equal((html.match(/cal-mg-barra/g) || []).length, 1);
  const viernes = html.match(/data-valor="2026-10-30"[\s\S]*?<\/button>/)[0];
  assert.match(viernes, /title="WTA">WTA<\/span><\/span><\/button>/);
  assert.doesNotMatch(viernes, />F1</);
  assert.match(viernes, /aria-label="viernes, 30 de octubre: [^"]*F1, WTA"/);
});

test('mes de Deportes: solo el motor va en barra, en todos los carriles que haga falta, con el color de su deporte', async () => {
  const c = contexto();
  c.panel.clientWidth = 1000;
  c.hoy = '2026-10-26';
  await c.deportes();
  // Cuatro a la vez en la semana del 26: F1, MotoGP y WRC en barra; el torneo de la ATP, no.
  c.api.s.mes.barras = ['f1', 'motogp', 'wrc', 'atp'].map(cod =>
    ({ ...tarjeta('Torneo ' + cod, '2026-10-27', { presentacion: 'programa', competiciones: [cod], categoria: 'deportes' }),
      desde: '2026-10-27', hasta: '2026-10-30' }));
  const barras = html => [...html.matchAll(/class="cal-mg-barra ([^"]*)" style="[^"]*grid-row:(\d)[^>]*>([^<]*)/g)].map(m => [m[1], m[2], m[3]]);
  c.window.innerHeight = 500;
  const html = c.api.calContenido();
  assert.deepEqual(barras(html), [['cal-dep cal-dep-motor', '2', 'F1 · Torneo f1'], ['cal-dep cal-dep-motor', '3', 'MGP · Torneo motogp'], ['cal-dep cal-dep-motor', '4', 'WRC · Torneo wrc']]);
  assert.match(html, /--carriles:3;--carril:24px/);
  delete c.window.innerHeight;
});

test('mes de Deportes: las categorías de un mismo fin de semana comparten barra, con sus marcas, y abren su día', async () => {
  const c = contexto();
  c.panel.clientWidth = 1000;
  c.hoy = '2026-10-26';
  await c.deportes();
  const gp = (cod, nombre, desde, hasta = '2026-11-02') =>
    ({ ...tarjeta(nombre, desde, { presentacion: 'programa', competiciones: [cod], categoria: 'deportes' }), id: cod + nombre, desde, hasta });
  // Llegan mezcladas: F1 (desde el jueves) y F2 en Qatar; las tres de motos en Valencia; F1 sola la semana siguiente.
  c.api.s.mes.barras = [gp('moto3', 'GP de Valencia', '2026-10-30'), gp('f2', 'Ronda de Lusail', '2026-10-30'), gp('motogp', 'GP de Valencia', '2026-10-30'),
    gp('f1', 'GP de Qatar', '2026-10-29'), gp('moto2', 'GP de Valencia', '2026-10-30'), gp('f1', 'GP de Abu Dabi', '2026-11-06', '2026-11-09')];
  const html = c.api.calContenido();
  const barras = [...html.matchAll(/data-cal="(\w+)" data-valor="([^"]*)" class="cal-mg-barra [^"]*" style="grid-column:([\d/]+);grid-row:(\d)"([^>]*)>([^<]*)/g)].map(m => m.slice(1));
  // Una barra por familia, con el nombre y el tramo más largo de la mayor; la fundida abre su primer día.
  assert.deepEqual(barras.map(b => [b[0], b[1], b[2], b[3], b[5]]), [['dia', '2026-10-29', '4/8', '2', 'F1 F2 · GP de Qatar'],
    ['dia', '2026-10-30', '5/8', '3', 'MGP M2 M3 · GP de Valencia'], ['evento', 'f1GP de Abu Dabi', '5/8', '2', 'F1 · GP de Abu Dabi']]);
  assert.doesNotMatch(barras[0][4], /aria-haspopup/);
  assert.match(barras[2][4], /aria-haspopup="dialog"/);
  // En curso, abre hoy.
  c.hoy = '2026-10-31';
  assert.match(c.api.calContenido(), /data-cal="dia" data-valor="2026-10-31" class="cal-mg-barra/);
});

test('mes de Deportes estrecho: leyenda con las siglas de ese mes; en ancho y en la agenda, no', async () => {
  const c = contexto();
  c.panel.clientWidth = 360;
  c.hoy = '2026-10-26';
  await c.deportes();
  const siglas = () => (c.api.calContenido().match(/<p class="cal-leyenda cal-leyenda-siglas">[\s\S]*?<\/p>/)?.[0].match(/cal-marca[^>]*>[^<]+/g) || []).map(x => x.split('>')[1]);
  // Las del mes en el orden de las pastillas: F1 y NBA (el 27), ATP y WTA.
  assert.deepEqual(siglas(), ['F1', 'NBA', 'ATP', 'WTA']);
  assert.match(c.api.calContenido(), /<span class="cal-marca cal-dep cal-dep-baloncesto">NBA<\/span>/);
  c.panel.clientWidth = 1000;
  assert.deepEqual(siglas(), []);
  // Con el mes plegado (la semana), tampoco.
  c.panel.clientWidth = 360;
  await c.click('mes');
  assert.equal(c.api.s.mesAbierto, false);
  assert.deepEqual(siglas(), []);
  const agenda = contexto();
  agenda.panel.clientWidth = 360;
  await agenda.abrir();
  await agenda.click('mes');
  assert.doesNotMatch(agenda.api.calContenido(), /cal-leyenda-siglas/);
});

test('mes de Deportes con una o dos competiciones: sus partidos en cada día, y lo no publicado rayado', async () => {
  const c = contexto();
  c.panel.clientWidth = 1000;
  c.hoy = '2026-10-26';
  await c.deportes();
  // Con todas, marcas y sin muestras; la NBA no tiene calendario completo, pero con todas
  // manda la que menos tiene publicado: sin unidades, ningún límite.
  assert.equal(c.pedidas.findLast(u => u.searchParams.get('hasta') === '2026-11-23').searchParams.get('muestras'), '0');
  await c.click('deporte', 'baloncesto');
  await c.click('capa', 'nba'); await c.click('capa', 'feb-challenge');
  assert.equal(c.resumen().get('q'), 'deporte:nba,feb-challenge');
  // Dos competiciones: el mes pide cinco muestras y pinta los partidos con su hora y «+N».
  assert.equal(c.pedidas.findLast(u => u.searchParams.get('hasta') === '2026-11-23').searchParams.get('muestras'), '5');
  c.api.s.meta.colecciones = [{ coleccion: 'nba', estado: 'activa', calendario_completo: false, unidades: [{ fin: '2026-11-08' }, { fin: '2026-11-11' }] }];
  let html = c.api.calContenido();
  const dia = html.match(/data-valor="2026-10-27"[\s\S]*?<\/button>/)[0];
  // Hasta dos líneas (atletismo): la semana de Deportes crece; la agenda sigue en una.
  assert.match(dia, /<span class="cal-mg-chip cal-mg-chip-dos cal-cat-cultura" title="A2026-10-27"><b>18:00<\/b> A2026-10-27<\/span><span class="cal-mg-chip cal-mg-chip-dos cal-cat-otras" title="B2026-10-27">B2026-10-27<\/span>/);
  assert.match(dia, /<span class="cal-mg-mas">\+23 más<\/span><\/button>/);
  assert.doesNotMatch(dia, /cal-marca/);
  // Más allá del último día publicado (11-11), el día sin nada va rayado y con su nota; el que tiene algo, no.
  assert.doesNotMatch(html, /cal-sin-publicar/);
  vaciarDia(c, '2026-11-12');
  html = c.api.calContenido();
  assert.doesNotMatch(html.match(/data-valor="2026-11-11"[^>]*/)[0], /cal-sin-publicar/);
  assert.doesNotMatch(html.match(/data-valor="2026-11-13"[^>]*/)[0], /cal-sin-publicar/);
  assert.match(html, /class="cal-mg-dia cal-sin-publicar" style="grid-column:4"\s+data-cal="dia" data-valor="2026-11-12"/);
  assert.match(html, /class="cal-nota cal-leyenda-sin-publicar">Rayado: aún sin publicar/);
  // Con calendario completo, no hay límite.
  c.api.s.meta.colecciones[0].calendario_completo = true;
  html = c.api.calContenido();
  assert.doesNotMatch(html, /cal-sin-publicar/);
});

test('Deportes escrita con prefijo: sus partidos, sus torneos en barra y sin «Próximas semanas»', async () => {
  const c = contexto();
  c.hoy = '2026-10-26';
  c.api.s.vista = 'deportes'; c.api.s.mesAbierto = true; c.api.s.capas = null;
  c.api.s.orden = consulta.leerConsultaCalendario('nba:');
  assert.equal(c.api.calPartidosEnMes(), true);
  assert.deepEqual([...c.api.calCompeticionesPedidas()], ['nba']);
  c.api.s.orden = consulta.leerConsultaCalendario('circuito:atp');
  assert.deepEqual([...c.api.calCompeticionesPedidas()], ['atp']);
  c.api.s.orden = consulta.leerConsultaCalendario('nba: atp: f1:');
  assert.equal(c.api.calPartidosEnMes(), false);
});

test('atajos: f1:hoy es lo mismo que hoy:f1 y abre la lista, no el mes', async () => {
  const lee = consulta.leerConsultaCalendario;
  for (const raw of ['f1:hoy', 'hoy:f1', 'hoxe:f1', 'F1:avui', 'gaur:f1', 'today:f1']){
    const o = lee(raw);
    assert.deepEqual([[...o.ambitos], o.rango, [...o.tipos], o.desconocidos.length], [['f1'], 'hoy', ['calendario'], 0], raw);
  }
  assert.equal(lee('nba:finde').rango, 'finde');
  assert.equal(lee('mañá:nba').rango, 'manana');
  assert.equal(lee('fin-de-semana:').rango, 'finde');
  assert.equal(lee('f1:horarios').horarios, true);
  assert.equal(lee('primera:ordutegiak').horarios, true);
  assert.equal(lee('hoy:horarios').todoDeporte, true);
  assert.equal(lee('hoy:deportes').todoDeporte, true);
  assert.deepEqual([...lee('hoy:f1,motogp').ambitos], ['f1', 'motogp']);
  // Lo que no es orden no cambia: la palabra sigue siendo palabra.
  assert.equal(lee('hoy'), null);
  assert.equal(lee('f1: hoy').rango, undefined);
  assert.equal(lee('f1: hoy').resto, 'hoy');
  assert.equal(lee('f1:xyz').desconocidos[0], 'f1:xyz');
  assert.equal(lee('hoy:xyz').desconocidos[0], 'hoy:xyz');
  const c = contexto();
  c.hoy = '2026-10-30';
  c.api.actualizarConsultaCalendario(lee('f1:finde'));
  assert.deepEqual([c.api.s.abierto, c.api.s.vista, c.api.s.mesAbierto, c.api.s.rango, c.api.s.fecha], [true, 'deportes', false, 'finde', '2026-10-31']);
  c.api.actualizarConsultaCalendario(lee('hoy:deportes'));
  assert.equal(c.api.s.vista, 'deportes');
  assert.ok(c.api.s.capas?.size > 2, 'sin competiciones escritas valen las capas');
});

test('lo no reconocido enseña qué admite la competición', () => {
  const c = contexto();
  c.api.s.orden = consulta.leerConsultaCalendario('f1:xyz');
  assert.match(c.api.calContenido(), /no reconocida: f1:xyz Prueba f1:hoy, f1:finde o f1:horarios\./);
});

test('el día de un GP en curso no dice «0 citas»', () => {
  const c = contexto();
  assert.equal(c.api.calCuentas({ citas: 0, programas: 0, en_curso: 1 }), '1 en curso');
  assert.equal(c.api.calCuentas({ citas: 0, programas: 0, en_curso: 0 }), '0 citas');
  assert.equal(c.api.calCuentas({ citas: 2, programas: 0, en_curso: 1 }), '2 citas · 1 en curso');
});

test('Deportes escrita con prefijo (`nba:`) también raya lo aún sin publicar', async () => {
  const c = contexto();
  c.panel.clientWidth = 1000;
  c.hoy = '2026-10-26';
  await c.deportes();
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('nba:'));
  await esperar();
  assert.equal(c.api.s.capas, null);
  c.api.s.meta.colecciones = [{ coleccion: 'nba', estado: 'activa', calendario_completo: false, unidades: [{ fin: '2026-11-11' }] }];
  vaciarDia(c, '2026-11-12');
  const html = c.api.calContenido();
  assert.match(html, /class="cal-mg-dia cal-sin-publicar" style="grid-column:4"\s+data-cal="dia" data-valor="2026-11-12"/);
  assert.match(html, /Los partidos se publican/);
});

const PREF = 'voceiro-calendario-preferencias-v1';
const preferencias = extra => ({ [PREF]: JSON.stringify({ v: 1, estado: 'configurado', sitio: { id: 'es:municipio:36057', nombre: 'Vigo' },
  intereses: { cultura: ['teatro'], otraCultura: false, deporteLocal: false }, competiciones: ['f1'], ...extra }) });

test('abrir por primera vez con un prefijo no hereda «Lo mío»', async () => {
  const c = contexto({ almacen: preferencias() });
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('f1:'));
  await esperar();
  assert.deepEqual([c.resumen().get('q'), c.resumen().get('temas'), c.api.s.mio], ['deporte:f1', null, false]);
  // Desde la cabecera, sin prefijo, sí.
  const d = contexto({ almacen: preferencias() });
  await d.abrir();
  assert.deepEqual([d.resumen().get('temas'), d.api.s.mio], ['teatro', true]);
});

test('con solo competiciones guardadas, la agenda no tiene «Lo mío» y Deportes abre con ellas', async () => {
  const c = contexto({ almacen: preferencias({ sitio: null, intereses: { cultura: [], otraCultura: false, deporteLocal: false } }) });
  await c.abrir();
  // Sin sitio no hay agenda que pedir: se pide el sitio (P05).
  assert.equal(c.api.s.mio, false);
  assert.equal(c.pedidas.filter(u => u.pathname === '/calendario/resumen').length, 0);
  assert.doesNotMatch(c.api.calChips(), /Lo mío/);
  await c.deportes();
  assert.deepEqual([[...c.api.s.capas], c.resumen().get('q')], [['f1'], 'deporte:f1']);
});

test('si el dispositivo no guarda, lo elegido en el asistente vale para la sesión', async () => {
  const c = contexto({ almacen: preferencias(), guardarFalla: true });
  await c.abrir();
  await c.click('asistente', '0');
  await c.marcar('cal-as-sitio', 'es:provincia:28', true, 'Madrid');
  await c.click('as-siguiente');
  await c.marcar('cal-as-interes', 'teatro', false);
  await c.marcar('cal-as-interes', 'otra', true);
  await c.click('as-ir', '3');
  await c.click('as-guardar');
  assert.deepEqual([c.resumen().get('territorio'), c.resumen().get('temas')], ['es:provincia:28', 'otra:cultura']);
});

test('«Actualizar» vuelve a pedir el mes; un 409 del resumen se reintenta una vez', async () => {
  let cambio = 1;
  const c = contexto({ responder: u => u.pathname === '/calendario/resumen' && cambio-- > 0 && u.searchParams.get('muestras') === '3'
    ? Response.json({ error: 'cambió' }, { status: 409 }) : api(u) });
  await c.abrir();
  assert.equal(c.pedidas.filter(u => u.pathname === '/calendario/resumen').length, 2);
  assert.equal(c.api.s.error, '');
  await c.click('mes');
  const antes = c.pedidas.filter(u => u.searchParams.get('muestras') === '0').length;
  await c.click('renovar');
  assert.equal(c.pedidas.filter(u => u.searchParams.get('muestras') === '0').length, antes + 1);
});

test('la ventana se recorta al horizonte publicado y fuera de él no se pide nada', async () => {
  const c = contexto();
  c.hoy = '2026-09-05';
  await c.abrir();
  assert.equal(c.ultima().searchParams.get('desde'), '2026-09-10');
  const antes = c.pedidas.length;
  await c.click('dia', '2027-12-01');
  assert.equal(c.pedidas.length, antes);
  assert.match(c.api.calContenido(), /fuera de las fechas publicadas/);
});

test('la consulta del buscador pasa ámbitos y texto libre, sin prefijos ni selecciones desconocidas', async () => {
  const c = contexto();
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('circuito:wta Alcaraz web:ejemplo.es'));
  await esperar();
  const p = c.ultima().searchParams;
  // La competición abre Deportes con su texto libre.
  assert.deepEqual([c.api.s.vista, p.get('q'), p.get('texto')], ['deportes', 'circuito:wta', 'Alcaraz']);
  const antes = c.pedidas.length;
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('tenis:resultados'));
  await esperar();
  assert.equal(c.pedidas.length, antes);
  assert.match(c.api.calContenido(), /Selección no reconocida/);
  // `:noticias` ya no es una orden (#354): no reconocida, no pide nada.
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('tenis:noticias'));
  await esperar();
  assert.equal(c.pedidas.length, antes);
  // La vista que abrió un prefijo se cierra al quitarlo.
  assert.equal(c.api.s.abierto, true);
  c.api.actualizarConsultaCalendario(null);
  await esperar();
  assert.equal(c.api.s.abierto, false);
});

test('un prefijo de agenda abre la vista completa; cerrada a mano, sigue cerrada con la misma consulta', async () => {
  const c = contexto();
  const orden = consulta.leerConsultaCalendario('f1:');
  c.api.actualizarConsultaCalendario(orden);
  await esperar();
  assert.equal(c.api.s.abierto, true);
  await c.click('cerrar');
  assert.equal(c.api.s.abierto, false);
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('f1:'));
  await esperar();
  assert.equal(c.api.s.abierto, false);
  // Con una agenda solo temática, salir quita sus prefijos y deja lo demás.
  c.buscar.value = 'teatro: eltiempo:Vigo jazz';
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario(c.buscar.value));
  await esperar();
  assert.equal(c.api.s.abierto, true);
  await c.click('cerrar');
  assert.deepEqual([c.api.s.abierto, c.aplicadas.at(-1)], [false, 'eltiempo:Vigo jazz']);
  // Abierta desde la cabecera, quitar el prefijo no la cierra.
  await c.abrir();
  c.api.actualizarConsultaCalendario(null);
  await esperar();
  assert.equal(c.api.s.abierto, true);
});

test('editar el texto o añadir otros servicios conserva filtros, fecha y apertura', async () => {
  const c = contexto();
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('f1:'));
  await esperar();
  await c.click('elegir-donde', 'es:municipio:36057', { nombre: 'Vigo' });
  await c.click('siguiente');
  const fecha = c.api.s.fecha;
  await c.click('cerrar');
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('f1: jazz eltiempo:Vigo'));
  await esperar();
  assert.deepEqual([c.api.s.donde?.id, c.api.s.fecha, c.api.s.abierto], ['es:municipio:36057', fecha, false]);
  // Otro prefijo de agenda es otra consulta: filtros nuevos y vista abierta;
  // la ciudad es del usuario y se queda.
  await c.click('gratis');
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('teatro: jazz'));
  await esperar();
  assert.deepEqual([c.api.s.precio, c.api.s.donde?.id, c.api.s.abierto], ['', 'es:municipio:36057', true]);
});

test('dónde: la ciudad arriba; sugiere comunidad, provincia y municipio y filtra por su territorio', async () => {
  const c = contexto({ sitios: [] });
  await c.abrir();
  // Sin sitio: ni «Toda España» ni consulta; se pide el sitio y se ofrece Deportes.
  assert.match(c.api.calDonde(), /data-cal="editar-donde"[^>]*>📍 Elige un sitio ▾/);
  assert.match(c.api.calContenido(), /cal-pedir-sitio[\s\S]*data-cal="editar-donde"[\s\S]*data-cal="ir-deportes"/);
  assert.equal(c.pedidas.filter(u => u.pathname === '/calendario/resumen').length, 0);
  await c.click('editar-donde');
  assert.match(c.api.calDonde(), /id="cal-donde"/);
  await c.escribir('cal-donde', 'Gal');
  assert.match(c.sugerencias['cal-sug-donde'].innerHTML, /data-valor="es:autonomia:12"/);
  await c.escribir('cal-donde', 'vig');
  assert.match(c.sugerencias['cal-sug-donde'].innerHTML, /data-valor="es:municipio:36057"[^>]*>Vigo <small>Pontevedra/);
  await c.click('elegir-donde', 'es:municipio:36057', { nombre: 'Vigo' });
  assert.equal(c.ultima().searchParams.get('territorio'), 'es:municipio:36057');
  // El sitio se cambia, no se quita.
  assert.match(c.api.calDonde(), /📍 Vigo ▾/);
  assert.doesNotMatch(c.api.calDonde(), /quitar-donde/);
});

test('la ciudad por defecto es la provincia del primer sitio del tiempo, una vez', async () => {
  const c = contexto({ sitios: [{ nombre: 'Casa', lugar: { lat: 1, lon: 2 } }, { nombre: 'Vigo', lugar: { ine: '36057' } }] });
  await c.abrir();
  assert.equal(c.resumen().get('territorio'), 'es:provincia:36');
  assert.match(c.api.calDonde(), /📍 Pontevedra ▾/);
});

test('sin sitio, la agenda ofrece los de «Mis sitios» y elegir uno la consulta', async () => {
  const c = contexto({ almacen: preferencias({ sitio: null, intereses: { cultura: [], otraCultura: false, deporteLocal: false } }) });
  await c.abrir();
  assert.match(c.api.calContenido(), /data-cal="elegir-donde" data-valor="es:municipio:36057" data-nombre="Vigo">Vigo<\/button>/);
  await c.click('elegir-donde', 'es:municipio:36057', { nombre: 'Vigo' });
  assert.equal(c.resumen().get('territorio'), 'es:municipio:36057');
});

test('la agenda va siempre a su sitio; las competiciones, en Deportes y sin ciudad', async () => {
  const c = contexto({ sitios: [{ nombre: 'Vigo', lugar: { ine: '36057' } }] });
  await c.abrir();
  assert.equal(c.resumen().get('territorio'), 'es:provincia:36');
  // El deporte del sitio: territorio estricto, sin competiciones.
  await c.click('categoria', 'deportes');
  assert.deepEqual([c.resumen().get('temas'), c.resumen().get('territorio'), c.resumen().get('q'), c.resumen().get('local')],
    ['deportes', 'es:provincia:36', null, null]);
  // Deportes: todas las competiciones, sin ciudad.
  await c.deportes();
  assert.deepEqual([c.api.s.vista, c.resumen().get('territorio'), c.resumen().get('temas'), c.resumen().get('q').split(',').length],
    ['deportes', null, null, 34]);
  // Un prefijo de competición abre Deportes con solo esa; uno de tema, la agenda.
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('f1:'));
  await esperar();
  assert.deepEqual([c.api.s.vista, c.api.s.capas, c.resumen().get('q'), c.resumen().get('territorio')], ['deportes', null, 'deporte:f1', null]);
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('teatro:'));
  await esperar();
  assert.deepEqual([c.api.s.vista, c.resumen().get('q'), c.resumen().get('territorio')], ['agenda', 'deporte:teatro', 'es:provincia:36']);
});

test('con un prefijo de tema, la agenda lo enseña como chip pulsado que se quita sin cerrarla', async () => {
  const c = contexto();
  c.buscar.value = 'tenis: jazz';
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario(c.buscar.value));
  await esperar();
  const chips = c.api.calChips();
  assert.match(chips, /data-cal="quitar-prefijo" data-valor="tenis" aria-pressed="true" aria-label="Quitar el filtro Tenis">Tenis ✕</);
  assert.doesNotMatch(chips, /data-cal="categoria"/);
  await c.click('quitar-prefijo', 'tenis');
  assert.deepEqual([c.aplicadas.at(-1), c.api.s.porPrefijo], ['jazz', false]);
});

test('cada vista toma de la orden solo lo suyo; f1:noticias ya no es una orden', async () => {
  const c = contexto({ sitios: [{ nombre: 'Vigo', lugar: { ine: '36057' } }] });
  // Prefijos mixtos: Deportes pide solo la competición, no el teatro de cualquier sitio.
  // Prefijos mixtos: no se elige en silencio; se pregunta qué parte ver y no se pide nada.
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('teatro: f1:'));
  await esperar();
  assert.equal(c.pedidas.filter(u => u.pathname === '/calendario/resumen').length, 0);
  assert.match(c.api.calContenido(), /cal-elegir-parte[\s\S]*data-cal="quedarse" data-valor="deportes" ?>F1 en Deportes<[\s\S]*data-valor="agenda" ?>Teatro en Pontevedra</);
  // Elegir una parte reescribe el buscador sin la otra (texto y fechas se quedan).
  c.buscar.value = 'teatro: f1: desde:hoy';
  await c.click('quedarse', 'deportes');
  assert.equal(c.aplicadas.at(-1), 'f1: desde:hoy');
  c.buscar.value = 'teatro: f1: desde:hoy';
  await c.click('quedarse', 'agenda');
  assert.equal(c.aplicadas.at(-1), 'teatro: desde:hoy');
  // «f1:noticias» ya no es una orden (#354): se avisa como otra selección no reconocida, sin pedir nada.
  const d = contexto({ sitios: [{ nombre: 'Vigo', lugar: { ine: '36057' } }] });
  d.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('f1:noticias'));
  await esperar();
  assert.equal(d.pedidas.filter(u => u.pathname === '/calendario/resumen').length, 0);
  assert.match(d.api.calContenido(), /no reconocida: f1:noticias/);
});

test('con un prefijo de competición no hay capas: «Solo» y «Todas» no las crean', async () => {
  const c = contexto();
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('f1: nba:'));
  await esperar();
  await c.click('solo', 'f1');
  await c.click('capas-todas');
  assert.deepEqual([c.api.s.capas, c.resumen().get('q')], [null, 'deporte:f1,nba']);
  assert.doesNotMatch(c.api.calContenido(), /cal-lateral|data-cal="solo"/);
});

test('Atletismo permite seleccionar los tres calendarios federativos como capas', async () => {
  const c = contexto();
  await c.deportes();
  await c.click('deporte', 'atletismo');
  assert.equal(c.resumen().get('q'), 'deporte:atletismo-rfea,atletismo-fga,atletismo-fca');
  const chips = c.api.calChipsDeportes();
  assert.match(chips, /RFEA/);
  assert.match(chips, /Galicia · FGA/);
  assert.match(chips, /Cataluña · FCA/);
  await c.click('capa', 'atletismo-fga'); await c.click('capa', 'atletismo-fca');
  assert.equal(c.resumen().get('q'), 'deporte:atletismo-fga,atletismo-fca');
});

test('Atletismo raya en el mes lo posterior a la ventana leída de cada federación', async () => {
  const c = contexto();
  c.panel.clientWidth = 1000;
  c.hoy = '2026-10-26';
  await c.deportes();
  await c.click('deporte', 'atletismo');
  // Sin ventana publicada, ningún límite.
  assert.doesNotMatch(c.api.calContenido(), /cal-sin-publicar/);
  c.api.s.meta.fuentes = { ...c.api.s.meta.fuentes, fga: { ventana: { inicio: '2026-10-01', fin: '2026-11-11' } },
    fca: { ventana: { inicio: '2026-10-01', fin: '2026-11-20' } } };
  vaciarDia(c, '2026-11-12');
  const html = c.api.calContenido();
  // Manda la que menos tiene leído (FGA, 11-11); RFEA, sin ventana, no limita.
  assert.doesNotMatch(html.match(/data-valor="2026-11-11"[^>]*/)[0], /cal-sin-publicar/);
  assert.match(html, /class="cal-mg-dia cal-sin-publicar" style="grid-column:4"\s+data-cal="dia" data-valor="2026-11-12"/);
  assert.match(html, /class="cal-nota cal-leyenda-sin-publicar">Rayado: aún sin publicar. El atletismo se recoge/);
});

test('Deportes abierta desde su botón conserva sus capas cuando el buscador se vacía', async () => {
  const c = contexto();
  await c.deportes();
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('f1:'));
  await esperar();
  c.api.actualizarConsultaCalendario(null);
  await esperar();
  assert.deepEqual([c.api.s.vista, c.api.s.capas?.size, c.resumen().get('q').split(',').length], ['deportes', 34, 34]);
});

test('al cambiar de vista no se pintan los datos de la otra ni lo que tenía abierto', async () => {
  const c = contexto();
  await c.deportes();
  c.api.s.desplegado = '2026-10-30~*~GP de México';
  assert.ok(c.api.s.barras.length);
  // Hasta que llega el resumen de la agenda, nada de Deportes: ni barras, ni lista, ni lo desplegado.
  c.api.abrirCalendario(null, 'agenda');
  assert.deepEqual([c.api.s.resumen, c.api.s.barras.length, c.api.s.desplegado, c.api.s.mes], [null, 0, '', null]);
  await esperar();
  assert.doesNotMatch(c.api.calContenido(), /GP de México/);
});

test('un fallo tardío del mes de Deportes no marca error en la agenda ya cargada', async () => {
  // El mes responde 503 en los dos backends, pero solo cuando se abre la puerta.
  let abrir;
  const puerta = new Promise(r => { abrir = r; });
  const c = contexto({ responder: u => u.pathname === '/calendario/resumen' && u.searchParams.get('muestras') === '0'
    ? puerta.then(() => Response.json({ error: 'no' }, { status: 503 })) : api(u) });
  await c.deportes();
  await c.abrir();
  assert.equal(c.api.s.error, '');
  abrir();
  await esperar();
  assert.deepEqual([c.api.s.vista, c.api.s.error], ['agenda', '']);
});

test('preferencias guardadas antes sin sitio: sus intereses no valen para toda España', async () => {
  const c = contexto({ almacen: preferencias({ sitio: null, intereses: { cultura: ['teatro'], otraCultura: true, deporteLocal: true } }) });
  await c.abrir();
  assert.equal(c.api.s.mio, false);
  assert.match(c.api.calContenido(), /cal-pedir-sitio/);
  await c.deportes();
  assert.deepEqual([...c.api.s.capas], ['f1']);
});

test('al cerrar tras cambiar de vista, el foco vuelve al botón de la vista en la que se estaba', async () => {
  const c = contexto();
  const agenda = { isConnected: true }, deportes = { isConnected: true };
  c.api.abrirCalendario(agenda, 'agenda'); await esperar();
  c.api.abrirCalendario(deportes, 'deportes'); await esperar();
  assert.equal(c.api.s.origen, deportes);
});

test('el botón de la otra vista quita los prefijos de agenda del buscador', async () => {
  const c = contexto();
  c.buscar.value = 'f1: carrera';
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('f1: carrera'));
  await esperar();
  assert.equal(c.api.s.vista, 'deportes');
  // Desde Deportes por prefijo, el botón de la agenda la abre limpia.
  c.api.abrirCalendario(null, 'agenda');
  await esperar();
  assert.deepEqual([c.buscar.value, c.aplicadas.at(-1), c.api.s.vista], ['carrera', 'carrera', 'agenda']);
});

test('la ciudad fija la hora (Canarias, la suya) y cada entrada empieza hoy', async () => {
  const c = contexto();
  await c.abrir();
  await c.click('elegir-donde', 'es:municipio:38038', { nombre: 'Santa Cruz de Tenerife' });
  assert.deepEqual([c.resumen().get('territorio'), c.resumen().get('zona')], ['es:municipio:38038', 'Atlantic/Canary']);
  await c.click('elegir-donde', 'es:autonomia:12', { nombre: 'Galicia' });
  assert.equal(c.resumen().get('zona'), 'Europe/Madrid');
  await c.click('dia', '2026-10-29');
  await c.click('cerrar');
  c.api.abrirCalendario(); await esperar();
  assert.equal(c.resumen().get('desde'), '2026-10-25');
});

test('un fallo del primer backend pasa al segundo; un error de la consulta no se repite', async () => {
  const c = contexto({ responder: u => u.hostname === 'cf.test' ? Response.json({ error: 'No activada' }, { status: 503 }) : api(u) });
  await c.abrir();
  assert.deepEqual(c.pedidas.map(u => u.hostname + u.pathname), ['cf.test/calendario/catalogo', 'deno.test/calendario/catalogo',
    'cf.test/calendario/resumen', 'deno.test/calendario/resumen']);
  assert.equal(cantidad(c.api.calContenido()), 21);
  const d = contexto({ responder: u => u.pathname === '/calendario/resumen' ? Response.json({ error: 'x' }, { status: 400 }) : api(u) });
  await d.abrir();
  assert.equal(d.pedidas.filter(u => u.pathname === '/calendario/resumen').length, 1);
  assert.equal(d.api.s.error, 'calError');
});

test('un 429 no pasa al otro backend: avisa de la espera y vuelve a pedir solo al terminar', async () => {
  let limitado = false;
  const c = contexto({ responder: u => limitado && u.pathname === '/calendario/resumen'
    ? new Response(JSON.stringify({ error: 'demasiadas peticiones' }), { status: 429, headers: { 'Retry-After': '30' } }) : api(u) });
  await c.abrir();
  limitado = true;
  await c.click('categoria', 'cultura');
  assert.deepEqual(c.pedidas.slice(-1).map(u => u.hostname + u.pathname), ['cf.test/calendario/resumen']);
  assert.deepEqual([c.api.s.error, c.temporizadores.length], ['calEspera', 1]);
  assert.match(c.t('calEspera', { n: 30 }), /vuelvo a intentarlo en 30 s/);
  // Mientras dura la espera no se pide nada ni se programa otro reintento.
  const antes = c.pedidas.length;
  await c.click('categoria', 'deportes');
  assert.deepEqual([c.pedidas.length, c.temporizadores.length], [antes, 1]);
  // Al terminar, vuelve a pedir lo que se ve.
  limitado = false;
  runInContext('Date.now = () => 8.64e15', c);
  c.temporizadores.shift()(); await esperar();
  assert.deepEqual([c.ultima().pathname, c.resumen().get('temas'), c.api.s.error], ['/calendario/resumen', 'deportes', '']);
});

test('cerrar corta lo que estaba en curso y al volver se pide de nuevo (F12)', async () => {
  let colgar = true;
  const c = contexto({ responder: u => colgar && u.pathname === '/calendario/resumen' ? new Promise(() => {}) : api(u) });
  await c.deportes();
  const controlador = c.api.s.controller;
  c.api.cerrarCalendario(false);
  assert.deepEqual([controlador.signal.aborted, c.api.s.mes, c.api.s.cargando], [true, null, false]);
  colgar = false;
  const antes = c.pedidas.length;
  await c.deportes();
  assert.ok(c.pedidas.slice(antes).some(u => u.pathname === '/calendario/resumen'));
  assert.ok(c.api.s.resumen);
});

test('la temporada sigue el cursor hasta cuatro páginas y avisa si hay más (F07)', async () => {
  let paginas = 0;
  const c = contexto({ responder: u => {
    if (!u.searchParams.get('circuitos')) return api(u);
    paginas++;
    const n = Number(u.searchParams.get('cursor') || 0);
    return { ...META, siguiente: String(n + 50), eventos: Array.from({ length: 50 }, (_, i) =>
      tarjeta('Torneo ' + (n + i), '2026-10-0' + (1 + i % 9), { presentacion: 'prolongada', competiciones: ['wta'] })) };
  } });
  await c.deportes();
  assert.equal(paginas, 0);
  await c.click('temporada');
  assert.deepEqual([paginas, c.api.s.temporada.eventos.length, c.api.s.temporada.parcial], [4, 200, true]);
  assert.match(c.api.calContenido(), /Hay más eventos este mes/);
});

test('desde:hoy es el hoy de la zona del calendario, no el del navegador (F09)', async () => {
  const c = contexto();
  c.hoy = '2026-10-26';
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('teatro: desde:hoy'));
  await esperar();
  assert.equal(c.resumen().get('desde'), '2026-10-26');
});

test('un cancelado se ve en su sitio, tachado y con su aviso; la sesión trae su estado (F06)', async () => {
  const c = contexto({ responder: u => u.pathname === '/calendario/eventos' && u.searchParams.get('chips') ? { ...META, siguiente: null, eventos: [
    tarjeta('Carrera', '2026-10-25', { hora: '14:00', estado: 'cancelado' }), tarjeta('Concierto', '2026-10-25', { hora: '18:00' })] } : api(u) });
  await c.abrir();
  await c.click('ver-dia', '2026-10-25');
  const html = c.api.calContenido();
  const tarjetaDe = nombre => html.match(new RegExp(`<article[^>]*>(?:(?!<article)[\\s\\S])*?${nombre}(?:(?!<article)[\\s\\S])*`))[0];
  assert.match(tarjetaDe('Carrera'), /^<article class="cal-cita cal-anulada">[\s\S]*<p class="cal-aviso">Cancelado<\/p>/);
  assert.match(tarjetaDe('Concierto'), /^<article class="cal-cita">/);
  assert.doesNotMatch(tarjetaDe('Concierto'), /cal-aviso/);
});

test('si falla la renovación se conserva el resumen anterior; otra consulta no lo hereda', async () => {
  let falla = false;
  const c = contexto({ responder: u => falla && u.pathname === '/calendario/resumen'
    ? Response.json({ error: 'caída' }, { status: 503 }) : api(u) });
  await c.abrir();
  falla = true;
  await c.click('renovar');
  assert.equal(c.api.s.error, 'calError');
  assert.equal(cantidad(c.api.calContenido()), 21);
  await c.click('categoria', 'cultura');
  assert.equal(c.api.s.resumen, null);
});

test('sin fecha se pide al pulsar y pagina; el detalle trae lugar, programa y fuente', async () => {
  const c = contexto();
  await c.abrir();
  assert.match(c.api.calContenido(), /data-cal="pendientes"/);
  await c.click('pendientes');
  assert.equal(c.ultima().searchParams.get('pendientes'), '1');
  await c.click('mas-pendientes');
  assert.equal(c.ultima().searchParams.get('cursor'), '20');
  assert.equal((c.api.calContenido().match(/data-valor="~~Pendiente \d+"/g) || []).length, 26);
  await c.click('evento', 'GP de prueba');
  assert.equal(c.ultima().pathname, '/calendario/eventos/GP%20de%20prueba');
  assert.ok(c.dialogo.open);
  assert.match(c.dialogo.innerHTML, /Circuito · Jerez/);
  assert.match(c.dialogo.innerHTML, /Programa<\/h4><ul><li><span>Libres 1/);
  assert.match(c.dialogo.innerHTML, /href="https:\/\/galicia.test\/1"/);
  // Todo a la vista: la fuente al pie, sin desplegable.
  assert.match(c.dialogo.innerHTML, /<footer class="cal-evento-fuente"><p class="cal-nota">Fuente: <a[^>]*href="https:\/\/galicia.test\/1"/);
  assert.doesNotMatch(c.dialogo.innerHTML, /<details/);
});

test('deportes conserva la competición en la lista y simplifica el programa sin perder fechas ni títulos', () => {
  const c = contexto();
  c.evento = { ...tarjeta('GP de Malasia', '2026-10-30', { competiciones: ['motogp', 'motogp'] }),
    fuentes: [], programa: [
      { ...tarjeta('GP de Malasia — Libres 1', '2026-10-30', { hora: '08:00' }),
        programacion: { valor: { cuando: { inicio: extremo('2026-10-30', '08:00'), fin: extremo('2026-10-30', '09:00') } } } },
      tarjeta('GP de Malasia — Carrera', '2026-11-01', { hora: '08:00' }),
      tarjeta('Otra competición — Carrera', '2026-11-01'),
      tarjeta('GP de Malasia — ', '2026-11-01'),
    ] };
  const html = runInContext('calEvento(evento)', c);
  assert.match(html, /cal-etiqueta cal-dep cal-dep-motor">MotoGP<\/span>/);
  assert.equal((html.match(/>MotoGP<\/span>/g) || []).length, 1);
  assert.match(html, /<span>Libres 1<\/span> <span class="cal-cuando">30 oct · 09:00 → 10:00<\/span>/);
  assert.match(html, /<span>Carrera<\/span> <span class="cal-cuando">1 nov · 09:00/);
  assert.match(html, /<span>Otra competición — Carrera<\/span>/);
  assert.match(html, /<span>GP de Malasia — <\/span>/);
  for (const expresion of ['calCita(evento)', "calBarraDia(evento, '2026-10-30')"]){
    assert.match(runInContext(expresion, c), /cal-etiqueta cal-dep cal-dep-motor">MotoGP<\/span>/);
  }
});

test('las sesiones se nombran por su código y sin patrocinio; un GP de varios días da su intervalo, no «sin hora»', () => {
  const c = contexto();
  const sesion = (nombre, tipo, dia, hora) => ({ ...tarjeta(nombre, dia, { hora }), agenda: { rol: 'sesion', tipo_sesion: tipo } });
  c.evento = { ...tarjeta('PETRONAS GRAND PRIX OF MALAYSIA ', '2026-10-30', { competiciones: ['motogp'] }), nombres: { und: 'PETRONAS GRAND PRIX OF MALAYSIA ' },
    fuentes: [], programacion: { valor: { cuando: { inicio: extremo('2026-10-30'), fin: extremo('2026-11-01') } } },
    programa: [sesion('PETRONAS GRAND PRIX OF MALAYSIA — Free Practice Nr. 1', 'FP1', '2026-10-30', '02:45'),
      sesion('PETRONAS GRAND PRIX OF MALAYSIA — Tissot Sprint', 'SPR', '2026-10-31', '07:00'),
      sesion('PETRONAS GRAND PRIX OF MALAYSIA — Grand Prix', 'RAC2', '2026-11-01', '07:00'),
      sesion('PETRONAS GRAND PRIX OF MALAYSIA — Media Day', 'MEDIA', '2026-10-29', '07:00')] };
  const html = runInContext('calEvento(evento)', c);
  assert.match(html, /<h3>GP de Malasia<\/h3>/);
  assert.match(html, /<p class="cal-cuando">30 oct → 1 nov<\/p>/);
  assert.doesNotMatch(html, /Sin hora confirmada|Tissot|PETRONAS/);
  assert.match(html, /<span>Libres 1<\/span>[\s\S]*<span>Sprint<\/span>[\s\S]*<span>Carrera<\/span>[\s\S]*<span>Media Day<\/span>/);
  // Un solo día sin hora sigue siendo «sin hora».
  c.evento.programacion.valor.cuando.fin = extremo('2026-10-30');
  assert.match(runInContext('calHora(evento)', c), /Sin hora confirmada/);
});

test('el chip de una sesión lleva su GP encima y su nombre traducido', () => {
  const c = contexto();
  c.chip = { ...tarjeta('Mexico City Grand Prix — Race', '2026-11-01'), nombres: { und: 'Mexico City Grand Prix — Race' },
    padre: { und: 'Mexico City Grand Prix' }, tipo_sesion: 'Race', hora_muestra: '21:00', competiciones: ['f1'] };
  const html = runInContext('calCita(chip)', c);
  assert.match(html, /cal-padre">GP de Ciudad de México<\/p>[\s\S]*data-cal="desplegar"[^>]*>Carrera<\/button>/);
});

test('en Deportes, lo prolongado son competiciones en curso: filas con competición, sede y fechas, sin la nota de funciones', async () => {
  const torneo = { ...tarjeta('Toray Pan Pacific Open Tennis - Tokyo, JPN', '2026-10-25', { presentacion: 'prolongada', competiciones: ['wta'] }),
    lugar: { nombre: 'TOKYO' } };
  torneo.programacion.valor.cuando = { inicio: extremo('2026-10-24'), fin: extremo('2026-11-01') };
  const c = contexto({ responder: u => u.searchParams.get('presentacion') === 'prolongada' ? { ...META, siguiente: null, eventos: [torneo] } : api(u) });
  await c.deportes();
  c.api.s.mesAbierto = false;
  const clave = '2026-10-25~2026-11-01';
  assert.match(c.api.calContenido(), /▸ En curso estos días/);
  await c.click('curso', clave);
  const html = c.api.calContenido();
  assert.match(html, /<article class="cal-curso-fila"><h3><button[^>]*>Toray Pan Pacific Open Tennis<\/button><\/h3><span class="cal-cuando">24 oct–1 nov<\/span>/);
  assert.match(html, /cal-dep-tenis">WTA<\/span> Tokyo<\/p>/);
  assert.doesNotMatch(html, /función diaria|En cartel|Abre el/);
});

test('un evento de la lista se despliega bajo su tarjeta con todo su detalle; la ficha se pide una vez', async () => {
  const c = contexto();
  await c.abrir();
  const clave = '2026-10-25~~A2026-10-25', abrir = (k, id) => c.click('desplegar', k, { id });
  assert.match(c.api.calContenido(), /data-cal="desplegar" data-valor="2026-10-25~~A2026-10-25" data-id="A2026-10-25" aria-expanded="false">/);
  await abrir(clave, 'A2026-10-25');
  assert.equal(c.ultima().pathname, '/calendario/eventos/A2026-10-25');
  assert.ok(!c.dialogo.open);
  let html = c.api.calContenido();
  // Bajo la tarjeta: cuándo, el lugar del detalle (distinto del de la tarjeta), programa y fuente.
  assert.match(html, /aria-expanded="true"[\s\S]*?<div class="cal-desplegado" id="cal-det-2026-10-25__A2026-10-25">[\s\S]*?Circuito · Jerez[\s\S]*?Programa<\/h4>[\s\S]*?Fuente: <a/);
  assert.equal((html.match(/cal-desplegado/g) || []).length, 1);
  // Cerrar y volver a abrir no pide otra vez la ficha.
  const pedidas = c.pedidas.length;
  await abrir(clave, 'A2026-10-25');
  assert.doesNotMatch(c.api.calContenido(), /cal-desplegado/);
  await abrir(clave, 'A2026-10-25');
  assert.equal(c.pedidas.length, pedidas);
  assert.match(c.api.calContenido(), /cal-desplegado/);
  // Abrir otro cierra el anterior.
  await abrir('2026-10-26~~A2026-10-26', 'A2026-10-26');
  html = c.api.calContenido();
  assert.equal((html.match(/class="cal-desplegado"/g) || []).length, 1);
  assert.match(html, /aria-controls="cal-det-2026-10-26__A2026-10-26"[\s\S]*id="cal-det-2026-10-26__A2026-10-26"/);
  // «Actualizar» cierra el desplegado y olvida las fichas.
  await c.click('renovar');
  assert.deepEqual([c.api.s.desplegado, c.api.s.detalles.size], ['', 0]);
});

test('la inscripción se muestra en el detalle sin ocupar el horario de la competición', () => {
  const c = contexto();
  c.evento = { ...tarjeta('Jornada', '2026-11-07'), fuentes: [],
    atletismo: { valor: { inscripcion: { plazo_textual: 'Hasta el 2/11 a las 20:00 <aviso>',
      enlaces: [{ nombre: 'Inscribirse', url: 'https://federacion.test/inscripcion' }] } } } };
  const html = runInContext('calEventoCuerpo(evento)', c);
  assert.match(html, /<h4>Inscripción<\/h4>/);
  assert.match(html, /20:00 &lt;aviso/);
  assert.doesNotMatch(html, /<aviso>/);
  assert.match(html, /href="https:\/\/federacion.test\/inscripcion"/);
  assert.doesNotMatch(runInContext('calHoraCita(evento)', c), /20:00|2\/11/);
});

test('Nivel II avisa cuando solo se conoce el día publicado', () => {
  const c = contexto();
  c.evento = { ...tarjeta('Control', '2026-11-07'), fuentes: [],
    atletismo: { valor: { duracion_confirmada: false } } };
  assert.match(runInContext('calEventoCuerpo(evento)', c), /Duración y programa sin confirmar/);
  c.evento.atletismo = { variantes: [
    { valor: { duracion_confirmada: false }, procedencia: { fuente: 'rfea' } },
    { valor: { duracion_confirmada: true }, procedencia: { fuente: 'fga' } }
  ] };
  assert.doesNotMatch(runInContext('calEventoCuerpo(evento)', c), /Duración y programa sin confirmar/);
});

test('en atletismo solo avisan las fechas discrepantes, no la descripción de la sede', () => {
  const c = contexto();
  c.evento = { ...tarjeta('Compartida', '2026-11-15'), fuentes: [], atletismo: { valor: {} },
    lugar: { valor: { nombre: 'Barcelona' }, conflicto: true } };
  assert.doesNotMatch(runInContext('calEventoCuerpo(evento)', c), /cal-aviso/);
  c.evento.programacion = { ...c.evento.programacion, conflicto: true };
  assert.match(runInContext('calEventoCuerpo(evento)', c), /datos discrepantes/);
  delete c.evento.atletismo;
  c.evento.programacion = { ...c.evento.programacion, conflicto: false };
  assert.match(runInContext('calEventoCuerpo(evento)', c), /datos discrepantes/);
});

test('con fechas en conflicto el detalle muestra las de cada federación', () => {
  const c = contexto();
  const variante = (fuente, inicio, fin) => ({ valor: {}, procedencia: { fuente },
    programacion: { modalidad: 'puntual', cuando: { inicio: extremo(inicio), fin: extremo(fin) } } });
  c.evento = { ...tarjeta('Short track', '2026-12-05'), fuentes: [], atletismo: { valor: {}, variantes: [
    variante('rfea', '2026-12-05', '2026-12-06'), variante('fca', '2026-12-05', null),
    variante('fga', '2026-12-05', null)] } };
  assert.doesNotMatch(runInContext('calEventoCuerpo(evento)', c), /fca/);
  c.evento.programacion = { ...c.evento.programacion, conflicto: true };
  const html = runInContext('calEventoCuerpo(evento)', c);
  const dia5 = runInContext("calFecha('2026-12-05')", c), dia6 = runInContext("calFecha('2026-12-06')", c);
  assert.ok(html.includes(`<p class="cal-nota">rfea: ${dia5} → ${dia6}</p>`));
  assert.ok(html.includes(`<p class="cal-nota">fca · fga: ${dia5}</p>`));
  // Días distintos de un solo día no se confunden («sin hora») y una variante
  // sin programación no oculta la fecha conocida de otra.
  c.evento.atletismo.variantes = [variante('rfea', '2026-12-05', null), variante('fca', '2026-12-06', null)];
  const distintos = runInContext('calEventoCuerpo(evento)', c);
  assert.ok(distintos.includes(`rfea: ${dia5}<`) && distintos.includes(`fca: ${dia6}<`));
  c.evento.atletismo.variantes = [variante('rfea', '2026-12-05', null), { valor: {}, procedencia: { fuente: 'fca' } }];
  assert.ok(runInContext('calEventoCuerpo(evento)', c).includes(`rfea: ${dia5}<`));
});

test('la cita compartida conserva inscripciones por fuente aunque difieran los metadatos', () => {
  const c = contexto();
  c.evento = { ...tarjeta('Compartida', '2026-11-15'), fuentes: [], atletismo: {
    valor: null, conflicto: true, variantes: [
      { valor: { categorias: [{ nombre: 'Ruta' }] }, procedencia: { fuente: 'rfea' } },
      { valor: { inscripcion: { plazo_textual: 'Hasta el 10/11', enlaces: [
        { nombre: 'Inscripción FGA', url: 'https://atletismo.gal/inscripcion' }] } }, procedencia: { fuente: 'fga' } }
    ] } };
  const html = runInContext('calEventoCuerpo(evento)', c);
  assert.match(html, /Hasta el 10\/11/);
  assert.match(html, /Inscripción FGA/);
  assert.match(html, /fga/);
  assert.doesNotMatch(runInContext('calHoraCita(evento)', c), /10\/11/);
});

test('moverse por semanas y meses reutiliza los formatos de fecha de la interfaz', async () => {
  let construidos = 0;
  const c = contexto({ intl: { DateTimeFormat: function(...args){ construidos++; return new Intl.DateTimeFormat(...args); } } });
  await c.abrir();
  for (let i = 0; i < 5; i++) for (const accion of ['siguiente', 'mes', 'siguiente', 'mes']){
    await c.click(accion); c.api.calContenido();
  }
  assert.ok(construidos <= 10, `se crearon ${construidos} formatos`);
  const antes = construidos;
  c.ACCES.lang = 'en';
  assert.match(c.api.calContenido(), /title="Monday"/);
  assert.ok(construidos > antes);
});

test('una cita enlaza sus resultados hasta hoy; la futura y la anulada, no', () => {
  const c = contexto();
  c.evento = { id: 'a', competiciones: ['primera'], nombres: { und: 'Sevilla at Alavés' }, programacion: { valor: { cuando: { inicio: {} } } } };
  assert.match(runInContext('calCita(evento, "2020-01-05")', c), /data-cal="ver-resultados" data-valor="primera" class="cal-resultados" data-fecha="2020-01-05" data-id="espn:resultados\/primera"/);
  assert.doesNotMatch(runInContext('calCita(evento, "2099-01-05")', c), /ver-resultados/);
  c.evento.estado = 'cancelado';
  assert.doesNotMatch(runInContext('calCita(evento, "2020-01-05")', c), /ver-resultados/);
});

test('el partido de hoy enlaza sus resultados al empezar, no antes', () => {
  const c = contexto();
  const inicio = Date.now() + 3600e3;
  c.evento = { id: 'a', competiciones: ['primera'], nombres: { und: 'Sevilla — Alavés' },
    programacion: { valor: { cuando: { inicio: { instante: new Date(inicio).toISOString() } } } } };
  const hoy = runInContext('calHoy()', c);
  assert.doesNotMatch(runInContext(`calCita(evento, "${hoy}")`, c), /ver-resultados/);
  runInContext(`Date.now = () => ${inicio}`, c);
  assert.match(runInContext(`calCita(evento, "${hoy}")`, c), /ver-resultados/);
});

test('Deportes enlaza la vista general; con una competición, sus resultados y su tabla', () => {
  const c = contexto();
  c.accionesCompeticion = () => [{ tipo: 'resultados', texto: 'Resultados', orden: 'resultados:nba' }, { tipo: 'calendario', texto: 'Calendario', orden: 'calendario:nba' }];
  runInContext("CALENDARIO.capas = new Set(['primera', 'nba'])", c);
  assert.match(runInContext('calEnlacesDeportes()', c), /data-valor="deportes:"/);
  runInContext("CALENDARIO.capas = new Set(['nba'])", c);
  const uno = runInContext('calEnlacesDeportes()', c);
  assert.match(uno, /data-valor="resultados:nba"/);
  assert.doesNotMatch(uno, /calendario:nba/);
});


// ‹ › en Deportes salta las semanas vacías con el filtro; con semanas llenas,
// el paso de siempre. El resumen simulado solo tiene citas en `dias`.
const conCitasEn = dias => u => {
  const r = api(u);
  if (u.pathname !== '/calendario/resumen') return r;
  const vacio = { cantidad: 0, citas: 0, programas: 0, en_curso: 0, chips: 0, categorias: {}, competiciones: {}, muestras: [] };
  return { ...r, dias: r.dias.map(d => dias.includes(d.dia) ? d : { ...d, ...vacio }) };
};
const sondeos = c => c.pedidas.filter(u => u.pathname === '/calendario/resumen' && u.searchParams.get('muestras') === '0').map(u => u.searchParams);
// Deportes abre con el mes desplegado; el salto es de la semana (el mes plegado).
const deportesSemana = async c => { await c.deportes(); c.api.s.mesAbierto = false; };

test('‹ › en Deportes salta semanas vacías hasta la cita más cercana y lo anuncia', async () => {
  const c = contexto({ responder: conCitasEn(['2026-10-28', '2026-10-30', '2026-11-24']) });
  await deportesSemana(c);
  await c.click('solo', 'champions');
  // Del domingo 25 a la semana siguiente, que tiene citas: el paso de siempre.
  await c.click('siguiente'); await esperar();
  assert.deepEqual([c.api.s.fecha, c.api.s.salto], ['2026-10-26', '']);
  assert.deepEqual([sondeos(c).at(-1).get('desde'), sondeos(c).at(-1).get('hasta')], ['2026-10-26', '2026-12-07']);
  // La siguiente está vacía: hasta el martes 24, que se elige y se pide.
  await c.click('siguiente'); await esperar();
  assert.equal(c.api.s.fecha, '2026-11-24');
  assert.match(c.api.s.salto, /^Sin citas hasta el martes, 24 de noviembre/);
  assert.equal(c.resumen().get('desde'), '2026-11-24');
  assert.equal(c.resumen().get('q'), 'deporte:champions');
  // Hacia atrás, la semana de la última cita, desde su primera (el 28, no el 30).
  await c.click('anterior'); await esperar();
  assert.equal(c.api.s.fecha, '2026-10-28');
  assert.match(c.api.s.salto, /^Sin citas desde el miércoles, 28 de octubre/);
  // Otro clic quita el aviso.
  await c.click('capas-todas'); await esperar();
  assert.equal(c.api.s.salto, '');
});

test('‹ › sin citas en el horizonte, con el mes abierto o en la agenda: el paso de siempre', async () => {
  let c = contexto({ responder: conCitasEn([]) });
  await deportesSemana(c);
  let antes = sondeos(c).length;
  await c.click('siguiente'); await esperar();
  // Dos consultas de 42 días y, sin nada, la semana siguiente.
  assert.deepEqual(sondeos(c).slice(antes).map(u => u.get('desde')), ['2026-10-26', '2026-12-07']);
  assert.deepEqual([c.api.s.fecha, c.api.s.salto, c.api.s.saltando], ['2026-10-26', '', false]);
  c = contexto({ responder: conCitasEn(['2026-11-24']) });
  await c.deportes();
  c.api.s.mesAbierto = true;
  await c.click('siguiente'); await esperar();
  assert.notEqual(c.api.s.fecha, '2026-11-24');
  assert.equal(c.api.s.salto, '');
  c = contexto({ responder: conCitasEn(['2026-11-24']) });
  await c.abrir();
  antes = sondeos(c).length;
  await c.click('siguiente'); await esperar();
  assert.deepEqual([c.api.s.fecha, sondeos(c).length - antes], ['2026-10-26', 0]);
});

test('una competición del catálogo que el cuadro no lleva sale por su prefijo, con su deporte, y se puede seguir', async () => {
  const responder = u => {
    const r = api(u);
    if (u.pathname !== '/calendario/resumen' || !u.searchParams.get('q')?.includes('feb-segunda')) return r;
    return { ...r, barras: [], dias: r.dias.map(d => ({ ...d, competiciones: { 'feb-segunda': { citas: 4, programas: 0, en_curso: 0 } } })) };
  };
  const c = contexto({ responder });
  await c.deportes();
  assert.doesNotMatch(c.resumen().get('q'), /feb-segunda/);
  assert.doesNotMatch(c.api.calChipsDeportes(), /Segunda FEB/);
  c.buscar.value = 'feb-segunda:';
  c.api.actualizarConsultaCalendario(consulta.leerConsultaCalendario('feb-segunda:')); await esperar();
  assert.equal(c.resumen().get('q'), 'deporte:feb-segunda');
  // Antes de cargar las citas del día, el grupo ya está y dice cuántas hay.
  const dia = runInContext(`calDiaDeportes({ dia: '2026-10-27', cantidad: 4, citas: 4, programas: 0, en_curso: 0, categorias: {},
    competiciones: { 'feb-segunda': { citas: 4, programas: 0, en_curso: 0 } } })`, c);
  assert.match(dia, /cal-dep-baloncesto/);
  assert.match(dia, /Segunda FEB 4/);
  await c.click('seguir', 'feb-segunda');
  assert.deepEqual([...runInContext('calPreferencias().competiciones', c)], ['feb-segunda']);
});
