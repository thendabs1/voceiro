// shared/estadisticas/comparar.js
// Comparar dos o tres medios. Sin DOM ni red: recibe recuentos ya sacados
// (ver numeros.js). Todo va en proporción a lo que publica cada medio.

import { suma, porMil, titularesDe, casosDe, parteCompartida, ventaja, sinRepetir } from './numeros.js';

export const MAX_MEDIOS = 3;
export const MIN_HORAS = 100;       // titulares con hora para enseñar el reparto
export const MIN_SECCIONES = 50;    // titulares para enseñar las secciones
export const MIN_TITULARES = 300;   // titulares para sacar palabras propias
const MIN_CASOS = 8;
const VENTAJA = 3;

// Días en los que hay dato de todos: comparar semanas distintas mezclaría lo
// que pasó con cómo lo cuenta cada uno. series: [[n | null por día]].
export function diasComunes(series){
  const largo = Math.max(0, ...series.map(s => s.length));
  return Array.from({ length: largo }, (_, i) => i)
    .filter(i => series.length > 0 && series.every(s => s[i] != null));
}

// Titulares por día. `ritmo` es cada día frente a su propia media (100 = un
// día suyo cualquiera), sobre los días comunes: así caben en la misma gráfica
// un medio de 60 titulares y otro de 400. Un hueco sigue siendo null.
export function titularesPorDia(series){
  const comunes = diasComunes(series);
  return {
    comunes,
    medios: series.map(s => {
      const media = comunes.length ? suma(comunes.map(i => s[i])) / comunes.length : null;
      return { media, ritmo: s.map(n => n == null || !media ? null : 100 * n / media) };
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
const IDIOMA_EN_RUTA = /^(es|ca|gl|eu|en)$/;

// Secciones en % de los titulares de cada medio. secciones: {nombre: n}, que
// solo trae las primeras de cada uno: de lo que falta se sabe que como mucho
// iguala a la menor que sí está (`hasta`, en %), no que sea cero. Con `completas`
// sí lo es.
export function repartoSecciones(medios){
  const listas = medios.map(({ secciones, titulares, completas = false }) => {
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

// Palabras que cada medio usa más que CADA UNO de los otros, en proporción.
// fichas: {dominio: {l}}. Entre idiomas distintos saldría el diccionario, no
// los asuntos: se comparan solo los nombres propios (`soloNombres`) o, sin
// esNombre(clave), se responde 'idiomas'. vale(clave) deja fuera fechas, etc.
export function palabrasPropias(recuentos, lista, { fichas = {}, vale = () => true, esNombre = null, max = 8 } = {}){
  const dominios = [...new Set(lista)];
  const estados = Object.fromEntries(dominios.map(d => {
    const n = titularesDe(recuentos, d);
    return [d, n == null ? 'sin_datos' : n < MIN_TITULARES ? 'pocos' : 'ok'];
  }));
  const vivos = dominios.filter(d => estados[d] === 'ok');
  const idiomas = new Set(vivos.map(d => fichas[d]?.l || ''));
  const soloNombres = idiomas.size > 1;
  const base = { estados, soloNombres, medios: {} };
  if (vivos.length < 2) return { estado: 'pocos', ...base };
  if (soloNombres && !esNombre) return { estado: 'idiomas', ...base };
  const listas = Object.fromEntries(vivos.map(d => [d, []]));
  for (const clave of Object.keys(recuentos.claves)){
    if (!vale(clave) || (soloNombres && !esNombre(clave))) continue;
    const c = vivos.map(d => casosDe(recuentos, [clave], d));
    vivos.forEach((d, i) => {
      if (c[i].n < MIN_CASOS) return;
      const total = titularesDe(recuentos, d);
      // Con el tope de lo no guardado: que falte no da ventaja.
      const fuerza = Math.min(...vivos.map((o, j) => j === i ? Infinity
        : ventaja(c[i].n, total, c[j].hasta, titularesDe(recuentos, o))));
      if (fuerza < VENTAJA) return;
      listas[d].push({
        clave, n: c[i].n, porMil: porMil(c[i].n, total), fuerza, compartida: parteCompartida(recuentos, [clave], d),
        otros: vivos.flatMap((o, j) => j === i ? [] : [{
          dominio: o, n: c[j].n, porMil: porMil(c[j].n, titularesDe(recuentos, o)),
          ...(c[j].hasta > c[j].n && { menosDe: porMil(c[j].hasta + 1, titularesDe(recuentos, o)) }),
        }]),
      });
    });
  }
  for (const d of vivos){
    listas[d].sort((a, b) => b.fuerza - a.fuerza || a.clave.localeCompare(b.clave));
    base.medios[d] = sinRepetir(listas[d], max);
  }
  return { estado: 'ok', ...base };
}
