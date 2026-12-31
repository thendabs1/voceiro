/* Pantalla «Medios» de Estadísticas: qué es normal en cada medio, la parrilla
   de 30 días y el detalle. El estado, la carga y la barra están en
   14-estadisticas.js. Todo sale del índice salvo horas, secciones y recogida,
   que vienen en el fichero del día. */

// ── Qué es normal ──────────────────────────────────────────────────────────
// Por debajo de 10 titulares, el azar mueve más que cualquier avería.
const EST_MINIMO = 10;
const EST_FAMILIA_MINIMA = 5;
const EST_CALCULOS = new WeakMap();
function estMediana(valores){
  const v = [...valores].sort((a, b) => a - b), m = v.length >> 1;
  return !v.length ? null : v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
const estSinLeer = (s, i) => s?.pasadas?.[i] > 0 && !(s.ok?.[i] > 0);
// Leído y sin titulares es un cero; sin lecturas buenas ni titulares, un hueco.
function estValor(s, i){
  const n = s?.titulares?.[i];
  return Number.isFinite(n) ? n : s?.ok?.[i] > 0 ? 0 : null;
}
// Mediana de los otros mismos días de la semana de la ventana, dos como mínimo.
function estHabitual(valores, semana, i, vale = () => true){
  const h = valores.filter((v, j) => j !== i && semana[j] === semana[i] && v != null && vale(j));
  return h.length > 1 ? estMediana(h) : null;
}
const estFamilia = g => g.split(' · ')[0];
function normalidadEstadisticas(indice){
  if (EST_CALCULOS.has(indice)) return EST_CALCULOS.get(indice);
  const { medios, serie, serie_dias: dias } = indice, semana = dias.map(f => new Date(f).getUTCDay());
  const vacia = dias.map(() => null), valores = new Map(), habituales = new Map(), ritmos = [];
  for (const [d, s] of Object.entries(serie)){
    const v = dias.map((_, i) => estValor(s, i));
    // Un día leído a medias no dice lo que publica el medio: si quedan otros dos, no cuenta.
    const leido = i => !estSinLeer(s, i), bien = i => leido(i) && !(s.ok?.[i] * 2 < s.pasadas?.[i]);
    valores.set(d, v);
    habituales.set(d, dias.map((_, i) => estHabitual(v, semana, i, bien) ?? estHabitual(v, semana, i, leido)));
  }
  // Ritmo del día: cuánto de lo habitual publicó cada familia. En festivo bajan
  // todos a la vez y eso no es una avería. Nunca pasa de 1.
  dias.forEach((_, i) => {
    const todos = [], familias = new Map();
    for (const [d, m] of Object.entries(medios)){
      const b = habituales.get(d)?.[i], y = valores.get(d)?.[i];
      if (!(b >= EST_MINIMO) || y == null || estSinLeer(serie[d], i)) continue;
      const f = estFamilia(m.g);
      if (!familias.has(f)) familias.set(f, []);
      familias.get(f).push(y / b); todos.push(y / b);
    }
    const general = estMediana(todos) ?? 1;
    ritmos.push(f => Math.min(1, familias.get(f)?.length >= EST_FAMILIA_MINIMA ? estMediana(familias.get(f)) : general));
  });
  const calculo = {
    semana,
    valores: d => valores.get(d) || vacia,
    habitual: (d, i) => habituales.get(d)?.[i] ?? null,
    ritmo: (d, i) => ritmos[i](medios[d] ? estFamilia(medios[d].g) : ''),
    // De menos se compara con lo esperable ese día; de más, con lo habitual: un
    // medio que en Navidad publica lo de siempre no está publicando el doble.
    estado(d, i){
      if (estSinLeer(serie[d], i)) return 'sin-leer';
      const y = calculo.valores(d)[i], b = calculo.habitual(d, i);
      if (y == null) return 'hueco';
      if (!(b >= EST_MINIMO)) return 'normal';
      const esperable = b * calculo.ritmo(d, i);
      if (esperable - y >= EST_MINIMO) return y < esperable * .5 ? 'muy-baja' : y < esperable * .7 ? 'baja' : 'normal';
      if (y - b >= EST_MINIMO) return y > b * 2 ? 'muy-alta' : y > b * 1.5 ? 'alta' : 'normal';
      return 'normal';
    },
  };
  EST_CALCULOS.set(indice, calculo);
  return calculo;
}
// Un grupo se compara con lo suyo, sin ritmo: su bajada en festivo sí interesa.
function estSuma(dominios){
  const n = normalidadEstadisticas(ESTADISTICAS.indice);
  return ESTADISTICAS.indice.serie_dias.map((_, i) => dominios.reduce((total, d) => {
    const v = n.valores(d)[i];
    return v == null ? total : (total ?? 0) + v;
  }, null));
}
function estEstadoGrupo(y, b){
  if (y == null) return 'hueco';
  if (!b || Math.abs(y - b) < EST_MINIMO) return 'normal';
  const p = y / b;
  return p < .5 ? 'muy-baja' : p < .8 ? 'baja' : p > 2 ? 'muy-alta' : p > 1.25 ? 'alta' : 'normal';
}
// Lo que se pinta de una fila o de un detalle: valores, habitual y estado de cada día.
function estDatosDe(clave){
  const n = normalidadEstadisticas(ESTADISTICAS.indice);
  if (clave.startsWith('m:')){
    const d = clave.slice(2);
    return { valores: n.valores(d), habitual: i => n.habitual(d, i), estado: i => n.estado(d, i) };
  }
  const valores = estSuma(estDominiosDe(clave)), habitual = i => estHabitual(valores, n.semana, i);
  return { valores, habitual, estado: i => estEstadoGrupo(valores[i], habitual(i)) };
}
function estDominiosDe(clave){
  if (clave.startsWith('m:')) return [clave.slice(2)];
  const ids = estDominios();
  if (!clave) return ids;
  const g = clave.slice(2);
  return ids.filter(d => estGrupoDe(d) === g || estFamilia(estGrupoDe(d)) === g);
}
const estGrupoDe = d => ESTADISTICAS.indice.medios[d]?.g || t('estSinSeguimiento');
const estNombre = d => ESTADISTICAS.indice.medios[d]?.n || d;
const estIndiceDia = () => ESTADISTICAS.indice.serie_dias.indexOf(ESTADISTICAS.fecha);
function estRaros(dominios, i){
  const n = normalidadEstadisticas(ESTADISTICAS.indice), orden = ['sin-leer', 'muy-baja', 'muy-alta'];
  return dominios.map(d => ({ d, estado: n.estado(d, i) })).filter(x => orden.includes(x.estado))
    .sort((a, b) => orden.indexOf(a.estado) - orden.indexOf(b.estado) || (n.habitual(b.d, i) || 0) - (n.habitual(a.d, i) || 0));
}

// ── Parrilla ───────────────────────────────────────────────────────────────
// En móvil caben 14 días: los últimos o, si se consulta uno anterior, los que acaban en él.
function estVentana(){
  const n = ESTADISTICAS.indice.serie_dias.length, i = estIndiceDia();
  if (!estMovil() || n <= 14) return [0, n];
  const desde = i < 0 || i >= n - 14 ? n - 14 : Math.max(0, i - 13);
  return [desde, desde + 14];
}
const estRango = () => { const [a, b] = estVentana(); return Array.from({ length: b - a }, (_, k) => a + k); };
const estDiferencia = (y, b) => y != null && b >= EST_MINIMO ? estPorcentaje(y / b - 1, true) : '';
function estFila(clave, nombre, { clase = '', abierta = null, zona = 'arbol' } = {}){
  const { valores, habitual, estado } = estDatosDe(clave), i = estIndiceDia(), sinLeer = clave.startsWith('m:') && estado(i) === 'sin-leer';
  return `<button type="button" class="est-fila ${clase}" data-est="sel" data-valor="${escapeHtml(clave)}" data-zona="${zona}"${abierta == null ? '' : ` aria-expanded="${abierta}"`}${ESTADISTICAS.sel === clave ? ' aria-current="true"' : ''}>
    <span class="est-n">${escapeHtml(nombre)}</span>
    <span class="est-tira" aria-hidden="true">${estRango().map(j => `<i class="est-c ${estado(j)}${j === i ? ' est-hoy' : ''}"></i>`).join('')}</span>
    <span class="est-v">${estNumero(valores[i])}</span>
    <span class="est-p">${sinLeer ? escapeHtml(t('estSinLeer')) : estDiferencia(valores[i], habitual(i))}</span></button>`;
}
const estFilaMedio = (d, opciones) => estFila('m:' + d, estNombre(d), opciones);
// Atajo de ratón: con teclado o al tacto se cambia de día con ‹ › o en las barras.
function estEjes(){
  const { serie_dias: dias, dias: publicados } = ESTADISTICAS.indice, i = estIndiceDia(), abribles = new Set(publicados.map(d => d.fecha));
  return `<div class="est-fila est-cab" aria-hidden="true"><span></span><span class="est-ejes">${estRango().map(j => {
    const lunes = new Date(dias[j]).getUTCDay() === 1 && Math.abs(j - i) > 1;
    return `<span${abribles.has(dias[j]) ? ` data-est="fecha" data-valor="${dias[j]}"` : ''}${j === i ? ' class="est-hoy"' : ''}>${j === i || lunes ? Number(dias[j].slice(8)) : ''}</span>`;
  }).join('')}</span><span class="est-v">${escapeHtml(t('estTitulares'))}</span><span class="est-p">${escapeHtml(t('estDiferencia'))}</span></div>`;
}
// «Regional · Galicia» se pliega bajo «Regional»; una familia de un solo grupo
// se muestra como ese grupo. Mapa familia → grupo → dominios.
function familiasEstadisticas(catalogo, dominios, sinGrupo){
  const familias = new Map();
  for (const d of dominios){
    const g = catalogo[d]?.g || sinGrupo, f = estFamilia(g);
    if (!familias.has(f)) familias.set(f, new Map());
    const grupos = familias.get(f);
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g).push(d);
  }
  return familias;
}
function estPorVolumen(dominios, i){
  const n = normalidadEstadisticas(ESTADISTICAS.indice), v = d => n.valores(d)[i] ?? -1;
  return [...dominios].sort((a, b) => v(b) - v(a) || estNombre(a).localeCompare(estNombre(b)));
}
function estArbol(dominios, i){
  const abierta = g => ESTADISTICAS.abiertos.has('g:' + g), volumen = ds => estSuma(ds)[i] ?? -1;
  const medios = (ds, clase) => estPorVolumen(ds, i).map(d => estFilaMedio(d, { clase })).join('');
  return [...familiasEstadisticas(ESTADISTICAS.indice.medios, dominios, t('estSinSeguimiento'))]
    .map(([f, grupos]) => [f, grupos, [...grupos.values()].flat()]).sort((a, b) => volumen(b[2]) - volumen(a[2]))
    .map(([f, grupos, ds]) => {
      const fila = estFila('g:' + f, f, { clase: 'est-g', abierta: abierta(f) });
      if (!abierta(f)) return fila;
      if (grupos.size === 1) return fila + medios(ds, 'est-h');
      return fila + [...grupos].sort((a, b) => volumen(b[1]) - volumen(a[1])).map(([g, gs]) =>
        estFila('g:' + g, g.slice(f.length).replace(/^ · /, '') || g, { clase: 'est-h', abierta: abierta(g) }) + (abierta(g) ? medios(gs, 'est-hh') : '')).join('');
    }).join('');
}
// Las listas largas enseñan un tramo y un botón para el resto, si pasa de dos.
function estTramo(ids, clave, tope, zona){
  const todos = ESTADISTICAS.abiertos.has(clave), larga = ids.length > tope + 2;
  return (todos || !larga ? ids : ids.slice(0, tope)).map(d => estFilaMedio(d, { zona })).join('')
    + (larga ? `<button type="button" class="est-mas" data-est="mas" data-valor="${clave}" aria-expanded="${todos}">${escapeHtml(todos ? t('estVerMenos') : t('estVerTodos', { n: estNumero(ids.length) }))}</button>` : '');
}
function estLeyenda(){
  return `<ul class="est-ley">${[['sin-leer', 'estLeySinLeer'], ['muy-baja', 'estLeyMuyBaja'], ['baja', 'estLeyBaja'], ['normal', 'estLeyNormal'], ['alta', 'estLeyAlta'], ['muy-alta', 'estLeyMuyAlta'], ['hueco', 'estLeyHueco']]
    .map(([c, clave]) => `<li><i class="est-c ${c}" aria-hidden="true"></i>${escapeHtml(t(clave))}</li>`).join('')}</ul>`;
}
function estFilas(){
  const ids = estDominios(), i = estIndiceDia(), q = normalize(ESTADISTICAS.consulta);
  if (q){
    const hallados = estPorVolumen(ids.filter(d => normalize(d + ' ' + estNombre(d)).includes(q)), i);
    return hallados.length ? estTramo(hallados, 'busqueda', 40, 'busqueda') : `<p class="est-nota">${escapeHtml(t('estSinMedios'))}</p>`;
  }
  const raros = estRaros(ids, i).map(x => x.d);
  return estFila('', estNombreSeleccion(), { clase: 'est-g', zona: 'total' })
    + `<h3 class="est-sec">${escapeHtml(t('estRaros'))} · ${estNumero(raros.length)}</h3>`
    + (raros.length ? estTramo(raros, 'raros', 8, 'raros') : `<p class="est-nota">${escapeHtml(t('estSinRaros'))}</p>`)
    + `<h3 class="est-sec">${escapeHtml(t('estPorGrupo'))}</h3>` + estArbol(ids, i);
}
function estFrase(){
  const i = estIndiceDia(), ids = estDominios(), { valores, habitual } = estDatosDe(''), y = valores[i], b = habitual(i);
  const n = normalidadEstadisticas(ESTADISTICAS.indice), publican = ids.filter(d => n.valores(d)[i] > 0).length;
  let resto = '';
  if (y != null && b >= EST_MINIMO){
    const p = y / b - 1, dia = estSemana(ESTADISTICAS.fecha);
    resto = Math.abs(p) < .05 ? ', ' + escapeHtml(t('estFraseIgual', { dia }))
      : `, <b${p < 0 ? ' class="est-baja"' : ''}>${escapeHtml(t(p < 0 ? 'estFraseMenos' : 'estFraseMas', { p: estPorcentaje(Math.abs(p)), dia }))}</b>`;
  }
  return `<h2 id="est-vista-titulo" class="est-frase" tabindex="-1">${y == null ? escapeHtml(t('estSinDatos'))
    : `<b>${escapeHtml(t('estFrase', { n: estNumero(y), m: estNumero(publican) }))}</b>${resto}`}.</h2>`;
}
function estParrilla(){
  if (!estDominios().length) return `<h2 id="est-vista-titulo" class="est-frase" tabindex="-1">${escapeHtml(t(estModo(estAmbito()) ? 'estModoSinMedios' : 'estSinMedios'))}</h2>`;
  return `${estFrase()}<div style="--est-dias:${estRango().length}">${estEjes()}<div id="est-filas">${estFilas()}</div></div>${estLeyenda()}`;
}

