// shared/estadisticas/comunidades.js
// De qué se habla en cada comunidad y dónde sale más una palabra. Sin DOM ni
// red: recibe recuentos ya sacados (ver numeros.js) y las fichas de los medios
// ({dominio: {g, l}}). Cuenta la prensa regional: la comunidad es la del medio,
// no la del asunto.
//
// Umbrales medidos con los titulares del 9 al 30/12/2026:
// - Entre comunidades, una palabra corriente varía en torno a un 27 %. Con 15
//   casos esperados el error de muestreo ya es de ese tamaño: con menos no se
//   distingue una comunidad de otra. Se mira lo esperado y no lo encontrado:
//   esperar 40 y ver 1 es un dato; esperar 2 y ver 3, no.
// - Si un medio pone más del 80 % de los titulares (La Rioja, Cantabria), es
//   ese medio y no la comunidad: sin él la cifra cambia por siete.
// - Entre medias (Extremadura, Murcia), la cifra se da, y se dice qué medio la
//   decide si sin él cambiaría más de un 30 %.

import { suma, porMil, titularesDe, casosDe, margen, ventaja, sinRepetir } from './numeros.js';

export const MIN_TITULARES = 1000;
export const MIN_ESPERADOS = 15;
export const MAX_PESO = .8;
export const CAMBIO = 1.3;

const PREFIJO = 'Regional · ';
export const comunidadDe = ficha => ficha?.g?.startsWith(PREFIJO) ? ficha.g.slice(PREFIJO.length) : null;

// Medios de cada comunidad con titulares en el periodo y si dan para comparar:
// [{ comunidad, dominios, sinDatos, titulares, mayor: {dominio, peso}, estado }]
// estado: 'ok', 'sin_datos', 'pocos' (titulares) o 'un_medio'.
export function comunidades(recuentos, fichas){
  const grupos = new Map();
  for (const [dominio, ficha] of Object.entries(fichas)){
    const c = comunidadDe(ficha);
    if (!c) continue;
    if (!grupos.has(c)) grupos.set(c, { dominios: [], sinDatos: [] });
    grupos.get(c)[titularesDe(recuentos, dominio) == null ? 'sinDatos' : 'dominios'].push(dominio);
  }
  return [...grupos].map(([comunidad, g]) => ({ comunidad, sinDatos: g.sinDatos, ...resumen(recuentos, g.dominios) }))
    .sort((a, b) => a.comunidad.localeCompare(b.comunidad, 'es'));
}

function resumen(recuentos, dominios){
  const titulares = suma(dominios.map(d => titularesDe(recuentos, d)));
  let mayor = null;
  for (const dominio of dominios){
    const peso = titularesDe(recuentos, dominio) / titulares;
    if (!mayor || peso > mayor.peso) mayor = { dominio, peso };
  }
  const estado = !titulares ? 'sin_datos' : titulares < MIN_TITULARES ? 'pocos' : mayor.peso > MAX_PESO ? 'un_medio' : 'ok';
  return { dominios, titulares, mayor, estado };
}

// Dónde sale más una palabra, de más a menos.
//   claves   todas las formas que se juntan (variantes.js)
//   idiomas  en cuáles se sabe escribir; los medios en otro idioma no cuentan
//            ni a favor ni en contra. null: en todos (nombres propios).
// Cada fila: { comunidad, estado, medios, titulares, n, porMil, margen, frente,
// decide, sinIdioma }. Sin cifra (porMil null) si el estado no es 'ok':
// 'sin_datos', 'pocos', 'un_medio' o 'idioma'. `frente` es 'mas', 'menos' o
// 'igual' que las demás, contando el margen. `decide`: {dominio, sinEl} si un
// solo medio mueve la cifra. `hasta`, si parte pudo no guardarse.
export function palabraPorComunidad(recuentos, fichas, claves, { idiomas = null } = {}){
  const sabe = d => !idiomas || idiomas.includes(fichas[d]?.l || 'es');
  const filas = comunidades(recuentos, fichas).map(c => {
    const dominios = c.dominios.filter(sabe);
    const fuera = c.dominios.filter(d => !sabe(d));
    const r = resumen(recuentos, dominios);
    const casos = dominios.map(d => ({ dominio: d, total: titularesDe(recuentos, d), ...casosDe(recuentos, claves, d) }));
    return {
      comunidad: c.comunidad, estado: c.estado === 'ok' && fuera.length && r.estado !== 'ok' ? 'idioma' : r.estado === 'sin_datos' ? c.estado : r.estado,
      medios: dominios.length, titulares: r.titulares, mayor: r.mayor, casos,
      n: suma(casos.map(x => x.n)), hasta: suma(casos.map(x => x.hasta)),
      sinIdioma: [...new Set(fuera.map(d => fichas[d].l))],
    };
  });
  // La media sale también de las que no dan para una cifra propia.
  const n = suma(filas.map(f => f.n)), hasta = suma(filas.map(f => f.hasta)), titulares = suma(filas.map(f => f.titulares));
  const media = porMil(n, titulares);
  for (const f of filas){
    if (f.estado === 'ok' && f.titulares * hasta / titulares < MIN_ESPERADOS) f.estado = 'pocos';
    const ok = f.estado === 'ok';
    f.porMil = ok ? porMil(f.n, f.titulares) : null;
    f.margen = ok ? margen(f.n, f.titulares, f.hasta) : null;
    // Lo no guardado juega en contra: ni «más» ni «menos» si pudiera cambiarlo.
    const resto = x => porMil(x, titulares - f.titulares);
    f.frente = !ok || resto(1) == null ? null
      : f.margen[0] > resto(hasta - f.hasta) ? 'mas' : f.margen[1] < resto(n - f.n) ? 'menos' : 'igual';
    f.decide = ok ? quienDecide(f) : null;
    delete f.casos;
  }
  const peso = f => f.porMil ?? -1;
  filas.sort((a, b) => peso(b) - peso(a) || a.comunidad.localeCompare(b.comunidad, 'es'));
  return { media, n, titulares, filas };
}

