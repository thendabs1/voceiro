// shared/estadisticas/numeros.js
// Cuentas comunes de las estadísticas de palabras. Sin DOM ni red.
//
// Recuentos: { titulares: {dominio: n}, claves: {clave: {dominio: n}}, minimo }
//   titulares  cuántos titulares tiene cada medio en el periodo. Un medio que
//              no está, o con null, no tiene datos: no es un cero.
//   claves     en cuántos titulares de cada medio sale cada palabra.
//   minimo     desde cuántos casos se guarda una cifra (1 si se guardan todas).
//              Lo que falta es «menos de minimo», no «no sale».
//   copias     (opcional) como claves, pero solo los titulares que también
//              lleva otro medio: los de Cinco Días en El País, una agencia.

export const suma = lista => lista.reduce((n, x) => n + (x || 0), 0);

export const porMil = (n, total) => total > 0 ? 1000 * n / total : null;

// Titulares de un medio en el periodo; null si no hay datos.
export function titularesDe(recuentos, dominio){
  const n = Object.hasOwn(recuentos.titulares, dominio) ? recuentos.titulares[dominio] : null;
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Casos de una o varias claves en un medio: { n, hasta }. `hasta` pasa de n
// cuando alguna clave pudo quedarse sin guardar por salir muy poco. Un titular
// con dos variantes a la vez cuenta dos veces: con recuentos por palabra no se
// puede evitar. Medido del 9 al 30/12/2026 con las 45 filas de variantes.js:
// infla menos del 0,7 % en 42, y un 8,5 % en el peor caso («salario» y
// «sueldo» en Asturias), dentro del margen de esa cifra.
export function casosDe(recuentos, claves, dominio){
  const tope = titularesDe(recuentos, dominio) ?? 0;
  const corte = Math.max(0, (recuentos.minimo ?? 1) - 1);
  let n = 0, hasta = 0;
  for (const clave of claves){
    const fila = Object.hasOwn(recuentos.claves, clave) ? recuentos.claves[clave] : null;
    const c = fila && Object.hasOwn(fila, dominio) ? fila[dominio] : null;
    n += c ?? 0;
    hasta += c ?? corte;
  }
  return { n: Math.min(n, tope), hasta: Math.min(hasta, tope) };
}

// Qué parte (0 a 1) de los casos son titulares compartidos con otro medio. Si
// pesa mucho hay que decirlo: la mitad de «vivienda» en El País es de Cinco
// Días. null si no se sabe o no hay casos.
export function parteCompartida(recuentos, claves, dominio){
  const { n } = casosDe(recuentos, claves, dominio);
  if (!recuentos.copias || !n) return null;
  return Math.min(1, casosDe({ ...recuentos, claves: recuentos.copias, minimo: 1 }, claves, dominio).n / n);
}

// Para sumar medios hacen falta todos: con lo menor de `minimo` sin guardar, un
// cero podría ser cualquier cosa y la cifra saldría falsa.
export function exigirCompletos(recuentos){
  if ((recuentos.minimo ?? 1) > 1) throw new RangeError('Por comunidad hacen falta recuentos sin mínimo');
}

// Margen de una proporción (Wilson, 90 %), por mil.
const Z90 = 1.645;
export function margen(n, total){
  if (!(total > 0)) return null;
  const extremo = signo => {
    const p = n / total, z2 = Z90 * Z90 / total;
    const centro = p + z2 / 2;
    const ancho = Z90 * Math.sqrt((p * (1 - p) + z2 / 4) / total);
    return 1000 * Math.min(1, Math.max(0, (centro + signo * ancho) / (1 + z2)));
  };
  return [extremo(-1), extremo(1)];
}

// Cuánto más sale algo en A que en B, en desviaciones: logaritmo de la razón
// de momios entre su error. Compara proporciones, así que un medio grande no
// gana por publicar más; y con pocos casos se queda cerca de cero. null si
// falta alguno de los dos totales.
export function ventaja(a, totalA, b, totalB){
  if (!(totalA > 0 && totalB > 0)) return null;
  const si = [a + .5, b + .5], no = [totalA - a + .5, totalB - b + .5];
  return Math.log(si[0] / no[0] * no[1] / si[1]) / Math.sqrt(suma([...si, ...no].map(x => 1 / x)));
}

// De una lista ya ordenada ({clave, n}), sin repetir palabra. Si la mitad de
// las veces que sale «real» es por «real zaragoza», cuenta la expresión, que se
// entiende; y de «pedro sánchez» y «sánchez» se queda la primera.
export function sinRepetir(lista, max){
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
