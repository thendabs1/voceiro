import { fechaResultadosValida } from './normalizar.js';
import { diaUTC, vecinosConContiguos, diaPorDefecto } from './dias.js';

// Euroliga y Eurocup, en la misma API: la letra de la temporada (E2026, U2026) dice cuál.
const fuente = codigo => ({ nombre: 'EuroLeague Basketball', url: `https://www.euroleaguebasketball.net/${codigo === 'eurocup' ? 'eurocup' : 'euroleague'}/`, licencia: null, licencia_url: null });
export const FUENTE_EUROLIGA = fuente('euroliga'), FUENTE_EUROCUP = fuente('eurocup');
const competicionDe = temporada => temporada[0] === 'U' ? 'eurocup' : 'euroliga';
const fuenteDe = temporada => temporada[0] === 'U' ? FUENTE_EUROCUP : FUENTE_EUROLIGA;
const texto = v => typeof v === 'string' && v.trim() ? v.trim().slice(0, 160) : null;
const puntos = v => Number.isInteger(v) && v >= 0 ? String(v) : null;

export const temporadaEuroliga = (fecha, letra = 'E') => `${letra}${Number(fecha.slice(0, 4)) - (Number(fecha.slice(5, 7)) < 7 ? 1 : 0)}`;
export const urlJuegosEuroliga = temporada => `https://api-live.euroleague.net/v2/competitions/${temporada[0]}/seasons/${temporada}/games`;
export const urlJuegoEuroliga = (temporada, codigo) => `${urlJuegosEuroliga(temporada)}/${codigo}`;

const referencia = juego => Number.isInteger(juego?.gameCode) && juego.gameCode > 0
  && /^[EU]\d{4}$/.test(juego.season?.code || '')
  && juego.identifier === `${juego.season.code}_${juego.gameCode}`
  ? `euroliga:partido/${juego.season.code}/${juego.gameCode}` : null;

function validar(juego, temporada) {
  if (!referencia(juego) || juego.season.code !== temporada || !fechaResultadosValida(juego.utcDate?.slice(0, 10))
      || !Number.isFinite(Date.parse(juego.utcDate)) || !juego.local || !juego.road) {
    throw new Error('EuroLeague: identidad, fecha o equipos no válidos');
  }
}

const equipo = lado => lado?.club?.isVirtual ? null : texto(lado?.club?.name);
const marcador = juego => juego.played === true
  ? { local: puntos(juego.local.score), visitante: puntos(juego.road.score) } : null;

function parciales(juego) {
  if (juego.played !== true) return [];
  const local = juego.local.partials || {}, visitante = juego.road.partials || {};
  const periodos = [1, 2, 3, 4].map(n => [n, local[`partials${n}`], visitante[`partials${n}`]]);
  const extras = Object.keys(local.extraPeriods || {}).filter(k => /^[1-9]\d*$/.test(k)
    && Object.hasOwn(visitante.extraPeriods || {}, k)).sort((a, b) => Number(a) - Number(b));
  for (const n of extras.slice(0, 8)) periodos.push([4 + Number(n), local.extraPeriods[n], visitante.extraPeriods[n]]);
  return periodos.flatMap(([periodo, a, b]) => puntos(a) != null && puntos(b) != null
    ? [{ periodo, local: puntos(a), visitante: puntos(b) }] : []);
}

// Sin `played` solo se sabe que aún no ha empezado si su hora es futura; después
// podría estar en juego, y el listado no lo dice.
const estado = (juego, ahora) => juego.played === true ? 'final'
  : Date.parse(juego.utcDate) > ahora ? 'programado' : 'desconocido';

function partido(juego, ahora) {
  return {
    id: referencia(juego), inicio: juego.utcDate, estado: estado(juego, ahora),
    local: equipo(juego.local), visitante: equipo(juego.road), marcador: marcador(juego),
  };
}

export function resultadosEuroliga(datos, fecha, temporada, ahora) {
  if (!Array.isArray(datos?.data)) throw new Error('EuroLeague: listado no válido');
  const partidos = datos.data.filter(juego => juego.utcDate?.slice(0, 10) === fecha).map(juego => {
    validar(juego, temporada);
    return partido(juego, ahora);
  }).sort((a, b) => a.inicio.localeCompare(b.inicio));
  return { competicion: competicionDe(temporada), temporada: Number(temporada.slice(1)), fecha, fuente: fuenteDe(temporada), partidos };
}

