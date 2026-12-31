// shared/estadisticas/comparar.js
// Comparar dos o tres medios. Sin DOM ni red: recibe sus ficheros
// `palabras-medio-DOMINIO.json` y, para los titulares por día, las series del
// índice. Todo va en proporción a lo que publica cada medio.

import { suma, porMil, ventaja } from './numeros.js?v=7bb291ecc9';

export const MAX_MEDIOS = 3;
const MIN_HORAS = 100;       // titulares con hora para enseñar el reparto
const MIN_SECCIONES = 50;    // titulares para enseñar las secciones
const MIN_TITULARES = 300;   // titulares para sacar palabras propias
const MIN_CASOS = 8;
const VENTAJA = 3;

// Días en los que hay dato de todos: comparar semanas distintas mezclaría lo
// que pasó con cómo lo cuenta cada uno. series: [[n | null por día]].
function diasComunes(series){
  const largo = Math.max(0, ...series.map(s => s.length));
  return Array.from({ length: largo }, (_, i) => i)
    .filter(i => series.length > 0 && series.every(s => s[i] != null));
}

// Titulares por día. `ritmo` es cada día frente a su propia media (100 = un
// día suyo cualquiera), sobre los días comunes o, si no hay, los suyos: así caben en la misma gráfica
// un medio de 60 titulares y otro de 400. Un hueco sigue siendo null; con media
// cero no hay proporción que dar y `ritmo` es null entero.
export function titularesPorDia(series){
  const comunes = diasComunes(series);
  return {
    comunes,
    medios: series.map(s => {
      const dias = comunes.length ? comunes : diasComunes([s]);
      const media = dias.length ? suma(dias.map(i => s[i])) / dias.length : null;
      return { media, ritmo: media ? s.map(n => n == null ? null : 100 * n / media) : null };
    }),
  };
}

// Reparto por horas en % de los titulares con hora de cada medio: hay medios
// que no la dan y no por eso publican a las 0. porHora: 24 números o null.
export function repartoHoras(porHora){
  const total = porHora ? suma(porHora) : 0;
  if (!total) return { estado: 'sin_datos', total: 0, horas: null };
  if (total < MIN_HORAS) return { estado: 'pocos', total, horas: null };
  return { estado: 'ok', total, horas: porHora.map(n => 100 * (n || 0) / total) };
}

// La misma sección con otro nombre en la dirección de la noticia.
const SECCIONES = {
  mundo: 'internacional', world: 'internacional', mon: 'internacional',
  nacional: 'espana', catalunya: 'cataluna', esports: 'deportes', esport: 'deportes',
  opinio: 'opinion', politica: 'politica', cultures: 'cultura', societat: 'sociedad',
  successos: 'sucesos', gizartea: 'sociedad', kirolak: 'deportes', iritzia: 'opinion',
};
// La dirección no lleva tildes; aquí se enseña solo prensa de España.
const TILDES = { andalucia: 'andalucía', aragon: 'aragón', cataluna: 'cataluña', economia: 'economía', educacion: 'educación', espana: 'españa',
  futbol: 'fútbol', gastronomia: 'gastronomía', leon: 'león', loteria: 'lotería', loterias: 'loterías', musica: 'música', opinion: 'opinión',
  politica: 'política', tecnologia: 'tecnología', television: 'televisión', videos: 'vídeos' };
export const nombreSeccion = s => s.split('-').map(p => Object.hasOwn(TILDES, p) ? TILDES[p] : p).join(' ');
const IDIOMA_EN_RUTA = /^(es|ca|gl|eu|en)$/;

// Secciones en % de los titulares de cada medio. `secciones` puede
// traer solo las primeras: de lo que falta se sabe que como mucho iguala a la
// menor que sí está (`hasta`, en %), no que sea cero. Con `secciones_completas`
// sí lo es.
export function repartoSecciones(ficheros){
  const listas = ficheros.map(({ secciones, titulares, secciones_completas: completas }) => {
    const juntas = new Map();
    for (const [nombre, n] of Object.entries(secciones || {})){
      if (IDIOMA_EN_RUTA.test(nombre)) continue;
      const s = Object.hasOwn(SECCIONES, nombre) ? SECCIONES[nombre] : nombre;
      juntas.set(s, (juntas.get(s) || 0) + n);
    }
    if (!(titulares > 0) || !juntas.size) return { estado: 'sin_datos', juntas };
    if (titulares < MIN_SECCIONES) return { estado: 'pocos', juntas: new Map() };
    return { estado: 'ok', juntas, titulares, tope: completas ? 0 : Math.min(...Object.values(secciones)) };
  });
  const nombres = new Set(listas.flatMap(l => [...l.juntas.keys()]));
  const filas = [...nombres].map(seccion => ({
    seccion,
    medios: listas.map(l => {
      if (l.estado !== 'ok') return null;
      const n = l.juntas.get(seccion);
      return n != null || !l.tope ? { pct: 100 * (n || 0) / l.titulares } : { hasta: 100 * l.tope / l.titulares };
    }),
  }));
  const mayor = f => Math.max(0, ...f.medios.map(m => m?.pct || 0));
  filas.sort((a, b) => mayor(b) - mayor(a) || a.seccion.localeCompare(b.seccion));
  return { estados: listas.map(l => l.estado), filas };
}

