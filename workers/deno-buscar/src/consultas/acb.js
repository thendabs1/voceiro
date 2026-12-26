import { fechaResultadosValida } from './normalizar.js';
import { diaUTC, vecinosConContiguos, diaPorDefecto } from './dias.js';

export const FUENTE_ACB = { nombre: 'acb.com', url: 'https://acb.com/es/calendario', licencia: null, licencia_url: null };
export const URL_ACB = 'https://api2.acb.com/api/seasondata/Calendar/season-calendar?competitionId=1';
// Los estados que declara su propia web. NOT_SCHEDULED lleva una fecha de relleno.
const ESTADOS = { NOT_STARTED: 'programado', STARTED: 'en_juego', FINALIZED: 'final', POSTPONED: 'aplazado', SUSPENDED: 'suspendido' };
const texto = v => typeof v === 'string' && v.trim() ? v.trim().slice(0, 160) : null;
const puntos = v => Number.isInteger(v) && v >= 0 ? String(v) : null;

// Partidos con fecha de la temporada en curso, la única que sirve la ACB.
export function partidosACB(datos) {
  if (!Array.isArray(datos?.rounds) || !Array.isArray(datos.teams) || datos.selectedFilters?.competition !== 1) throw new Error('ACB: calendario no válido');
  const nombres = new Map(datos.teams.map(e => [e.id, texto(e.fullName)]));
  return datos.rounds.flatMap(r => r.matches).filter(p => p.matchStatus !== 'NOT_SCHEDULED').map(p => {
    if (!fechaResultadosValida(p.startDateTime?.slice(0, 10)) || !Number.isFinite(Date.parse(p.startDateTime))) throw new Error('ACB: fecha no válida');
    const estado = Object.hasOwn(ESTADOS, p.matchStatus) ? ESTADOS[p.matchStatus] : 'desconocido';
    // Sin empezar, el marcador es 0–0. Sin ficha propia: la lista ya trae todo lo que hay.
    return { id: null, inicio: p.startDateTime, estado, local: nombres.get(p.homeTeamId) ?? null, visitante: nombres.get(p.awayTeamId) ?? null,
      marcador: ['en_juego', 'final', 'suspendido'].includes(estado) ? { local: puntos(p.homeScore), visitante: puntos(p.awayScore) } : null };
  }).sort((a, b) => a.inicio.localeCompare(b.inicio));
}

export function crearACB({ pedir, abrirCache, ahora, hastaSaque }) {
  let enCurso = null;
  const vida = partidos => partidos.some(p => p.estado === 'en_juego') ? 60 : hastaSaque(partidos, 3600);
  // Una sola respuesta (337 KB) para todos los días: dura un minuto con partidos en juego.
  async function temporada() {
    const req = new Request('https://voceiro.invalid/consulta/origen-acb/v1'), cache = await abrirCache();
    const hit = await cache.match(req);
    if (hit) {
      const d = await hit.json();
      if (d.caduca > ahora()) return d;
    }
    enCurso ??= (async () => {
      const crudo = await pedir('acb', URL_ACB), partidos = partidosACB(crudo);
      const year = crudo.availableFilters?.seasons?.find(s => s.id === crudo.selectedFilters.season)?.seasonStartYear ?? null;
      const d = { partidos, temporada: year, caduca: ahora() + vida(partidos) * 1000 };
      await cache.put(req, Response.json(d)).catch(() => {});
      return d;
    })().finally(() => { enCurso = null; });
    return enCurso;
  }
  return async fecha => {
    const { partidos, temporada: year, caduca } = await temporada();
    const dias = [...new Set(partidos.map(p => p.inicio.slice(0, 10)))].sort();
    // No sirve otras temporadas: más allá no hay nada que ofrecer.
    const contigua = async () => [];
    let dia = fecha || diaUTC(ahora()), desplazada = false;
    if (!fecha) ({ dia, desplazada } = await diaPorDefecto(dias, dia, contigua));
    const suyos = partidos.filter(p => p.inicio.slice(0, 10) === dia);
    const ficha = { competicion: 'acb', temporada: year, fecha: dia, fuente: FUENTE_ACB, partidos: suyos,
      ...await vecinosConContiguos(dias, dia, contigua), ...(desplazada ? { desplazada } : {}) };
    return { ficha, ttl: Math.max(1, Math.ceil((caduca - ahora()) / 1000)), vacio: !suyos.length };
  };
}