export function partidoEuroliga(juego, temporada, codigo, ahora) {
  validar(juego, temporada);
  if (juego.gameCode !== Number(codigo)) throw new Error('EuroLeague: partido distinto del solicitado');
  return {
    ...partido(juego, ahora), competicion: competicionDe(temporada), temporada: Number(temporada.slice(1)),
    reloj: null, lugar: texto(juego.venue?.name), ciudad: null,
    estadisticas: [], incidencias: [], alineaciones: [], parciales: parciales(juego), jugadores: [], destacados: [],
    fuente: fuenteDe(temporada),
  };
}

// La temporada entera (unos 750 KB) da el índice de días y lo ya jugado: se guarda seis
// horas, solo con lo que se lee. Un día con algo por acabar pide además su jornada (23 KB).
const ladoCompacto = l => l && { score: l.score, club: l.club && { name: l.club.name, isVirtual: l.club.isVirtual } };
const compacto = j => ({ gameCode: j?.gameCode, identifier: j?.identifier, season: j?.season && { code: j.season.code },
  round: j?.round, utcDate: j?.utcDate, played: j?.played, local: ladoCompacto(j?.local), road: ladoCompacto(j?.road) });
const diasEuroliga = datos => [...new Set(datos.data.map(j => j.utcDate?.slice(0, 10)).filter(fechaResultadosValida))].sort();

export function crearEuroliga({ pedir, abrirCache, ahora, hastaSaque }) {
  const enCurso = new Map();
  async function juegos(temporada) {
    const req = new Request(`https://voceiro.invalid/consulta/origen-euroliga/v2/${temporada}`);
    const cache = await abrirCache();
    const hit = await cache.match(req);
    if (hit) {
      const d = await hit.json();
      if (d.caduca > ahora()) return d.datos;
    }
    if (enCurso.has(req.url)) return enCurso.get(req.url);
    const tarea = (async () => {
      const d = await pedir('euroliga', urlJuegosEuroliga(temporada));
      if (!Array.isArray(d?.data)) throw new Error('EuroLeague: listado no válido');
      const datos = { data: d.data.map(compacto) };
      await cache.put(req, Response.json({ datos, caduca: ahora() + 6 * 3600e3 })).catch(() => {});
      return datos;
    })();
    enCurso.set(req.url, tarea);
    try { return await tarea; } finally { enCurso.delete(req.url); }
  }
  // Los partidos de un día: los guardados, si están todos acabados o aún no toca.
  async function delDia(datos, temporada, dia) {
    const suyos = datos.data.filter(j => j.utcDate?.slice(0, 10) === dia);
    if (dia > diaUTC(ahora()) || suyos.every(j => j.played)) return datos;
    const jornadas = [...new Set(suyos.map(j => j.round).filter(Number.isInteger))];
    const nuevos = [];
    for (const n of jornadas) {
      const d = await pedir('euroliga', `${urlJuegosEuroliga(temporada)}?roundNumber=${n}`);
      if (!Array.isArray(d?.data) || !d.data.length) throw new Error('EuroLeague: jornada no válida');
      nuevos.push(...d.data);
    }
    return jornadas.length ? { data: nuevos } : datos;
  }
  return async (codigo, fecha) => {
    const letra = codigo === 'eurocup' ? 'U' : 'E';
    const de = dia => temporadaEuroliga(dia, letra);
    // En julio cambia la temporada: un lado sin días se busca en la contigua.
    const contigua = dia => async paso => diasEuroliga(await juegos(letra + (Number(de(dia).slice(1)) + paso)));
    let dia = fecha || diaUTC(ahora()), desplazada = false;
    let temporada = de(dia), datos = await juegos(temporada);
    if (!fecha) {
      ({ dia, desplazada } = await diaPorDefecto(diasEuroliga(datos), dia, contigua(dia)));
      if (de(dia) !== temporada) { temporada = de(dia); datos = await juegos(temporada); }
    }
    const dias = await vecinosConContiguos(diasEuroliga(datos), dia, contigua(dia));
    const ficha = { ...resultadosEuroliga(await delDia(datos, temporada, dia), dia, temporada, ahora()), ...dias, ...(desplazada ? { desplazada } : {}) };
    return { ficha, ttl: hastaSaque(ficha.partidos, 900), vacio: !ficha.partidos.length };
  };
}
