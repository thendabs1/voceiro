// shared/busqueda/orden.js
// Orden de los resultados de búsqueda (reglas 2, 8 y 27 de la especificación):
//   recientes (por defecto) / antiguos → por fecha; relevancia → por rango
//   que da la fuente y, a igualdad o sin rango, por fecha.
//   Las noticias sin fecha van siempre al final.
//   El preset NO reordena: sus resultados solo se marcan.
// A igual fecha, una mezcla fija: muchos medios programan a la misma hora en
// punto y por dominio saldrían en bloque. Depende solo de cada noticia, para que
// la lista no baile.

// FNV-1a de 32 bits, con un remate que separa titulares casi iguales.
function mezcla(texto) {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) h = Math.imul(h ^ texto.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

// item: { ts, dominio, titular, rango? }  (ts en ms, NaN si no hay fecha)
export function comparador(orden = 'recientes') {
  const asc = orden === 'antiguos';
  const porRango = orden === 'relevancia';
  const mezclas = new Map();                        // cada titular se calcula una vez
  const mezclaDe = t => {
    let m = mezclas.get(t);
    if (m === undefined) mezclas.set(t, m = mezcla(t));
    return m;
  };
  return (a, b) => {
    if (porRango) {
      const ra = Number.isFinite(a.rango) ? a.rango : Infinity;
      const rb = Number.isFinite(b.rango) ? b.rango : Infinity;
      if (ra !== rb) return ra - rb;
    }
    const fa = Number.isFinite(a.ts), fb = Number.isFinite(b.ts);
    if (fa !== fb) return fa ? -1 : 1;              // sin fecha, al final
    if (fa && a.ts !== b.ts) return asc ? a.ts - b.ts : b.ts - a.ts;
    const ta = a.titular || '', tb = b.titular || '';
    if (ta !== tb) return mezclaDe(ta) - mezclaDe(tb) || (ta < tb ? -1 : 1);
    const da = a.dominio || '', db = b.dominio || '';
    return da < db ? -1 : da > db ? 1 : 0;
  };
}