// De una lista ya ordenada ({clave, n}), sin repetir palabra. Si la mitad de
// las veces que sale «real» es por «real zaragoza», cuenta la expresión, que se
// entiende; y de «pedro sánchez» y «sánchez» se queda la primera.
function sinRepetir(lista, max){
  const partes = x => x.clave.split(' ').filter(p => p.length > 2);
  const largas = lista.filter(x => x.clave.includes(' '));
  const cubierta = x => !x.clave.includes(' ')
    && largas.some(e => e.n >= x.n / 2 && e.clave.split(' ').includes(x.clave));
  const usadas = new Set(), out = [];
  for (const x of lista){
    if (cubierta(x)) continue;
    const ps = partes(x);
    if (ps.some(p => usadas.has(p))) continue;
    ps.forEach(p => usadas.add(p));
    out.push(x);
    if (out.length === max) break;
  }
  return out;
}

// Palabras que cada medio usa más que CADA UNO de los otros elegidos. No es lo
// mismo que `propias`, que lo compara con los de su grupo. Lo que no está en
// `palabras` salió menos de `minimo` veces, no cero: cuenta con ese tope, para
// que faltar no dé ventaja, y se devuelve en `menosDe`. Entre idiomas distintos
// saldría el diccionario, no los asuntos: solo nombres propios (`soloNombres`).
// El sexto valor de cada fila dice si la palabra vale para esto («directo» o
// «euros» no dicen de qué se habla); lo decide Python.
// Cada palabra: { clave, texto, n, porMil, compartida, otros: [{dominio, n,
// porMil, menosDe}] }, con `compartida` de 0 a 1: los que ese día llevaba
// también otro medio, sin saber cuál.
export function palabrasPropias(ficheros, max = 6){
  const medios = [...new Map(ficheros.map(f => [f.dominio, f])).values()];
  const estados = Object.fromEntries(medios.map(f =>
    [f.dominio, !f.titulares ? 'sin_datos' : f.titulares < MIN_TITULARES ? 'pocos' : 'ok']));
  const vivos = medios.filter(f => estados[f.dominio] === 'ok');
  const soloNombres = new Set(vivos.map(f => f.l)).size > 1;
  if (vivos.length < 2) return { estado: 'pocos', estados, soloNombres, medios: {} };
  const tablas = vivos.map(f => new Map(f.palabras.map(p => [p[0], p])));
  const listas = vivos.map((f, i) => {
    const lista = [];
    for (const [clave, texto, n, compartidos, nombre, dice] of f.palabras){
      if (n < MIN_CASOS || dice === 0 || (soloNombres && !nombre)) continue;
      const otros = vivos.flatMap((o, j) => {
        if (j === i) return [];
        const c = tablas[j].get(clave)?.[2];
        return [{ dominio: o.dominio, total: o.titulares, n: c ?? 0, hasta: c ?? Math.min(o.minimo - 1, o.titulares) }];
      });
      const fuerza = Math.min(...otros.map(o => ventaja(n, f.titulares, o.hasta, o.total)));
      if (fuerza < VENTAJA) continue;
      lista.push({
        clave, texto, n, fuerza, porMil: porMil(n, f.titulares), compartida: compartidos / n,
        otros: otros.map(o => ({ dominio: o.dominio, n: o.n, porMil: porMil(o.n, o.total),
          ...(o.hasta > o.n && { menosDe: porMil(o.hasta + 1, o.total) }) })),
      });
    }
    lista.sort((a, b) => b.fuerza - a.fuerza || a.clave.localeCompare(b.clave));
    return [f.dominio, sinRepetir(lista, max)];
  });
  return { estado: 'ok', estados, soloNombres, medios: Object.fromEntries(listas) };
}
