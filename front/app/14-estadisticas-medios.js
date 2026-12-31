/* Pantalla «Medios» de Estadísticas: la parrilla de 30 días y el detalle. El
   estado, la carga y la barra están en 14-estadisticas.js. Da hechos, sin
   interpretar subidas ni bajadas. Todo sale del índice salvo horas, secciones y
   recogida, que vienen en el fichero del día. */

const estSinLeer = (s, i) => s?.pasadas?.[i] > 0 && !(s.ok?.[i] > 0);
// Leído y sin titulares es un cero; sin lecturas buenas ni titulares, un hueco.
function estValor(s, i){
  const n = s?.titulares?.[i];
  return Number.isFinite(n) ? n : s?.ok?.[i] > 0 ? 0 : null;
}
const estFamilia = g => g.split(' · ')[0];
const estSerie = d => ESTADISTICAS.indice.serie[d];
const estGrupoDe = d => ESTADISTICAS.indice.medios[d]?.g || t('estSinSeguimiento');
const estNombre = d => ESTADISTICAS.indice.medios[d]?.n || d;
const estIndiceDia = () => ESTADISTICAS.indice.serie_dias.indexOf(ESTADISTICAS.fecha);
// 'f:' es una familia entera («Regional»); 'g:', un grupo exacto, que puede llamarse igual.
function estDominiosDe(clave){
  if (clave.startsWith('m:')) return [clave.slice(2)];
  const ids = estDominios(), g = clave.slice(2);
  return !clave ? ids : ids.filter(d => (clave.startsWith('f:') ? estFamilia(estGrupoDe(d)) : estGrupoDe(d)) === g);
}
// Titulares de cada día; null si ninguno de los medios tiene dato.
function estSuma(dominios){
  return ESTADISTICAS.indice.serie_dias.map((_, i) => dominios.reduce((total, d) => {
    const v = estValor(estSerie(d), i);
    return v == null ? total : (total ?? 0) + v;
  }, null));
}
// Referencia, no veredicto: la mediana de los otros mismos días de la semana de
// la ventana, dos como mínimo. Los días en que no se pudo leer no cuentan.
function estHabitual(dominios, i){
  const dias = ESTADISTICAS.indice.serie_dias, semana = j => new Date(dias[j]).getUTCDay();
  const v = estSuma(dominios).filter((n, j) => n != null && j !== i && semana(j) === semana(i) && !dominios.every(d => estSinLeer(estSerie(d), j))).sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length < 2 ? null : Math.round(v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2);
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
const estAlto = (n, max) => `${n ? Math.max(2, n / max * 100) : 0}%`;
const estTexto = (dominios, i) => {
  const v = estSuma(dominios)[i], sinLeer = dominios.length === 1 && estSinLeer(estSerie(dominios[0]), i);
  const partes = [v == null ? '' : `${estNumero(v)} ${t('estTitulares').toLowerCase()}`, sinLeer ? t('estSinLeer') : v == null ? t('estSinDatos') : ''];
  return `${estFecha(ESTADISTICAS.indice.serie_dias[i], true)}: ${partes.filter(Boolean).join(', ').toLowerCase()}`;
};
const estDiaCorto = () => estFecha(ESTADISTICAS.fecha, true);
function estPeriodo(rango){
  const dias = ESTADISTICAS.indice.serie_dias;
  return `${estFecha(dias[rango[0]])} – ${estFecha(dias[rango.at(-1)])}`;
}
// Cada gráfico: qué se mide, de cuándo y, a la derecha, su máximo.
function estTitulo(clave, periodo, maximo = ''){
  return `<h3 class="est-tit"><span>${escapeHtml(t(clave))} · ${escapeHtml(periodo)}</span>${maximo ? `<span>${escapeHtml(t('estMaximo', { n: maximo }))}</span>` : ''}</h3>`;
}
// Cifras con su referencia al lado; lo que no tiene dato no se pinta.
function estCifras(pares){
  return `<dl class="est-cifras">${pares.filter(([, v]) => v != null).map(([nombre, v]) => `<div><dt>${escapeHtml(nombre)}</dt><dd>${typeof v === 'number' ? estNumero(v) : escapeHtml(v)}</dd></div>`).join('')}</dl>`;
}
// Cada casilla es una barra: cuánto publicó ese día frente al mejor de los suyos.
function estFila(clave, nombre, { clase = '', abierta = null, zona = 'arbol' } = {}){
  const dominios = estDominiosDe(clave), valores = estSuma(dominios), i = estIndiceDia(), max = Math.max(1, ...valores.map(v => v || 0));
  const sinLeer = j => clave.startsWith('m:') && estSinLeer(estSerie(dominios[0]), j);
  return `<button type="button" class="est-fila ${clase}" data-est="sel" data-valor="${escapeHtml(clave)}" data-zona="${zona}"${abierta == null ? '' : ` aria-expanded="${abierta}"`}${ESTADISTICAS.sel === clave ? ' aria-current="true"' : ''}>
    <span class="est-n">${escapeHtml(nombre)}</span>
    <span class="est-tira" aria-hidden="true">${estRango().map(j => `<i class="est-c${sinLeer(j) ? ' sin-leer' : valores[j] == null ? ' hueco' : ''}${j === i ? ' est-hoy' : ''}" style="--est-valor:${estAlto(valores[j], max)}"></i>`).join('')}</span>
    <span class="est-v">${estNumero(valores[i])}${sinLeer(i) ? `<span class="sr-only"> ${escapeHtml(t('estSinLeer'))}</span>` : ''}</span>
    <span class="est-p">${estNumero(estHabitual(dominios, i))}</span></button>`;
}
const estFilaMedio = (d, opciones) => estFila('m:' + d, estNombre(d), opciones);
// Atajo de ratón: con teclado o al tacto se cambia de día con ‹ › o en las barras.
function estEjes(){
  const { serie_dias: dias, dias: publicados } = ESTADISTICAS.indice, i = estIndiceDia(), abribles = new Set(publicados.map(d => d.fecha));
  return `<div class="est-fila est-cab" aria-hidden="true"><span class="est-n">${escapeHtml(t('estPorDia'))} · ${escapeHtml(estPeriodo(estRango()))}</span><span class="est-ejes">${estRango().map(j => {
    const lunes = new Date(dias[j]).getUTCDay() === 1 && Math.abs(j - i) > 1;
    return `<span${abribles.has(dias[j]) ? ` data-est="fecha" data-valor="${dias[j]}"` : ''}${j === i ? ' class="est-hoy"' : ''}>${j === i || lunes ? Number(dias[j].slice(8)) : ''}</span>`;
  }).join('')}</span><span class="est-v">${escapeHtml(t('estTitulares'))}</span><span class="est-p">${escapeHtml(t('estHabitualCorto'))}</span></div>`;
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
  const v = d => estValor(estSerie(d), i) ?? -1;
  return [...dominios].sort((a, b) => v(b) - v(a) || estNombre(a).localeCompare(estNombre(b)));
}
function estArbol(dominios, i){
  const abierta = clave => ESTADISTICAS.abiertos.has(clave), volumen = ds => estSuma(ds)[i] ?? -1;
  const medios = (ds, clase) => estPorVolumen(ds, i).map(d => estFilaMedio(d, { clase })).join('');
  const grupo = (g, ds, nombre, clase, dentro) => estFila('g:' + g, nombre, { clase, abierta: abierta('g:' + g) }) + (abierta('g:' + g) ? medios(ds, dentro) : '');
  return [...familiasEstadisticas(ESTADISTICAS.indice.medios, dominios, t('estSinSeguimiento'))]
    .map(([f, grupos]) => [f, [...grupos], [...grupos.values()].flat()]).sort((a, b) => volumen(b[2]) - volumen(a[2]))
    .map(([f, grupos]) => {
      if (grupos.length === 1) return grupo(...grupos[0], grupos[0][0], 'est-g', 'est-h');
      return estFila('f:' + f, f, { clase: 'est-g', abierta: abierta('f:' + f) }) + (!abierta('f:' + f) ? ''
        : grupos.sort((a, b) => volumen(b[1]) - volumen(a[1])).map(([g, ds]) => grupo(g, ds, g.slice(f.length + 3) || g, 'est-h', 'est-hh')).join(''));
    }).join('');
}
// Las listas largas enseñan un tramo y un botón para el resto, si pasa de dos.
function estTramo(ids, clave, tope, zona){
  const todos = ESTADISTICAS.abiertos.has(clave), larga = ids.length > tope + 2;
  return (todos || !larga ? ids : ids.slice(0, tope)).map(d => estFilaMedio(d, { zona })).join('')
    + (larga ? `<button type="button" class="est-mas" data-est="mas" data-valor="${clave}" aria-expanded="${todos}">${escapeHtml(todos ? t('estVerMenos') : t('estVerTodos', { n: estNumero(ids.length) }))}</button>` : '');
}
function estLeyenda(){
  return `<ul class="est-ley"><li>${escapeHtml(t('estLeyBarra'))}</li>${[['sin-leer', 'estSinLeer'], ['hueco', 'estSinDatos']]
    .map(([c, clave]) => `<li><i class="est-c ${c}" aria-hidden="true"></i>${escapeHtml(t(clave))}</li>`).join('')}</ul>`;
}
// Medios sin ninguna lectura buena ese día; antes los que más suelen publicar.
function estSinLeerEn(dominios, i){
  const h = d => estHabitual([d], i) ?? -1;
  return dominios.filter(d => estSinLeer(estSerie(d), i)).sort((a, b) => h(b) - h(a) || estNombre(a).localeCompare(estNombre(b)));
}
function estFilas(){
  const ids = estDominios(), i = estIndiceDia(), q = normalize(ESTADISTICAS.consulta);
  if (q){
    const hallados = estPorVolumen(ids.filter(d => normalize(d + ' ' + estNombre(d)).includes(q)), i);
    return hallados.length ? estTramo(hallados, 'busqueda', 40, 'busqueda') : `<p class="est-nota">${escapeHtml(t('estSinMedios'))}</p>`;
  }
  const sinLeer = estSinLeerEn(ids, i);
  return estFila('', estNombreSeleccion(), { clase: 'est-g', zona: 'total' })
    + (sinLeer.length ? `<h3 class="est-sec">${escapeHtml(t('estSinLeer'))} · ${estNumero(sinLeer.length)}</h3>` + estTramo(sinLeer, 'sin-leer', 8, 'sin-leer') : '')
    + `<h3 class="est-sec">${escapeHtml(t('estPorGrupo'))}</h3>` + estArbol(ids, i);
}
// El total y el de una semana antes, cada uno con los medios que faltaron.
function estTotales(){
  const { indice, fecha } = ESTADISTICAS, i = estIndiceDia(), ids = estDominios(), total = estSuma(ids);
  const j = indice.serie_dias.indexOf(new Date(Date.parse(fecha) - 7 * 864e5).toISOString().slice(0, 10));
  const faltaban = j < 0 ? 0 : estSinLeerEn(ids, j).length;
  return `<h2 id="est-vista-titulo" tabindex="-1">${escapeHtml([t('estGuardados'), estNombreSeleccion(), estDiaCorto()].join(' · '))}</h2>` + estCifras([
    [t('estTitulares'), total[i] ?? t('estSinDatos')],
    [`${t('estSemanaAntes')}, ${j < 0 ? '' : estFecha(indice.serie_dias[j], true)}${faltaban ? ` · ${t('estSinLeer').toLowerCase()}: ${estNumero(faltaban)}` : ''}`, total[j]],
    [t('estConTitulares'), ids.filter(d => estValor(estSerie(d), i) > 0).length],
    [t('estMediosSinLeer'), estSinLeerEn(ids, i).length || null],
  ]);
}
function estParrilla(){
  if (!estDominios().length) return `<h2 id="est-vista-titulo" tabindex="-1">${escapeHtml(t(estModo(estAmbito()) ? 'estModoSinMedios' : 'estSinMedios'))}</h2>`;
  return `${estTotales()}<div style="--est-dias:${estRango().length}">${estEjes()}<div id="est-filas">${estFilas()}</div></div>${estLeyenda()}`;
}

// ── Detalle ────────────────────────────────────────────────────────────────
// Las barras son un solo alto en el tabulador: dentro se va con las flechas.
function estBarras(dominios){
  const { serie_dias: dias, dias: publicados } = ESTADISTICAS.indice, abribles = new Set(publicados.map(d => d.fecha));
  const valores = estSuma(dominios), max = Math.max(1, ...valores.map(v => v || 0));
  const titulo = [t('estPorDia'), estPeriodo([0, dias.length - 1])].join(', ');
  return estTitulo('estPorDia', estPeriodo([0, dias.length - 1]), estNumero(max)) + `<div class="est-barras" role="group" aria-label="${escapeHtml(titulo)}">${dias.map((fecha, i) => {
    const texto = escapeHtml(estTexto(dominios, i)), hoy = fecha === ESTADISTICAS.fecha, sinLeer = dominios.length === 1 && estSinLeer(estSerie(dominios[0]), i);
    return `<button type="button" data-est="fecha" data-valor="${fecha}" data-zona="barras"${sinLeer ? ' class="sin-leer"' : ''} tabindex="${hoy ? 0 : -1}"${hoy ? ' aria-current="date"' : ''}${abribles.has(fecha) ? '' : ' disabled'} aria-label="${texto}" title="${texto}" style="--est-valor:${estAlto(valores[i], max)}"><i></i></button>`;
  }).join('')}</div>
    <div class="est-eje"><span>${escapeHtml(estFecha(dias[0]))}</span><span>${escapeHtml(estFecha(dias.at(-1)))}</span></div>`;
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
  const max = Math.max(...porHora), maximo = `${estNumero(max)} (${porHora.indexOf(max)} h)`, unidad = t('estTitulares').toLowerCase();
  return `${estTitulo('estPorHora', estDiaCorto(), maximo)}
    <div class="est-barras est-horas" role="img" aria-label="${escapeHtml(`${t('estPorHora')}, ${t('estMaximo', { n: maximo })}`)}">${porHora.map((n, h) => `<span style="--est-valor:${estAlto(n, max)}" title="${h} h: ${estNumero(n)} ${escapeHtml(unidad)}"><i></i></span>`).join('')}</div>
    <div class="est-eje">${[0, 6, 12, 18, 23].map(h => `<span>${h} h</span>`).join('')}</div>${estLista([[t('estHoraEstimada'), sinHora > 0 ? sinHora : null]])}`;
}
// Lo que no tiene dato no se pinta: un «0» o un «—» de relleno no informa.
function estLista(pares){
  const visibles = pares.filter(([, v]) => v != null && v !== '');
  return visibles.length ? `<dl class="est-dl">${visibles.map(([nombre, v]) => `<dt>${escapeHtml(nombre)}</dt><dd>${typeof v === 'number' ? estNumero(v) : escapeHtml(v)}</dd>`).join('')}</dl>` : '';
}
function estSecciones(secciones){
  const filas = Object.entries(secciones || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return filas.length < 2 ? '' : estTitulo('estSecciones', estDiaCorto()) + estLista(filas.map(([s, n]) => [s.replaceAll('-', ' '), n]));
}
// Los errores del día; si la pasada no los guardó, lo que respondió cada fuente.
function estErrores(runs){
  const errores = Object.entries(runs.errores || {});
  if (!errores.length) for (const [fuente, estados] of Object.entries(runs.intentos || {}))
    for (const [estado, n] of Object.entries(estados)) if (estado !== 'ok') errores.push([`${fuente}: ${estado}`, n]);
  return errores.length ? estTitulo('estErrores', estDiaCorto()) + estLista(errores.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([e, n]) => [e, `× ${estNumero(n)}`])) : '';
}
function estRecogida(pub, runs){
  const filas = estLista([
    [t('estHorario'), pub?.primera && pub.ultima ? `${pub.primera}–${pub.ultima}` : null],
    [t('estRetraso'), estDuracion(pub?.retraso_min?.p50)],
    [t('estPasadasBuenas'), runs?.pasadas ? t('estNDe', { n: estNumero(runs.ok), total: estNumero(runs.pasadas) }) : null],
    [t('estRescates'), runs?.rescates || null],
    [t('estUltimaLectura'), runs?.ultimo_estado === 'fallo' ? t('estFallida') : null],
    [t('estRachaFallos'), runs?.racha_fallos_min ? estDuracion(runs.racha_fallos_min) : null],
  ]);
  return (filas ? estTitulo('estRecogida', estDiaCorto()) + filas : '') + (runs ? estErrores(runs) : '');
}
function estDetalleDia(dominios, dominio){
  const s = ESTADISTICAS, dia = estDatoDia();
  if (!dia) return s.cargando ? `<p class="est-nota">${escapeHtml(t('estCargando'))}</p>`
    : s.error ? `<p class="est-aviso">${escapeHtml(t('estErrorDia'))} ${estBoton('reintentar', t('estReintentar'))}</p>` : '';
  const m = dia.medios[dominio];
  return estHoras(dominios) + (dominio ? estSecciones(m?.pub?.secciones) + estRecogida(m?.pub, m?.runs) : '');
}
// En móvil conviven el total, debajo de la lista, y la hoja de un medio.
function estDetalle(clave, hoja = false){
  const s = ESTADISTICAS, dominio = clave.startsWith('m:') ? clave.slice(2) : '', dominios = estDominiosDe(clave);
  if (!dominios.length) return '';
  const i = estIndiceDia(), y = estSuma(dominios)[i], habitual = estHabitual(dominios, i), sinLeer = estSinLeerEn(dominios, i).length;
  const nombre = dominio ? estNombre(dominio) : clave ? clave.slice(2) : estNombreSeleccion();
  const fuentes = Object.keys(estDatoDia()?.medios[dominio]?.pub?.fuentes || {}).join(', ');
  const sub = dominio ? [dominio, estGrupoDe(dominio), fuentes].filter(Boolean).join(' · ') : t('estNMedios', { n: estNumero(dominios.length) });
  return `${hoja ? estPasos('est-hoja') : ''}<div class="est-det-cab"><div><h2 id="${hoja ? 'est-hoja' : 'est-detalle'}-titulo" tabindex="-1">${escapeHtml(nombre)}</h2><p class="est-nota">${escapeHtml(sub)}</p></div>
    ${clave ? `<button type="button" class="est-ico" data-est="total" aria-label="${escapeHtml(t('estVolverTotal'))}" title="${escapeHtml(t('estVolverTotal'))}">${ico('x')}</button>` : ''}</div>
    ${estCifras([[`${t('estTitulares')}, ${estDiaCorto()}`, y ?? t(dominio && sinLeer ? 'estSinLeer' : 'estSinDatos')], [t('estHabitual', { dia: estSemana(s.fecha) }), habitual],
      dominio ? [t('estLectura'), sinLeer && y != null ? t('estSinLeer') : null] : [t('estMediosSinLeer'), sinLeer || null]])}
    ${estBarras(dominios)}${estDetalleDia(dominios, dominio)}`;
}
