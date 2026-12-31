// shared/estadisticas/comunidades.js
// Dónde sale más una palabra, por comunidad. Sin DOM ni red. Cuenta la prensa
// regional: la comunidad es la del medio, no la del asunto. De qué se habla en
// cada una (`propias`) y si da para una cifra (`estado`) lo calcula Python, en
// `palabras-comunidades.json`.
//
// Umbrales medidos con los titulares del 9 al 30/12/2026:
// - Entre comunidades, una palabra corriente varía en torno a un 27 %. Con 15
//   casos esperados el error de muestreo ya es de ese tamaño: con menos no se
//   distingue una comunidad de otra. Se mira lo esperado y no lo encontrado:
//   esperar 40 y ver 1 es un dato; esperar 2 y ver 3, no.
// - Si quitar un solo medio cambia la cifra más de un 30 %, se dice cuál.

import { suma, porMil, margen } from './numeros.js?v=7bb291ecc9';

const MIN_ESPERADOS = 15;
const CAMBIO = 1.3;

const PREFIJO = 'Regional · ';
export const comunidadDe = ficha => ficha?.g?.startsWith(PREFIJO) ? ficha.g.slice(PREFIJO.length) : null;

// Las fichas del índice de una palabra y sus variantes, juntas:
// [{ clave, ficha, trozo }] → { titulares: {dominio: n}, claves: {clave: {dominio: n}} }
// `d` trae todos los medios, sin corte: el que no está es un cero si tiene
// titulares. null si los trozos son de noches distintas: no se puede dividir la
// palabra de uno entre los titulares de otro.
export function recuentosDe(fichas){
  if (!fichas.length || fichas.some(f => f.trozo.generado !== fichas[0].trozo.generado)) return null;
  const { medios, titulares_medio } = fichas[0].trozo;
  return {
    titulares: Object.fromEntries(medios.map((d, i) => [d, titulares_medio[i]])),
    claves: Object.fromEntries(fichas.map(({ clave, ficha: { d }, trozo }) => {
      const fila = {};
      for (let i = 0; i < d.length; i += 3) fila[trozo.medios[d[i]]] = d[i + 1];
      return [clave, fila];
    })),
  };
}

// Un titular con dos variantes a la vez cuenta dos veces: con recuentos por
// palabra no se puede evitar. Medido del 9 al 30/12/2026, infla menos del 0,7 %
// en casi todas y un 8,5 % en el peor caso («salario» y «sueldo» en Asturias).
const casosDe = (recuentos, claves, dominio) =>
  Math.min(recuentos.titulares[dominio], suma(claves.map(k => recuentos.claves[k]?.[dominio])));

// De más a menos.
//   medios       {dominio: {g, l}}, con todos los que hay aunque no tengan titulares
//   comunidades  las de `palabras-comunidades.json`
//   claves       las formas que se juntan. Una lista, las mismas en todos los
//                medios (nombres propios), o {idioma: lista} (variantesDe). Los
//                medios en un idioma que no está no cuentan ni a favor ni en
//                contra: no se sabe cómo se escribe allí.
// Cada fila: { comunidad, estado, medios, titulares, n, porMil, margen, decide,
// sinIdioma }. Sin cifra (porMil null) si el estado no es 'ok': 'sin_datos',
// 'pocos' (titulares), 'un_medio', 'pocos_casos' (de la palabra) o 'idioma'.
// `decide`: {dominio, sinEl} si un solo medio mueve la cifra: el que más la
// mueve, que no siempre es el mayor.
export function palabraPorComunidad(recuentos, medios, comunidades, claves){
  const clavesEn = d => Array.isArray(claves) ? claves : claves[medios[d].l];
  const grupos = new Map(Object.keys(comunidades).map(c => [c, []]));
  for (const [d, ficha] of Object.entries(medios)){
    const c = comunidadDe(ficha);
    if (!c) continue;
    if (!grupos.has(c)) grupos.set(c, []);
    if (recuentos.titulares[d] > 0) grupos.get(c).push(d);
  }
  const filas = [...grupos].map(([comunidad, dominios]) => {
    const suyos = dominios.filter(clavesEn), x = comunidades[comunidad];
    const sinIdioma = [...new Set(dominios.filter(d => !clavesEn(d)).map(d => medios[d].l))];
    const casos = suyos.map(d => ({ dominio: d, total: recuentos.titulares[d], n: casosDe(recuentos, clavesEn(d), d) }));
    return {
      comunidad, sinIdioma, casos, medios: suyos.length, titulares: suma(casos.map(c => c.total)), n: suma(casos.map(c => c.n)),
      // Sin el idioma en que más se publica allí, lo que queda no es la comunidad.
      estado: !dominios.length || !x ? 'sin_datos' : !suyos.length || sinIdioma.includes(x.l) ? 'idioma' : x.estado,
    };
  });
  // La media sale también de las que no dan para una cifra propia.
  const n = suma(filas.map(f => f.n)), titulares = suma(filas.map(f => f.titulares));
  for (const f of filas){
    if (f.estado === 'ok' && f.titulares * n / titulares < MIN_ESPERADOS) f.estado = 'pocos_casos';
    const ok = f.estado === 'ok';
    f.porMil = ok ? porMil(f.n, f.titulares) : null;
    f.margen = ok ? margen(f.n, f.titulares) : null;
    f.decide = ok ? quienDecide(f) : null;
    delete f.casos;
  }
  const peso = f => f.porMil ?? -1;
  filas.sort((a, b) => peso(b) - peso(a) || a.comunidad.localeCompare(b.comunidad, 'es'));
  return { media: porMil(n, titulares), n, titulares, filas };
}

function quienDecide(f){
  let peor = null;
  if (f.casos.length < 2 || !f.n) return null;
  for (const x of f.casos){
    const con = (f.n + .5) / f.titulares, sin = (f.n - x.n + .5) / (f.titulares - x.total);
    const cambio = Math.max(con / sin, sin / con);
    if (cambio > CAMBIO && (!peor || cambio > peor.cambio)) peor = { dominio: x.dominio, sinEl: porMil(f.n - x.n, f.titulares - x.total), cambio };
  }
  return peor && { dominio: peor.dominio, sinEl: peor.sinEl };
}

// ¿En qué idiomas parece escribirse de otra forma? Si por lo que sale en los
// medios en castellano se esperan tres casos o más y no llega ni a la quinta
// parte, falta la traducción. Con menos no se puede saber. Para palabras que no
// están en variantes.js ni son nombres propios: «Zaragoza» sale poco en
// catalán porque se habla poco de ella.
export function idiomasSinPalabra(recuentos, medios, claves){
  const por = new Map();
  for (const [d, { l }] of Object.entries(medios)){
    const total = recuentos.titulares[d];
    if (!(total > 0)) continue;
    const x = por.get(l) || { n: 0, total: 0 };
    x.n += casosDe(recuentos, claves, d); x.total += total;
    por.set(l, x);
  }
  const es = por.get('es');
  if (!es) return [];
  const esperados = x => x.total * es.n / es.total;
  return [...por].filter(([l, x]) => l !== 'es' && esperados(x) >= 3 && x.n < esperados(x) / 5).map(([l]) => l);
}
