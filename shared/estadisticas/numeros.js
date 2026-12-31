// shared/estadisticas/numeros.js
// Cuentas comunes de las estadísticas de palabras. Sin DOM ni red. Los datos
// son los `palabras*.json` (cosecha/README.md, «Contrato de los palabras*.json»).

export const suma = lista => lista.reduce((n, x) => n + (x || 0), 0);

export const porMil = (n, total) => total > 0 ? 1000 * n / total : null;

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
