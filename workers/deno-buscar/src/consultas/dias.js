// Índice de días con partidos o sesiones (#398). La ficha de resultados lleva
// `anterior` y `siguiente`: una fecha, null si se comprobó que no hay (el botón se
// desactiva) o nada si no se pudo comprobar (el panel mueve un día civil).
export const diaUTC = ms => new Date(ms).toISOString().slice(0, 10);

// Vecinos dentro de un índice ordenado; null si ese lado queda fuera de él.
export function vecinos(dias, dia) {
  return { anterior: dias.filter(d => d < dia).at(-1) ?? null, siguiente: dias.find(d => d > dia) ?? null };
}

// El índice es por periodo (año de F1, temporada de ESPN o de la Euroliga). Un lado
// fuera del periodo se busca en el contiguo: vacío lo confirma (null) y un fallo lo
// deja sin comprobar (undefined).
export async function vecinosConContiguos(dias, dia, contiguo) {
  const v = vecinos(dias, dia);
  const lado = async (valor, paso) => {
    if (valor) return valor;
    try {
      const otros = await contiguo(paso);
      if (!otros) return undefined;
      return (paso < 0 ? otros.filter(d => d < dia).at(-1) : otros.find(d => d > dia)) ?? null;
    } catch { return undefined; }
  };
  return { anterior: await lado(v.anterior, -1), siguiente: await lado(v.siguiente, 1) };
}

// Índice por periodos cortos (los meses de una copa), con meses vacíos dentro de la
// temporada y en verano: un lado sigue por los contiguos mientras estén vacíos, hasta
// `tope` más allá del periodo del día. Sin nada se cierra (null); un fallo lo deja
// sin comprobar (undefined).
export async function ladoPorPeriodos(dia, paso, periodo, tope) {
  try {
    for (let i = 0; i <= tope; i++) {
      const dias = await periodo(paso * i);
      const vecino = paso < 0 ? dias.filter(d => d < dia).at(-1) : dias.find(d => d > dia);
      if (vecino) return vecino;
    }
    return null;
  } catch { return undefined; }
}

// Sin fecha: hoy si hay algo; si no, el último día anterior con algo, también en el
// periodo previo. Nunca salta al futuro: sin nada anterior se queda en hoy, vacío.
export async function diaPorDefecto(dias, hoy, contiguo) {
  if (dias.includes(hoy)) return { dia: hoy, desplazada: false };
  const { anterior } = await vecinosConContiguos(dias, hoy, paso => paso < 0 ? contiguo(paso) : null);
  return anterior ? { dia: anterior, desplazada: true } : { dia: hoy, desplazada: false };
}

// La respuesta sin fecha vale hasta que cambia su día de referencia (UTC).
export const medianocheSiguiente = ms => Date.parse(diaUTC(ms + 864e5));