// ── Detalle ────────────────────────────────────────────────────────────────
const estAlto = (n, max) => `${n ? Math.max(2, n / max * 100) : 0}%`;
const estTextoDia = (i, { valores, habitual, estado }) => t('estDiaTexto', { fecha: estFecha(ESTADISTICAS.indice.serie_dias[i], true),
  n: estado(i) === 'sin-leer' ? t('estSinLeer') : valores[i] == null ? t('estSinDatos') : estNumero(valores[i]) })
  + (habitual(i) == null ? '' : ` (${t('estHabitualCorto', { n: estNumero(Math.round(habitual(i))) })})`);
// Las barras son un solo alto en el tabulador: dentro se va con las flechas.
function estBarras(datos){
  const { serie_dias: dias, dias: publicados } = ESTADISTICAS.indice, { valores, habitual, estado } = datos, abribles = new Set(publicados.map(d => d.fecha));
  const max = Math.max(1, ...valores.map(v => v || 0), ...valores.map((_, i) => habitual(i) || 0));
  return `<h3>${escapeHtml(t('estEvolucion'))}</h3><div class="est-barras" role="group" aria-label="${escapeHtml(t('estEvolucion'))}">${dias.map((fecha, i) => {
    const texto = escapeHtml(estTextoDia(i, datos)), hoy = fecha === ESTADISTICAS.fecha, b = habitual(i);
    return `<button type="button" data-est="fecha" data-valor="${fecha}" data-zona="barras" class="${estado(i)}" tabindex="${hoy ? 0 : -1}"${hoy ? ' aria-current="date"' : ''}${abribles.has(fecha) ? '' : ' disabled'} aria-label="${texto}" title="${texto}" style="--est-valor:${estAlto(valores[i], max)}"><i></i>${b ? `<u style="bottom:${estAlto(b, max)}"></u>` : ''}</button>`;
  }).join('')}</div>
    <div class="est-eje"><span>${escapeHtml(estFecha(dias[0]))}</span><span class="est-eje-hab">${escapeHtml(t('estEjeHabitual'))}</span><span>${escapeHtml(estFecha(dias.at(-1)))}</span></div>`;
}
// Sin hora de publicación, el titular cuenta a la estimada o a la de recogida.
function estHoras(dominios){
  const porHora = Array(24).fill(0); let sinHora = 0;
  for (const d of dominios){
    const p = estDatoDia()?.medios[d]?.pub;
    if (!p) continue;
    (p.por_hora || []).slice(0, 24).forEach((n, h) => { if (Number.isFinite(n)) porHora[h] += n; });
    sinHora += p.titulares - (p.fechas?.con_hora || 0);
  }
  if (!porHora.some(n => n > 0)) return '';
  const max = Math.max(...porHora), pico = t('estPico', { hora: porHora.indexOf(max), n: estNumero(max) });
  return `<h3>${escapeHtml(t('estPorHora'))}</h3>
    <div class="est-barras est-horas" role="img" aria-label="${escapeHtml(pico)}">${porHora.map((n, h) => `<span style="--est-valor:${estAlto(n, max)}" title="${h} h: ${estNumero(n)}"><i></i></span>`).join('')}</div>
    <div class="est-eje">${[0, 6, 12, 18, 23].map(h => `<span>${h} h</span>`).join('')}</div>
    <p class="est-nota">${escapeHtml(pico)}${sinHora > 0 ? ' ' + escapeHtml(t('estHorasEstimadas', { n: estNumero(sinHora) })) : ''}</p>`;
}
// Lo que no tiene dato no se pinta: un «0» o un «—» de relleno no informa.
function estLista(pares){
  const visibles = pares.filter(([, v]) => v != null && v !== '');
  return visibles.length ? `<dl class="est-dl">${visibles.map(([nombre, v]) => `<dt>${escapeHtml(nombre)}</dt><dd>${typeof v === 'number' ? estNumero(v) : escapeHtml(v)}</dd>`).join('')}</dl>` : '';
}
function estSecciones(secciones){
  const filas = Object.entries(secciones || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return filas.length < 2 ? '' : `<h3>${escapeHtml(t('estSecciones'))}</h3>` + estLista(filas.map(([s, n]) => [s.replaceAll('-', ' '), n]));
}
// Los errores del día; si la pasada no los guardó, lo que respondió cada fuente.
function estErrores(runs){
  const errores = Object.entries(runs.errores || {});
  if (!errores.length) for (const [fuente, estados] of Object.entries(runs.intentos || {}))
    for (const [estado, n] of Object.entries(estados)) if (estado !== 'ok') errores.push([`${fuente}: ${estado}`, n]);
  return errores.length ? `<h3>${escapeHtml(t('estErrores'))}</h3>` + estLista(errores.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([e, n]) => [e, `× ${estNumero(n)}`])) : '';
}
function estRecogida(pub, runs){
  const filas = estLista([
    [t('estHorario'), pub?.primera && pub.ultima ? `${pub.primera}–${pub.ultima}` : null],
    [t('estRetraso'), estDuracion(pub?.retraso_min?.p50)],
    [t('estPasadasBuenas'), runs?.pasadas ? t('estNDe', { n: estNumero(runs.ok), total: estNumero(runs.pasadas) }) : null],
    [t('estRescates'), runs?.rescates || null],
    [t('estRachaFallos'), runs?.racha_fallos_min ? estDuracion(runs.racha_fallos_min) : null],
  ]);
  const fallo = runs?.ultimo_estado === 'fallo' ? `<p class="est-nota">${escapeHtml(t('estUltimaFallo'))}</p>` : '';
  return (filas || fallo ? `<h3>${escapeHtml(t('estRecogida'))}</h3>${filas}${fallo}` : '') + (runs ? estErrores(runs) : '');
}
function estDetalleDia(dominios, dominio){
  const s = ESTADISTICAS, dia = estDatoDia();
  if (!dia) return s.cargando ? `<p class="est-nota">${escapeHtml(t('estCargando'))}</p>`
    : s.error ? `<p class="est-aviso">${escapeHtml(t('estErrorDia'))} ${estBoton('reintentar', t('estReintentar'))}</p>` : '';
  const m = dia.medios[dominio];
  return estHoras(dominios) + (dominio ? estSecciones(m?.pub?.secciones) + estRecogida(m?.pub, m?.runs) : '');
}
// `titulo` es el id del encabezado: en móvil conviven el total y la hoja de un medio.
function estDetalle(clave, titulo){
  const s = ESTADISTICAS, dominio = clave.startsWith('m:') ? clave.slice(2) : '', dominios = estDominiosDe(clave), datos = estDatosDe(clave);
  if (!dominios.length) return '';
  const i = estIndiceDia(), y = datos.valores[i], b = datos.habitual(i), estado = datos.estado(i), n = normalidadEstadisticas(s.indice);
  const nombre = dominio ? estNombre(dominio) : clave ? clave.slice(2) : estNombreSeleccion();
  const fuentes = Object.keys(estDatoDia()?.medios[dominio]?.pub?.fuentes || {}).join(', ');
  const sub = dominio ? [dominio, estGrupoDe(dominio), fuentes].filter(Boolean).join(' · ') : t('estNMedios', { n: estNumero(dominios.length) });
  let aviso = '';
  if (dominio){
    const { pasadas, ok } = s.indice.serie[dominio] || {}, fallos = (pasadas?.[i] || 0) - (ok?.[i] || 0);
    const motivo = { 'sin-leer': 'estNoLeido', 'muy-baja': 'estMuyBaja', 'muy-alta': 'estMuyAlta' }[estado];
    const partes = [motivo && t(motivo), fallos > 0 && t('estFallaron', { n: estNumero(fallos), total: estNumero(pasadas[i]) })].filter(Boolean);
    if (motivo) aviso = `<p class="est-aviso">${partes.map(escapeHtml).join(' ')}</p>`;
  }
  const ritmo = dominio && b >= EST_MINIMO ? n.ritmo(dominio, i) : 1;
  return `<div class="est-det-cab"><div><h2 id="${titulo}" tabindex="-1">${escapeHtml(nombre)}</h2><p class="est-nota">${escapeHtml(sub)}</p></div>
    ${clave ? `<button type="button" class="est-ico" data-est="total" aria-label="${escapeHtml(t('estVolverTotal'))}" title="${escapeHtml(t('estVolverTotal'))}">${ico('x')}</button>` : ''}</div>
    <p class="est-cifra"><b>${estNumero(y)}</b> ${escapeHtml(y == null ? t('estSinDatos') : t('estTitulares').toLowerCase())}</p>
    <p>${escapeHtml(b == null ? t('estSinReferencia') : t('estHabitual', { dia: estSemana(s.fecha), n: estNumero(Math.round(b)) }))}${ritmo < .95 ? ' ' + escapeHtml(t('estRitmo', { n: estNumero(Math.round(b * ritmo)) })) : ''}</p>
    ${aviso}${estBarras(datos)}${estDetalleDia(dominios, dominio)}`;
}