function quienDecide(f){
  let peor = null;
  for (const x of f.casos){
    if (f.casos.length < 2 || x.total === f.titulares) continue;
    const con = (f.n + .5) / f.titulares, sin = (f.n - x.n + .5) / (f.titulares - x.total);
    const cambio = Math.max(con / sin, sin / con);
    if (cambio > CAMBIO && (!peor || cambio > peor.cambio)) peor = { dominio: x.dominio, sinEl: porMil(f.n - x.n, f.titulares - x.total), cambio };
  }
  return peor && { dominio: peor.dominio, sinEl: peor.sinEl };
}

// ¿En qué idiomas parece escribirse de otra forma? Si en los medios en
// castellano sale y en los de otro idioma casi no (menos de la quinta parte de lo
// esperado, o de tres veces), falta la traducción. Para palabras que no están en variantes.js.
export function idiomasSinPalabra(recuentos, fichas, claves){
  const por = new Map();
  for (const d of Object.keys(fichas)){
    const total = titularesDe(recuentos, d);
    if (total == null) continue;
    const l = fichas[d].l || 'es', x = por.get(l) || { n: 0, total: 0 };
    x.n += casosDe(recuentos, claves, d).n; x.total += total;
    por.set(l, x);
  }
  const es = por.get('es');
  if (!es?.n) return [];
  return [...por].filter(([l, x]) => l !== 'es' && x.n < Math.max(3, x.total * es.n / es.total / 5))
    .map(([l]) => l);
}

// De qué se habla en una comunidad más que en las demás. Se compara dentro del
// idioma en el que más se publica allí: Cataluña con la prensa en catalán de
// Baleares y Valencia, no con el diccionario castellano.
//   vale(clave)      deja fuera lo que no dice nada (nombres de pueblos, fechas…)
//   esNombre(clave)  si es un nombre propio. Sin bastante prensa en su idioma
//                    fuera (hoy, Cataluña), se comparan solo los nombres, que
//                    se escriben igual, con todas: `soloNombres`. Sin saber
//                    cuáles lo son, 'sin_comparacion'.
// Una palabra entra si la usan tres medios (dos, si no hay más) y ninguno pone
// más de dos tercios de los casos: si no, es cosa de ese medio.
const MIN_CASOS = 10, VENTAJA = 4;
export function propiasDeComunidad(recuentos, fichas, comunidad, { vale = () => true, esNombre = null, max = 10 } = {}){
  const todas = comunidades(recuentos, fichas), c = todas.find(x => x.comunidad === comunidad);
  if (!c || c.estado !== 'ok') return { estado: c?.estado ?? 'sin_datos', palabras: [] };
  const titularesPorIdioma = new Map();
  for (const d of c.dominios){
    const l = fichas[d].l || 'es';
    titularesPorIdioma.set(l, (titularesPorIdioma.get(l) || 0) + titularesDe(recuentos, d));
  }
  const idioma = [...titularesPorIdioma].sort((a, b) => b[1] - a[1])[0][0];
  const enIdioma = d => (fichas[d].l || 'es') === idioma;
  const suyos = c.dominios.filter(enIdioma);
  const fueraDe = todas.filter(x => x !== c).flatMap(x => x.dominios);
  let demas = fueraDe.filter(enIdioma);
  const cuantos = ds => suma(ds.map(d => titularesDe(recuentos, d)));
  const total = cuantos(suyos), soloNombres = cuantos(demas) < MIN_TITULARES;
  if (soloNombres) demas = fueraDe;
  const totalDemas = cuantos(demas);
  if (total < MIN_TITULARES) return { estado: 'pocos', idioma, palabras: [] };
  if (totalDemas < MIN_TITULARES || (soloNombres && !esNombre)) return { estado: 'sin_comparacion', idioma, palabras: [] };
  const minMedios = Math.min(3, suyos.length), palabras = [];
  for (const clave of Object.keys(recuentos.claves)){
    if (!vale(clave) || (soloNombres && !esNombre(clave))) continue;
    const casos = suyos.map(d => casosDe(recuentos, [clave], d).n), n = suma(casos);
    const medios = casos.filter(x => x > 0).length;
    if (n < MIN_CASOS || medios < minMedios || Math.max(...casos) > n * 2 / 3) continue;
    const fuera = demas.map(d => casosDe(recuentos, [clave], d));
    const fuerza = ventaja(n, total, suma(fuera.map(x => x.hasta)), totalDemas);
    if (fuerza < VENTAJA) continue;
    palabras.push({ clave, n, medios, porMil: porMil(n, total), demas: porMil(suma(fuera.map(x => x.n)), totalDemas), fuerza });
  }
  palabras.sort((a, b) => b.fuerza - a.fuerza || a.clave.localeCompare(b.clave));
  return { estado: 'ok', idioma, soloNombres, medios: suyos.length, titulares: total, palabras: sinRepetir(palabras, max) };
}
