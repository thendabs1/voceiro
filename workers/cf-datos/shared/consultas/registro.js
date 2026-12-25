// Generado desde shared/consultas/registro.js por scripts/sync-workers.mjs. No editar.
// Prefijos de consultas puntuales. No seleccionan noticias ni agenda.
export const CONSULTAS = {
  libro: ['libro', 'llibre', 'liburua', 'book'],
  autor: ['autor', 'autora', 'egilea', 'author'],
  pelicula: ['pelicula', 'película', 'pel·lícula', 'filme', 'filma', 'film', 'movie'],
  serie: ['serie', 'sèrie', 'series', 'telesaila'],
  clasificacion: ['clasificacion', 'clasificación', 'clasificacións', 'classificacio', 'classificació', 'sailkapena', 'standings'],
  resultados: ['resultados', 'resultats', 'emaitzak', 'results'],
  partido: ['partido', 'partit', 'partida', 'match'],
  deportes: ['deportes', 'esports', 'kirolak', 'sports'],
  contexto: ['contexto', 'context', 'testuingurua', 'wiki'],
};

export const PREFIJOS_CONSULTAS = Object.fromEntries(
  Object.entries(CONSULTAS).flatMap(([tipo, alias]) => alias.map(a => [a, tipo])),
);

// Solo circuitos con equivalencia conocida. El calendario conserva sus ámbitos.
export const ESPN = {
  primera: ['soccer', 'esp.1'], segunda: ['soccer', 'esp.2'],
  'copa-del-rey': ['soccer', 'esp.copa_del_rey'], champions: ['soccer', 'uefa.champions'],
  'liga-f': ['soccer', 'esp.w.1'],
  supercopa: ['soccer', 'esp.super_cup'], 'copa-de-la-reina': ['soccer', 'esp.copa_de_la_reina'],
  'europa-league': ['soccer', 'uefa.europa'], 'conference-league': ['soccer', 'uefa.europa.conf'],
  'champions-femenina': ['soccer', 'uefa.wchampions'],
  'nations-league': ['soccer', 'uefa.nations'], 'mundial-femenino': ['soccer', 'fifa.wwc'],
  'europeo-sub21': ['soccer', 'uefa.euro_u21'],
  nba: ['basketball', 'nba'], wnba: ['basketball', 'wnba'],
  f1: ['racing', 'f1'],
  atp: ['tennis', 'atp'], wta: ['tennis', 'wta'],
};

// Traen fases y no días (calendarType=list): se navega por meses y sus partidos
// pueden llevar eliminatoria.
export const TORNEOS_ESPN = new Set(['copa-del-rey', 'champions', 'supercopa', 'copa-de-la-reina',
  'europa-league', 'conference-league', 'champions-femenina',
  'nations-league', 'mundial-femenino', 'europeo-sub21']);

// Selecciones: los países, en español. ESPN traduce con lang=es menos estos; el
// sufijo U21 sobra, lo dice la competición. La misma tabla está en agenda/espn.py.
export const SELECCIONES_ESPN = new Set(['nations-league', 'mundial-femenino', 'europeo-sub21']);
const PAISES = { 'North Macedonia': 'Macedonia del Norte', Algeria: 'Argelia', Morocco: 'Marruecos',
  Malawi: 'Malaui', Belgium: 'Bélgica', Croatia: 'Croacia', Czechia: 'Chequia',
  England: 'Inglaterra', France: 'Francia', Germany: 'Alemania', Greece: 'Grecia',
  Italy: 'Italia', Norway: 'Noruega', Poland: 'Polonia', Spain: 'España' };
export function nombreSeleccion(nombre) {
  const pais = nombre.replace(/\s+(?:U-?21|sub-?21)$/i, '');
  return Object.hasOwn(PAISES, pais) ? PAISES[pais] : pais;
}

// Capacidades acreditadas por competición. Standings es una tabla, nunca un cuadro.
export const CAPACIDADES_ESPN = {
  primera: ['resultados', 'partido', 'clasificacion'],
  segunda: ['resultados', 'partido', 'clasificacion'],
  'copa-del-rey': ['resultados', 'partido'],
  champions: ['resultados', 'partido', 'clasificacion'],
  'liga-f': ['resultados', 'partido'],
  supercopa: ['resultados', 'partido'], 'copa-de-la-reina': ['resultados', 'partido'],
  'europa-league': ['resultados', 'partido', 'clasificacion'],
  'conference-league': ['resultados', 'partido', 'clasificacion'],
  'champions-femenina': ['resultados', 'partido', 'clasificacion'],
  'nations-league': ['resultados', 'partido', 'clasificacion'],
  'mundial-femenino': ['resultados', 'partido', 'clasificacion'],
  'europeo-sub21': ['resultados', 'partido', 'clasificacion'],
  nba: ['resultados', 'partido', 'clasificacion'],
  wnba: ['resultados', 'partido', 'clasificacion'],
  f1: ['clasificacion'],
  atp: ['resultados', 'partido'], wta: ['resultados', 'partido'],
};
export const admiteConsultaESPN = (tipo, codigo) => Object.hasOwn(CAPACIDADES_ESPN, codigo)
  && CAPACIDADES_ESPN[codigo].includes(tipo);

// Resultados por sesión; la clasificación F1 sigue en ESPN. Moto2 y Moto3 salen
// de la misma API que MotoGP.
export const MOTOR = { f1: 'openf1', motogp: 'motogp', moto2: 'motogp', moto3: 'motogp' };
export const admiteConsultaMotor = (tipo, codigo) => tipo === 'resultados' && Object.hasOwn(MOTOR, codigo);

// Baloncesto en sus API oficiales, solo resultados. `<código>:resultados` es la lista de
// un día; `euroliga:partido/<temporada>/<número>`, la ficha: la letra dice cuál de las dos es.
export const BALONCESTO = new Set(['euroliga', 'eurocup', 'acb']);
export const admiteConsultaBaloncesto = (tipo, codigo) => tipo === 'resultados' && BALONCESTO.has(codigo);
export function leerIdBaloncesto(id) {
  const lista = /^([a-z]+):resultados$/.exec(id || '');
  if (lista) return BALONCESTO.has(lista[1]) ? { codigo: lista[1], lista: true } : null;
  const p = /^euroliga:partido\/([EU]\d{4})\/([1-9]\d{0,3})$/.exec(id || '');
  return p && { codigo: p[1][0] === 'U' ? 'eurocup' : 'euroliga', lista: false, temporada: p[1], partido: p[2] };
}

// Panel de resultados de una tarjeta: su competición en el día que se mira. Sin
// partido exacto: fútbol y WTA no traen referencias con las que cruzar la ficha.
// ESPN agrupa NBA y WNBA por día de EE. UU.; la madrugada de Madrid cae en el anterior.
const ZONA_RESULTADOS = { nba: 'America/New_York', wnba: 'America/New_York' };
export function destinoResultados(tarjeta, dia) {
  const codigo = (tarjeta.competiciones || []).find(c => admiteConsultaBaloncesto('resultados', c)
    || admiteConsultaMotor('resultados', c) || admiteConsultaESPN('resultados', c));
  if (!codigo) return null;
  const id = BALONCESTO.has(codigo) ? `${codigo}:resultados`
    : MOTOR[codigo] ? `${MOTOR[codigo]}:resultados/${codigo}` : `espn:resultados/${codigo}`;
  const instante = tarjeta.programacion?.valor?.cuando?.inicio?.instante, zona = ZONA_RESULTADOS[codigo];
  return { id, codigo, fecha: zona && instante ? new Intl.DateTimeFormat('en-CA',
    { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instante)) : dia };
}
