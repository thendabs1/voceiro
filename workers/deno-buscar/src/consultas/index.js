import { CONSULTAS, ESPN, TORNEOS_ESPN, SELECCIONES_ESPN, admiteConsultaESPN, admiteConsultaMotor, admiteConsultaBaloncesto, leerIdBaloncesto } from '../shared/consultas/registro.js';
import * as normalizar from './normalizar.js';
import { normalizarPartido } from './partido.js';
import { crearTenis, leerIdTenis } from './tenis.js';
import { FUENTE_EUROLIGA, FUENTE_EUROCUP, urlJuegoEuroliga, partidoEuroliga, crearEuroliga } from './euroliga.js';
import { FUENTE_ACB, crearACB } from './acb.js';
import { crearMotor } from './motor.js';
import { leerIdMotor, FUENTES_MOTOR } from './motor-normalizar.js';
import { crearPresupuestoMotor } from './presupuesto-motor.js';
import { diaUTC, vecinosConContiguos, diaPorDefecto, medianocheSiguiente, ladoPorPeriodos } from './dias.js';

const DIA = 86400;
const IDIOMAS = new Set(['es', 'gl', 'ca', 'eu', 'en']);
const UA = 'Voceiro/1.0 (+https://thendabs1.github.io/voceiro/; consultas puntuales)';
const OL = 'https://openlibrary.org';
const TMDB = 'https://api.themoviedb.org/3';
const fallo = (mensaje, status = 503) => Object.assign(new Error(mensaje), { status });

