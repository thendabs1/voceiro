/* Buscador de palabras de Estadísticas: la lógica, sin pantalla ni descargas. El
   formato de los ficheros y cómo contar bien, en cosecha/README.md («Contrato de
   los palabras*.json»). Con hasOwn: «constructor» también es una palabra. */
const EST_PALABRA = /[\p{L}\p{N}]+(?:[’'·][\p{L}\p{N}]+|(?<=\p{Nd})-[\p{L}\p{N}]+|-\p{Nd}[\p{L}\p{N}]*)*/gu;
// Lo escrito, partido y normalizado igual que un titular.
const estClave = texto => (texto.match(EST_PALABRA) || []).map(p =>
  (p.length > 2 && /^[ldsnmt]['’]/i.test(p) ? p.slice(2) : p).toLowerCase()
    .normalize('NFD').replace(/[\u0300\u0301\u0302\u0308]/g, '').normalize('NFC')
    .replaceAll('’', "'")).join(' ');
function estTrozo(clave, trozos){
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(clave)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h % trozos;
}
// Qué se sabe de una clave. `trozoDe(n)` da `{datos, error}` o nada si no ha
// llegado; `trozos` son los que hacen falta, para pedirlos. «No sale» (`cero`) no
// es «sale tan poco que no se guarda» (`expresion`) ni «no se sabe» (`sin-dato`).
function estBuscar(clave, { trozos: { indice }, gramaticales }, trozoDe){
  const trozos = [];
  for (let k = clave;;){
    const n = estTrozo(k, indice), { datos, error } = trozoDe(n) || {};
    trozos.push(n);
    if (!datos) return { estado: error || datos === null ? 'error' : 'cargando', trozos };
    if (Object.hasOwn(datos.p, k)) return { estado: 'ficha', clave: k, ficha: datos.p[k], trozo: datos, trozos };
    // La otra clave es de otro trozo; si allí no está, es de otra noche.
    if (k !== clave) return Object.hasOwn(datos.r, k) ? { estado: 'pocos', clave: k, n: datos.r[k], trozo: datos, trozos } : { estado: 'sin-dato', trozos };
    if (Object.hasOwn(datos.a, k)){ k = datos.a[k]; if (k !== clave) continue; return { estado: 'sin-dato', trozos }; }
    if (Object.hasOwn(datos.r, k)) return { estado: 'pocos', clave: k, n: datos.r[k], trozo: datos, trozos };
    return { estado: gramaticales.includes(k) ? 'corriente' : k.includes(' ') ? 'expresion' : /^\p{Nd}{1,2}$/u.test(k) ? 'numero' : 'cero', trozo: datos, trozos };
  }
}
// Las series acaban en `hasta`. Un día sin titulares de nadie no dice nada de la
// palabra: su cero sería «sin datos».
function estPuntos({ s, m }, { hasta, titulares_dia }){
  return s.map((n, i) => {
    const total = titulares_dia[titulares_dia.length - s.length + i], hay = n != null && total > 0;
    return { fecha: new Date(Date.parse(hasta) - (s.length - 1 - i) * 864e5).toISOString().slice(0, 10), n: hay ? n : null, medios: hay ? m[i] : null, mil: hay ? n / total * 1000 : null };
  });
}
// Para comparar, cada serie con su fichero y solo los días que están en todas.
function estDiasComunes(series){
  const dias = series.map(x => new Set(x.map(p => p.fecha)));
  return series.map(x => x.filter(p => dias.every(d => d.has(p.fecha))));
}
const estTotal = trozo => trozo.titulares_medio.reduce((a, n) => a + (n || 0), 0);
// Están todos los medios que la llevan. El que falta es un cero solo si está, con
// titulares, en este mismo trozo; si no, no se sabe: por eso no se enseña ninguno. Con pocos titulares, uno solo ya da un
// «por mil» enorme: esos van detrás, sin él.
const EST_MINIMO_MEDIO = 300;
function estMediosPalabra({ d }, { medios, titulares_medio }){
  const lista = [];
  for (let i = 0; i < d.length; i += 3){
    const total = titulares_medio[d[i]];
    lista.push({ d: medios[d[i]], n: d[i + 1], mil: total >= EST_MINIMO_MEDIO ? d[i + 1] / total * 1000 : null });
  }
  return lista.sort((a, b) => (b.mil ?? -1) - (a.mil ?? -1) || b.n - a.n);
}
// Una expresión sobra si otra más larga que se enseña la lleva dentro y tiene casi
// todos sus titulares: «Unidos a Cuba» y «Estados Unidos a Cuba». También si no va
// seguida («tumba de Azaña» y «tumba de Manuel Azaña»), pero entonces sus titulares son
// otros: si la larga tiene más, dicen cosas distintas. De la más larga a la más corta,
// para que nunca falten las dos.
const EST_CONTENIDA = .8;
const EST_CAMBIA_SENTIDO = /\p{N}|^(?:no|non|ni|nunca|jamas|sin|sen|sense|nadie|nada|ningun[oa]?|medio|media|mitad|doble|triple|miles?|mill(?:on|ones)|cien|ciento|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)$/u;
function estContenidas(lista){
  const cifras = new Map(lista.map(x => [x.k, x.n])), sobran = new Set();
  for (const { k, n } of lista.filter(x => x.k.includes(' ')).sort((a, b) => b.k.length - a.k.length)){
    if (sobran.has(k)) continue;
    const partes = k.split(' ');
    // Cada bit de `cuales`, una palabra de la larga que se queda.
    for (let cuales = 1; cuales < 2 ** partes.length - 1; cuales++){
      const corta = partes.filter((_, i) => cuales >> i & 1).join(' '), suyos = cifras.get(corta);
      if (!corta.includes(' ') || !(n >= suyos * EST_CONTENIDA)) continue;
      if (n > suyos && !(` ${k} `.includes(` ${corta} `))) continue;
      // Se conserva la corta si la larga añade una negación o una cantidad. Y si lleva una
      // cifra y no salen lo mismo, salvo que acabe en ella y la larga la siga: «condena a 12».
      if (n !== suyos && /\p{N}/u.test(corta) && !(/ \p{N}+$/u.test(corta) && ` ${k}`.includes(` ${corta} `))) continue;
      if (partes.some((p, i) => !(cuales >> i & 1) && EST_CAMBIA_SENTIDO.test(p))) continue;
      sobran.add(corta);
    }
  }
  return sobran;
}
// La lista llega de más a menos titulares; se le añade cómo se busca lo que se enseña.
const EST_BUSCABLES = new WeakMap();
function estBuscables(palabras){
  if (!EST_BUSCABLES.has(palabras)){
    const lista = palabras.map(([k, t, n]) => ({ k, t, n, q: estClave(t) })), sobran = estContenidas(lista);
    EST_BUSCABLES.set(palabras, lista.map(x => ({ ...x, sobra: sobran.has(x.k) })));
  }
  return EST_BUSCABLES.get(palabras);
}
const EST_SUGERENCIAS = 12, EST_SUGERENCIAS_TEMAS = 3;
// Lo escrito va siempre el primero y con su clave, esté o no entre las más usadas:
// «ganas» puede ser también como se enseña otra, y a cuál lleva lo dice su trozo. Si
// no está, la que se enseña igual no se repite. Después, los
// temas que lo llevan (todos los que tienen la palabra entera) y el resto.
function estSugerir(escrito, palabras = [], temas = []){
  const q = estClave(escrito);
  if (!q) return [];
  const casa = x => ` ${x}`.includes(` ${q}`), entera = x => ` ${x} `.includes(` ${q} `);
  const plural = k => q.startsWith(k) && /^e?s$/.test(q.slice(k.length));
  const orden = x => x.k === q ? 0 : x.q === q || plural(x.k) ? 1 : x.k.startsWith(q) || x.q.startsWith(q) ? 2 : 3;
  const hay = estBuscables(palabras).filter(x => !x.sobra || x.k === q).filter(x => casa(x.k) || casa(x.q) || plural(x.k)).map(x => [orden(x), x]).sort((a, b) => a[0] - b[0]);
  const suya = hay[0]?.[0] === 0, primera = suya ? hay.shift()[1] : { k: q, t: escrito.trim() };
  const lista = hay.map(([, x]) => x).filter(x => suya || x.q !== q).slice(0, EST_SUGERENCIAS - 1);
  const suyos = temas.map(x => [x, [...x.claves, ...x.nombre.map(estClave)]]).filter(([, c]) => c.some(casa))
    .map(([x, c]) => [c.some(entera), x]).sort((a, b) => b[0] - a[0]);
  return [primera, ...suyos.filter(([toda], i) => toda || i < EST_SUGERENCIAS_TEMAS).map(([, tema]) => ({ tema })), ...lista];
}
// Los titulares de una palabra, como los quiere la lista de noticias. Siempre la
// misma lista para el mismo fichero: si no, se rehace al repintar.
const EST_TITULARES = new WeakMap(), EST_TITULARES_MAX = 25;
function estTitularesPalabra(clave, datos){
  if (!EST_TITULARES.has(datos)) EST_TITULARES.set(datos, new Map());
  const guardados = EST_TITULARES.get(datos);
  if (!guardados.has(clave)) guardados.set(clave, Object.hasOwn(datos.p, clave) ? datos.p[clave].map(i => {
    const [medio, titular, u, f, h] = datos.t[i];
    return { d: datos.medios[medio], t: titular, u, f, h };
  }) : null);
  return guardados.get(clave);
}