// Presupuestos por instancia, como el límite por IP. No son cuotas globales
// entre réplicas. Open Library se serializa para espaciar también las fichas.
export function crearPresupuesto({ ahora = Date.now, dormir = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const motor = crearPresupuestoMotor({ ahora, dormir });
  let cola = Promise.resolve(), pendientes = 0, ultima = -Infinity, dia = '', cuenta = 0;
  return async (proveedor, tarea, maxDiario = 1000) => {
    if (proveedor === 'espn') {
      const hoy = new Date(ahora()).toISOString().slice(0, 10);
      if (hoy !== dia) { dia = hoy; cuenta = 0; }
      if (cuenta >= maxDiario) throw fallo('Presupuesto diario de ESPN agotado');
      cuenta++;
    }
    if (proveedor !== 'openlibrary') return motor(proveedor, tarea);
    if (pendientes >= 6) throw fallo('Presupuesto de Open Library ocupado');
    pendientes++;
    const trabajo = cola.then(async () => {
      const espera = ultima + 1000 - ahora();
      if (espera > 0) await dormir(espera);
      ultima = ahora();
      return tarea();
    });
    cola = trabajo.catch(() => {});
    try { return await trabajo; } finally { pendientes--; }
  };
}

const FUENTES = {
  libro: ['Open Library', OL, 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  autor: ['Open Library', OL, 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  pelicula: ['TMDB', 'https://www.themoviedb.org', 'Condiciones de TMDB', 'https://www.themoviedb.org/terms-of-use'],
  serie: ['TMDB', 'https://www.themoviedb.org', 'Condiciones de TMDB', 'https://www.themoviedb.org/terms-of-use'],
  clasificacion: ['ESPN', 'https://www.espn.com', 'Condiciones de ESPN', 'https://disneytermsofuse.com/'],
  resultados: ['ESPN', 'https://www.espn.com', 'Condiciones de ESPN', 'https://disneytermsofuse.com/'],
  partido: ['ESPN', 'https://www.espn.com', 'Condiciones de ESPN', 'https://disneytermsofuse.com/'],
  contexto: ['Wikipedia + Wikidata', 'https://www.wikipedia.org', 'CC BY-SA', 'https://creativecommons.org/licenses/by-sa/4.0/'],
};

const FUENTES_BALONCESTO = { euroliga: FUENTE_EUROLIGA, eurocup: FUENTE_EUROCUP, acb: FUENTE_ACB };

// Dependencias inyectables: los tests no acceden a red ni esperan al reloj real.
export function crearConsultas({ fetch: descargar = (...args) => fetch(...args), ahora = Date.now,
  abrirCache = () => caches.open('voceiro-consultas-v1'),
  entorno = nombre => globalThis.Deno?.env.get(nombre), presupuesto = crearPresupuesto({ ahora }) } = {}) {
  const enCurso = new Map();
  const motor = crearMotor({ pedir, ahora, abrirCache });
  // Lo programado caduca en su saque, no una hora después: así el panel ofrece
  // Actualizar en cuanto puede haber marcador. Un saque que se retrasa se vigila
  // cada minuto durante una hora.
  const hastaSaque = (partidos, tope) => Math.min(tope, ...partidos.filter(p => p.estado === 'programado')
    .map(p => Date.parse(p.inicio)).filter(i => i > ahora() - 3600e3)
    .map(i => Math.max(60, Math.ceil((i - ahora()) / 1000))));
  // Los países, en español en todo lo que se pide de una selección.
  const rutasSelecciones = [...SELECCIONES_ESPN].map(c => `/${ESPN[c].join('/')}/`);
  function enEspanol(href) {
    const u = new URL(href);
    if (rutasSelecciones.some(r => u.pathname.includes(r))) for (const k of ['lang', 'region']) u.searchParams.set(k, 'es');
    return u.href;
  }
  async function pedir(proveedor, url) {
    if (proveedor === 'espn') url = enEspanol(url);
    const headers = { 'User-Agent': UA, Accept: 'application/json' };
    if (proveedor === 'tmdb') {
      const token = entorno('TMDB_API_READ_ACCESS_TOKEN');
      if (!token) throw fallo('TMDB sin credencial');
      headers.Authorization = `Bearer ${token}`;
    }
    const configurado = Number(entorno('ESPN_MAX_PETICIONES_DIA') ?? 1000);
    const max = Number.isInteger(configurado) && configurado >= 0 ? configurado : 1000;
    return presupuesto(proveedor, async () => {
      const r = await descargar(url, { headers, signal: AbortSignal.timeout(['euroliga', 'acb'].includes(proveedor) ? 15000 : 8000) });
      // OpenF1 responde 404 «No results found» a una consulta vacía (un año sin calendario).
      if (r.status === 404 && proveedor === 'openf1' && ['/v1/session_result', '/v1/sessions'].includes(new URL(url).pathname)) return [];
      if (!r.ok) throw fallo(`${proveedor}: respuesta ${r.status}`);
      const d = await r.json();
      if (!d || typeof d !== 'object' || d.error || d.errors || d.success === false) throw fallo(`${proveedor}: respuesta no válida`);
      return d;
    }, max);
  }

  function url(base, params) {
    const u = new URL(base);
    u.search = new URLSearchParams(params);
    return u.href;
  }

  const tenis = crearTenis({ pedir, abrirCache, ahora });
  const euroliga = crearEuroliga({ pedir, abrirCache, ahora, hastaSaque });
  const acb = crearACB({ pedir, abrirCache, ahora, hastaSaque });

  // Índice diario de ESPN (calendarType=day): `leagues[0].calendar` son los días con
  // partidos de la temporada de la fecha pedida. Champions y Copa traen fases, no días.
  const sumarDia = (dia, paso) => diaUTC(Date.parse(dia) + paso * 864e5);
  function indiceESPN(d) {
    const l = d.leagues?.[0];
    if (l?.calendarType !== 'day' || !Array.isArray(l.calendar)) return null;
    const dia = x => typeof x === 'string' && normalizar.fechaResultadosValida(x.slice(0, 10)) ? x.slice(0, 10) : null;
    const [desde, hasta] = [dia(l.calendarStartDate), dia(l.calendarEndDate)];
    return { dias: [...new Set(l.calendar.filter(x => typeof x === 'string').map(x => x.slice(0, 10))
      .filter(normalizar.fechaResultadosValida))].sort(), temporada: l.season?.year ?? null,
    desde, hasta, antes: desde && sumarDia(desde, -1), despues: hasta && sumarDia(hasta, 1) };
  }
  const marcadorESPN = recurso => async dia => {
    const d = await pedir('espn', dia ? url(recurso, { dates: dia.replaceAll('-', '') }) : recurso);
    if (!Array.isArray(d.events)) throw fallo('ESPN: marcador no válido');
    if (dia && d.day?.date && d.day.date !== dia) throw fallo('ESPN: fecha distinta de la solicitada');
    return d;
  };
  function fichaESPN(scoreboard, codigo, dia, extra) {
    const partidos = normalizar.resultados(scoreboard, codigo, dia);
    const enJuego = partidos.partidos.some(p => p.estado === 'en_juego') || scoreboard.events.some(e => e.status?.type?.state === 'in');
    return { ficha: { ...partidos, ...extra }, ttl: enJuego ? 60 : hastaSaque(partidos.partidos, 3600), vacio: !partidos.partidos.length };
  }
  async function resultadosESPN(codigo, recurso, fecha) {
    const hoy = diaUTC(ahora()), vistos = [];
    const indiceDe = d => { const i = indiceESPN(d); if (i) vistos.push(i); return i; };
    const marcador = marcadorESPN(recurso);
    // La temporada contigua sale del día anterior a su inicio o posterior a su final;
    // la que ya se vio en esta consulta no se pide otra vez. Si ESPN devuelve la
    // misma, no hay otra publicada.
    const contigua = indice => async paso => {
      const dia = paso < 0 ? indice.antes : indice.despues;
      if (!dia) return undefined;
      const otro = vistos.find(i => i.desde && i.hasta && i.desde <= dia && dia <= i.hasta) || indiceDe(await marcador(dia));
      return otro ? otro.temporada === indice.temporada ? [] : otro.dias : undefined;
    };
    let scoreboard = await marcador(fecha), indice = indiceDe(scoreboard), dia = fecha, desplazada = false;
    if (!fecha) {
      const propio = normalizar.fechaResultadosValida(scoreboard.day?.date) ? scoreboard.day.date : null;
      // El día de ESPN vale si no es futuro y tiene partidos: de madrugada en Europa
      // conserva la jornada de anoche de la NBA.
      if (!indice || (propio && propio <= hoy && scoreboard.events.length)) {
        dia = propio;
        desplazada = Boolean(indice && dia < hoy && !indice.dias.includes(hoy));
      } else {
        ({ dia, desplazada } = await diaPorDefecto(indice.dias, hoy, contigua(indice)));
        scoreboard = await marcador(dia); indice = indiceDe(scoreboard);
      }
    }
    const dias = dia && indice ? await vecinosConContiguos(indice.dias, dia, contigua(indice)) : {};
    return fichaESPN(scoreboard, codigo, dia, { ...dias, ...(desplazada ? { desplazada } : {}) });
  }

  // Champions, Copa y demás torneos (TORNEOS_ESPN, calendarType=list) traen fases, no días: su índice son los días
  // con partidos del marcador del mes (`dates=AAAAMM`), en caché de origen. Hay meses
  // vacíos dentro de la temporada (Copa, noviembre de 2025) y hasta cuatro seguidos en
  // verano, así que cada lado recorre hasta seis meses.
  const MESES = 6, mesesEnCurso = new Map();
  const mesDe = dia => dia.slice(0, 7).replace('-', '');
  // Sin Date.UTC, que lee los años 0-99 como 1900-1999. Fuera de 0000-9999, null.
  const sumarMes = (mes, paso) => {
    const n = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(4)) - 1 + paso;
    return n < 0 || n >= 120000 ? null : String(Math.floor(n / 12)).padStart(4, '0') + String(n % 12 + 1).padStart(2, '0');
  };
  async function diasDelMes(codigo, recurso, mes) {
    const req = new Request(`https://voceiro.invalid/consulta/origen-espn-mes/v1/${codigo}/${mes}`), cache = await abrirCache();
    const hit = await cache.match(req);
    if (hit) {
      const datos = await hit.json();
      if (datos.caduca > ahora()) return datos.dias;
    }
    // Las consultas simultáneas del mismo mes comparten la descarga.
    if (mesesEnCurso.has(req.url)) return mesesEnCurso.get(req.url);
    const trabajo = (async () => {
      const d = await pedir('espn', url(recurso, { dates: mes, limit: '1000' }));
      if (!Array.isArray(d.events)) throw fallo('ESPN: marcador no válido');
      const dias = [...new Set(d.events.map(e => typeof e?.date === 'string' ? e.date.slice(0, 10) : null)
        .filter(normalizar.fechaResultadosValida))].sort();
      // Un mes pasado ya no cambia; el actual y los futuros ganan partidos con los sorteos.
      const ttl = mes < mesDe(diaUTC(ahora())) ? DIA : 3600;
      await cache.put(req, Response.json({ dias, caduca: ahora() + ttl * 1000 })).catch(() => {});
      return dias;
    })();
    mesesEnCurso.set(req.url, trabajo);
    try { return await trabajo; } finally { mesesEnCurso.delete(req.url); }
  }
  async function resultadosPorMes(codigo, recurso, fecha) {
    const meses = new Map();
    const periodo = dia => paso => {
      const mes = sumarMes(mesDe(dia), paso);
      if (!mes) return [];
      if (!meses.has(mes)) meses.set(mes, diasDelMes(codigo, recurso, mes));
      return meses.get(mes);
    };
    let dia = fecha, desplazada = false;
    if (!fecha) {
      // Sin fecha, ESPN propone el próximo partido de la Copa: no se salta al futuro.
      // Si no se puede leer el índice, hoy.
      dia = diaUTC(ahora());
      const actual = await periodo(dia)(0).catch(() => null);
      const anterior = actual && !actual.includes(dia) ? await ladoPorPeriodos(dia, -1, periodo(dia), MESES) : null;
      if (anterior) [dia, desplazada] = [anterior, true];
    }
    const scoreboard = await marcadorESPN(recurso)(dia);
    const anterior = await ladoPorPeriodos(dia, -1, periodo(dia), MESES);
    const siguiente = await ladoPorPeriodos(dia, 1, periodo(dia), MESES);
    return fichaESPN(scoreboard, codigo, dia, { anterior, siguiente, ...(desplazada ? { desplazada } : {}) });
  }

  async function producir(tipo, texto, id, idioma, fecha) {
    if (leerIdMotor(id) || (!id && admiteConsultaMotor(tipo, texto))) return motor(texto, id, fecha);
    if (['resultados', 'partido'].includes(tipo) && ['atp', 'wta'].includes(texto)) return tenis({ tipo, id, circuito: texto, fecha });
    const wp = `https://${idioma}.wikipedia.org`;
    if (!id) {
      if (admiteConsultaBaloncesto(tipo, texto)) {
        return { candidatos: [{ id: `${texto}:resultados`, titulo: texto, detalle: tipo,
          anio: null, imagen: null, enlace: FUENTES_BALONCESTO[texto].url }] };
      }
      if (tipo === 'partido') {
        const circuito = ESPN[texto].join('/');
        const d = await pedir('espn', `https://site.api.espn.com/apis/site/v2/sports/${circuito}/scoreboard`);
        if (!Array.isArray(d.events)) throw fallo('ESPN: marcador no válido');
        const partidos = normalizar.resultados(d, texto).partidos;
        return { candidatos: partidos.filter(p => p.id).map(p => ({ id: p.id,
          titulo: `${p.local || 'Por determinar'} · ${p.visitante || 'Por determinar'}`, detalle: p.marcador ? `${p.marcador.local ?? '—'}–${p.marcador.visitante ?? '—'}` : null,
          inicio: p.inicio, ...(p.sin_hora ? { sin_hora: true } : {}), estado: p.estado, anio: null, imagen: null, enlace: FUENTES.partido[1] })),
          ttl: partidos.some(p => p.estado === 'en_juego') ? 60 : 900 };
      }
      if (tipo === 'clasificacion' || tipo === 'resultados') {
        return { candidatos: [{ id: `espn:${tipo}/${texto}`, titulo: texto, detalle: tipo,
          anio: null, imagen: null, enlace: FUENTES[tipo][1] }] };
      }
      if (tipo === 'libro' || tipo === 'autor') {
        const ruta = tipo === 'libro' ? '/search.json' : '/search/authors.json';
        const d = await pedir('openlibrary', url(OL + ruta, { q: texto, limit: '20',
          ...(tipo === 'libro' ? { fields: 'key,title,author_key,author_name,first_publish_year,edition_count,language,cover_i' } : {}) }));
        return { candidatos: normalizar[tipo === 'libro' ? 'libros' : 'autores'](d) };
      }
      if (tipo === 'pelicula' || tipo === 'serie') {
        const ruta = tipo === 'pelicula' ? 'movie' : 'tv';
        const d = await pedir('tmdb', url(`${TMDB}/search/${ruta}`, { query: texto, language: idioma, include_adult: 'false' }));
        return { candidatos: normalizar.audiovisuales(d, tipo) };
      }
      return { candidatos: normalizar.paginas(await pedir('wikipedia', url(`${wp}/w/rest.php/v1/search/page`, { q: texto, limit: '10' })), idioma) };
    }
    const valor = id.slice(id.indexOf(':') + 1);
    const cancha = leerIdBaloncesto(id);
    if (cancha?.lista) return cancha.codigo === 'acb' ? acb(fecha) : euroliga(cancha.codigo, fecha);
    if (cancha) {
      const { temporada, partido } = cancha;
      const ficha = partidoEuroliga(await pedir('euroliga', urlJuegoEuroliga(temporada, partido)), temporada, partido, ahora());
      return { ficha, ttl: ficha.estado === 'final' ? 3600 : hastaSaque([ficha], 900) };
    }
    if (tipo === 'partido') {
      const [, codigo, evento] = valor.split('/');
      const [deporte, liga] = ESPN[codigo];
      const d = await pedir('espn', `https://site.api.espn.com/apis/site/v2/sports/${deporte}/${liga}/summary?event=${evento}`);
      const ficha = normalizarPartido(d, codigo, deporte, liga, evento);
      const seccion = deporte === 'soccer' ? 'soccer/match' : `${codigo}/game`;
      return { ficha, enlace: `https://www.espn.com/${seccion}/_/gameId/${evento}`,
        ttl: ficha.estado === 'en_juego' ? 60 : ficha.estado === 'final' ? 3600 : hastaSaque([ficha], 900) };
    }
    if (tipo === 'libro') {
      const obra = await pedir('openlibrary', `${OL}/works/${valor}.json`);
      if (!obra.title) throw fallo('Open Library: obra no válida');
      const meta = await pedir('openlibrary', url(`${OL}/search.json`, { q: `key:/works/${valor}`,
        fields: 'key,title,author_key,author_name,first_publish_year,edition_count,language,cover_i', limit: '1' }));
      const exacta = meta.docs.find(d => d.key === `/works/${valor}`);
      const ficha = normalizar.libro(obra, exacta);
      if (!ficha.autores.length) ficha.autores = (obra.authors || []).map(a => ({ id: `openlibrary:${a.author.key.split('/').pop()}`, nombre: null }));
      return { ficha, incompleto: !exacta };
    }
    if (tipo === 'autor') {
      const datos = await pedir('openlibrary', `${OL}/authors/${valor}.json`);
      if (!datos.name) throw fallo('Open Library: autor no válido');
      const obras = await pedir('openlibrary', `${OL}/authors/${valor}/works.json?limit=10`);
      return { ficha: normalizar.autor(datos, obras) };
    }
    if (tipo === 'pelicula' || tipo === 'serie') {
      const d = await pedir('tmdb', url(`${TMDB}/${valor}`, { language: idioma,
        append_to_response: `${tipo === 'serie' ? 'aggregate_credits' : 'credits'},watch/providers` }));
      if (!d.id || !(d.title || d.name)) throw fallo('TMDB: ficha no válida');
      return { ficha: normalizar.audiovisual(d, tipo), incompleto: !d['watch/providers'] };
    }
    if (tipo === 'clasificacion' || tipo === 'resultados') {
      const codigo = valor.split('/')[1];
      const circuito = ESPN[codigo].join('/');
      const recurso = `https://site.api.espn.com/apis/site/v2/sports/${circuito}/scoreboard`;
      if (tipo === 'resultados') return (TORNEOS_ESPN.has(codigo) ? resultadosPorMes : resultadosESPN)(codigo, recurso, fecha);
      const scoreboard = await pedir('espn', recurso);
      if (!Array.isArray(scoreboard.events)) throw fallo('ESPN: marcador no válido');
      const partidos = normalizar.resultados(scoreboard, codigo);
      const enJuego = partidos.partidos.some(p => p.estado === 'en_juego') || (scoreboard.events || []).some(e => e.status?.type?.state === 'in');
      const d = await pedir('espn', `https://site.api.espn.com/apis/v2/sports/${circuito}/standings`);
      if (!Array.isArray(d.children) && !d.standings) throw fallo('ESPN: clasificación no válida');
      const ficha = normalizar.clasificacion(d, codigo, ESPN[codigo][0]);
      return { ficha, ttl: enJuego ? 60 : 900, vacio: !ficha.grupos.length };
    }
    const resumen = await pedir('wikipedia', `${wp}/api/rest_v1/page/summary/${encodeURIComponent(valor)}`);
    if (!resumen.title || typeof resumen.extract !== 'string') throw fallo('Wikipedia: resumen no válido');
    let entidad;
    if (resumen.wikibase_item) {
      const d = await pedir('wikidata', url('https://www.wikidata.org/w/api.php', {
        action: 'wbgetentities', ids: resumen.wikibase_item, props: 'claims', format: 'json',
      }));
      entidad = d.entities?.[resumen.wikibase_item];
      if (!entidad || entidad.missing !== undefined) throw fallo('Wikidata: entidad no disponible');
    }
    return { ficha: normalizar.contexto(resumen, entidad), incompleto: !entidad || resumen.type === 'disambiguation' };
  }

  return async function handleConsulta(url, cabeceras = {}) {
    let tipo = url.searchParams.get('tipo') || null;
    const id = url.searchParams.get('id');
    const idioma = url.searchParams.get('idioma') || 'es';
    const fecha = url.searchParams.get('fecha');
    let texto = (url.searchParams.get('texto') || '').trim().replace(/\s+/g, ' ');
    const responder = (datos, status, ttl = 0) => new Response(JSON.stringify(datos), { status, headers: {
      ...cabeceras, 'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': ttl > 0 ? `public, max-age=${ttl}` : 'no-store',
    } });
    try {
      if (!IDIOMAS.has(idioma)) throw fallo('Idioma no admitido', 400);
      if (url.pathname === '/consulta/ficha') {
        const motor = leerIdMotor(id);
        if (motor) { tipo = motor.lista ? 'resultados' : 'partido'; texto = motor.competicion; }
        else if (/^openlibrary:OL\d+[WA]$/.test(id || '')) tipo = id.endsWith('W') ? 'libro' : 'autor';
        else if (/^tmdb:(movie|tv)\/[1-9]\d*$/.test(id || '')) tipo = id.startsWith('tmdb:movie/') ? 'pelicula' : 'serie';
        else if (leerIdBaloncesto(id)) { const b = leerIdBaloncesto(id); tipo = b.lista ? 'resultados' : 'partido'; texto = b.codigo; }
        else if (/^espn:(clasificacion|resultados)\/[a-z0-9-]+$/.test(id || '')) {
          const partes = id.slice(5).split('/'); tipo = partes[0]; texto = partes[1];
        } else if (/^espn:partido\/[a-z0-9-]+\/[1-9]\d{0,11}$/.test(id || '')) {
          tipo = 'partido'; texto = id.split('/')[1];
        } else if (leerIdTenis(id)) { tipo = 'partido'; texto = leerIdTenis(id).circuito;
        } else if (/^wikipedia:[^\x00-\x1f]{1,250}$/.test(id || '')) tipo = 'contexto';
        else throw fallo('Identificador no válido', 400);
      } else if (id || !texto || texto.length > 250 || !Object.hasOwn(CONSULTAS, tipo)) throw fallo('Tipo o texto no válido', 400);
      // Con ID manda el ID: `texto` no debe cambiar proveedor ni atribución.
      const cancha = id ? leerIdBaloncesto(id)?.codigo : Object.hasOwn(FUENTES_BALONCESTO, texto) ? texto : null;
      if ((tipo === 'clasificacion' || tipo === 'resultados' || tipo === 'partido') && !leerIdMotor(id) && !(!id && admiteConsultaMotor(tipo, texto))) {
        if (cancha) {
          if (!id && !admiteConsultaBaloncesto(tipo, texto)) throw fallo('Consulta no disponible para esta competición', 400);
        } else {
          if (!Object.hasOwn(ESPN, texto)) throw fallo('Competición sin equivalencia ESPN', 400);
          if (!admiteConsultaESPN(tipo, texto)) throw fallo('Consulta no disponible para esta competición', 400);
          if (tipo === 'partido' && ['atp', 'wta'].includes(texto) && id && !leerIdTenis(id)) throw fallo('Identificador de tenis no válido', 400);
        }
      }
      if (fecha !== null && (tipo !== 'resultados' || url.pathname !== '/consulta/ficha'
          || !normalizar.fechaResultadosValida(fecha))) throw fallo('Fecha de resultados no válida', 400);
      const propia = cancha ? FUENTES_BALONCESTO[cancha]
        : FUENTES_MOTOR[leerIdMotor(id)?.proveedor || (!id && admiteConsultaMotor(tipo, texto) ? texto === 'f1' ? 'openf1' : 'motogp' : '')];
      const [fuente, enlace, nombre, licenciaUrl] = propia
        ? [propia.nombre, propia.url, propia.licencia, propia.licencia_url] : FUENTES[tipo];
      const base = { tipo, estado: 'ok', candidatos: [], ficha: null, fuente, enlace,
        licencia: nombre ? { nombre, enlace: licenciaUrl } : null, atribucion: propia ? propia.nombre : tipo === 'contexto' ? 'Wikipedia (autores en el historial) y Wikidata (CC0)'
          : tipo === 'pelicula' || tipo === 'serie' ? 'TMDB; JustWatch' : fuente,
        consultado: new Date(ahora()).toISOString(), caduca: null, incompleto: false };
      const clave = new URL('/consulta/cache', url);
      clave.search = new URLSearchParams({ v: '4', idioma, ...(id ? { id } : { tipo, texto }), ...(fecha ? { fecha } : {}) });
      const req = new Request(clave);
      const cache = await abrirCache();
      const hit = await cache.match(req);
      if (hit) {
        const datos = await hit.json();
        const restante = Math.floor((Date.parse(datos.caduca) - ahora()) / 1000);
        if (restante > 0) {
          const r = responder(datos, 200, restante); r.headers.set('X-Cache', 'HIT'); return r;
        }
      }
      if (enCurso.has(req.url)) return (await enCurso.get(req.url)).clone();
      const produccion = (async () => {
        try {
          const inicio = ahora();
          const { ttl: propio = tipo === 'pelicula' || tipo === 'serie' ? DIA : tipo === 'clasificacion' || tipo === 'resultados' || tipo === 'partido' ? 900 : 7 * DIA,
            vacio = false, ...datos } = await producir(tipo, texto, id, idioma, fecha);
          // Sin fecha, la lista es la del día en que empezó la consulta: no pasa de su
          // medianoche, aunque las esperas del proveedor la crucen (entonces no se guarda).
          const ttl = tipo === 'resultados' && !fecha ? Math.min(propio, Math.floor((medianocheSiguiente(inicio) - ahora()) / 1000)) : propio;
          const cuerpo = { ...base, ...datos, caduca: new Date(ahora() + Math.max(ttl, 0) * 1000).toISOString() };
          if (cuerpo.ficha?.fuente) {
            const f = cuerpo.ficha.fuente;
            Object.assign(cuerpo, { fuente: f.nombre, enlace: f.url, atribucion: f.nombre,
              licencia: f.licencia ? { nombre: f.licencia, enlace: f.licencia_url } : null });
          }
          if (vacio || (!cuerpo.ficha && !cuerpo.candidatos.length)) cuerpo.estado = 'vacio';
          const r = responder(cuerpo, 200, ttl);
          if (ttl > 0) await cache.put(req, r.clone()).catch(() => {});
          return r;
        } catch (e) {
          return responder({ ...base, estado: 'no_disponible', incompleto: true, motivo: String(e.message).slice(0, 160) }, 200);
        }
      })();
      enCurso.set(req.url, produccion);
      try { return (await produccion).clone(); }
      finally { enCurso.delete(req.url); }
    } catch (e) {
      return responder({ tipo, estado: e.status === 400 ? 'vacio' : 'no_disponible', candidatos: [], ficha: null,
        fuente: FUENTES[tipo]?.[0] || null, enlace: FUENTES[tipo]?.[1] || null, licencia: null, atribucion: null,
        consultado: new Date(ahora()).toISOString(), caduca: null, incompleto: true, motivo: String(e.message).slice(0, 160) }, e.status === 400 ? 400 : 200);
    }
  };
}

export const handleConsulta = crearConsultas();
