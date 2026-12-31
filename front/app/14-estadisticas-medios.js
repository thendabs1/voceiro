/* Pantalla «Medios» de Estadísticas: la parrilla de 30 días y el detalle. El
   estado, la carga y la barra están en 14-estadisticas.js. Da cifras y
   rótulos, sin frases. Todo sale del índice salvo horas, secciones y
   recogida, que vienen en el fichero del día. */

// Ninguna lectura buena: también si hay titulares rescatados y ni una pasada.
const estSinLeer = (s, i) => !(s?.ok?.[i] > 0) && (s?.pasadas?.[i] > 0 || Number.isFinite(s?.titulares?.[i]));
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
// Lo de cada medio se calcula una vez por índice: la parrilla lo pide miles de veces.
// Habitual: la mediana de los otros mismos días de la semana de la ventana en que
// se pudo leer, dos como mínimo.
const EST_MEDIOS = new WeakMap();
function estMedio(d){
  const { indice } = ESTADISTICAS;
  if (!EST_MEDIOS.has(indice)) EST_MEDIOS.set(indice, new Map());
  const medios = EST_MEDIOS.get(indice);
  if (!medios.has(d)){
    const s = estSerie(d), semana = indice.serie_dias.map(f => new Date(f).getUTCDay());
    const valores = semana.map((_, i) => estValor(s, i)), sinLeer = semana.map((_, i) => estSinLeer(s, i));
    const habitual = semana.map((dia, i) => {
      const v = valores.filter((n, j) => n != null && !sinLeer[j] && j !== i && semana[j] === dia).sort((a, b) => a - b), m = v.length >> 1;
      return v.length < 2 ? null : v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
    });
    medios.set(d, { valores, sinLeer, habitual });
  }
  return medios.get(d);
}
const EST_MINIMO = 10;
// Los tramos del color, en % ya redondeado; la leyenda sale de aquí.
const EST_TRAMOS = [['muy-baja', -Infinity, -50], ['baja', -49, -30], ['parecido', -29, 49], ['alta', 50, 99], ['muy-alta', 100, Infinity]];
// Cada día de una fila: titulares (null si no hay dato), habitual y diferencia en %.
// En un grupo se comparan los mismos medios en los dos lados: los leídos ese día que
// tienen habitual. Con un habitual menor de 10, uno o dos titulares cambian mucho
// el %, y no se da.
function estDatos(dominios){
  const medios = dominios.map(estMedio);
  return ESTADISTICAS.indice.serie_dias.map((_, i) => {
    let titulares = null, suyos = 0, suma = 0, conHabitual = 0, comparados = 0, sinLeer = 0;
    for (const m of medios){
      const v = m.valores[i], h = m.habitual[i], leido = v != null && !m.sinLeer[i];
      if (v != null) titulares += v;
      if (m.sinLeer[i]) sinLeer++;
      if (h == null || !leido && medios.length > 1) continue;
      suma += h; conHabitual++;
      if (leido){ suyos += v; comparados++; }
    }
    // Sin redondear: con 9,5 no se llega al mínimo, y 16 frente a 10,5 es un +52 %.
    const habitual = conHabitual ? suma : null;
    const diferencia = comparados && habitual >= EST_MINIMO ? Math.round((suyos / habitual - 1) * 100) || 0 : null;
    const tono = sinLeer && sinLeer === medios.length ? 'sin-leer' : titulares == null ? 'hueco'
      : diferencia == null ? 'sin-comparar' : EST_TRAMOS.find(([, , hasta]) => diferencia <= hasta)[0];
    return { titulares, habitual, diferencia, comparados, tono };
  });
}
// Una mediana de dos días puede acabar en ,5: en cifras pequeñas se nota.
const estCifraHabitual = h => h == null ? null : estNumero(h < 100 ? h : Math.round(h));
const estTitularesEn = (dominios, i) => dominios.reduce((total, d) => { const v = estMedio(d).valores[i]; return v == null ? total : total + v; }, null);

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
const estSinComparar = () => t('estSinComparar', { n: EST_MINIMO });
const estTexto = ({ titulares, habitual, diferencia, tono }, i) => {
  const partes = [titulares == null ? '' : `${estNumero(titulares)} ${t('estTitulares')}`, tono === 'sin-leer' ? t('estSinLeer') : titulares == null ? t('estSinDatos') : '',
    habitual == null ? '' : `${t('estHabitualCorto')}: ${estCifraHabitual(habitual)}`, tono === 'sin-comparar' ? estSinComparar() : estPorcentaje(diferencia)];
  return `${estFecha(ESTADISTICAS.indice.serie_dias[i], true)}: ${partes.filter(Boolean).join(' · ').toLowerCase()}`;
};
const estDiaCorto = () => estFecha(ESTADISTICAS.fecha, true);
function estPeriodo(rango){
  const dias = ESTADISTICAS.indice.serie_dias;
  return `${estFecha(dias[rango[0]])} – ${estFecha(dias[rango.at(-1)])}`;
}
// Cada gráfico: qué se mide, de cuándo y, a la derecha, su máximo.
function estTitulo(clave, periodo, maximo = ''){
  return `<h3 class="est-tit"><span>${escapeHtml([t(clave), periodo].filter(Boolean).join(' · '))}</span>${maximo ? `<span>${escapeHtml(t('estMaximo', { n: maximo }))}</span>` : ''}</h3>`;
}
// Cifras con su referencia al lado; lo que no tiene dato no se pinta.
function estCifras(pares){
  return `<dl class="est-cifras">${pares.filter(([, v]) => v != null).map(([nombre, v]) => `<div><dt>${escapeHtml(nombre)}</dt><dd>${typeof v === 'number' ? estNumero(v) : escapeHtml(v)}</dd></div>`).join('')}</dl>`;
}
// Cada casilla, un día: su color dice la diferencia con lo habitual.
function estFila(clave, nombre, { clase = '', abierta = null, zona = 'arbol' } = {}){
  const datos = estDatos(estDominiosDe(clave)), i = estIndiceDia(), hoy = datos[i];
  const diferencia = hoy.tono === 'sin-leer' ? t('estSinLeer').toLowerCase() : estPorcentaje(hoy.diferencia);
  return `<button type="button" class="est-fila ${clase}" data-est="sel" data-valor="${escapeHtml(clave)}" data-zona="${zona}"${abierta == null ? '' : ` aria-expanded="${abierta}"`}${ESTADISTICAS.sel === clave ? ' aria-current="true"' : ''}>
    <span class="est-n">${escapeHtml(nombre)}</span>
    <span class="est-tira" aria-hidden="true">${estRango().map(j => `<i class="est-c ${datos[j].tono}${j === i ? ' est-hoy' : ''}"></i>`).join('')}</span>
    <span class="est-v">${estNumero(hoy.titulares)}${hoy.tono === 'sin-comparar' ? `<span class="sr-only"> ${escapeHtml(estSinComparar())}</span>` : ''}</span>
    ${diferencia ? `<span class="est-p">${escapeHtml(diferencia)}</span>` : ''}</button>`;
}
const estFilaMedio = (d, opciones) => estFila('m:' + d, estNombre(d), opciones);
// Atajo de ratón: con teclado o al tacto se cambia de día con ‹ › o en las barras.
function estEjes(){
  const { serie_dias: dias, dias: publicados } = ESTADISTICAS.indice, i = estIndiceDia(), abribles = new Set(publicados.map(d => d.fecha));
  return `<div class="est-fila est-cab" aria-hidden="true"><span class="est-n">${escapeHtml(t('estDiferencia'))} · ${escapeHtml(estPeriodo(estRango()))}</span><span class="est-ejes">${estRango().map(j => {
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
  const v = d => estMedio(d).valores[i] ?? -1;
  return [...dominios].sort((a, b) => v(b) - v(a) || estNombre(a).localeCompare(estNombre(b)));
}
function estArbol(dominios, i){
  const abierta = clave => ESTADISTICAS.abiertos.has(clave), volumen = ds => estTitularesEn(ds, i) ?? -1;
  const medios = (ds, clase) => estPorVolumen(ds, i).map(d => estFilaMedio(d, { clase })).join('');
  // En móvil un grupo no abre detalle, que es donde va este botón: se pone bajo su fila.
  const comunidad = (clave, clase) => estMovil() && estEsRegional(clave) ? `<div class="est-ir ${clase}">${estBotonComunidades(clave)}</div>` : '';
  const grupo = (g, ds, nombre, clase, dentro) => estFila('g:' + g, nombre, { clase, abierta: abierta('g:' + g) }) + (abierta('g:' + g) ? comunidad('g:' + g, dentro) + medios(ds, dentro) : '');
  return [...familiasEstadisticas(ESTADISTICAS.indice.medios, dominios, t('estSinSeguimiento'))]
    .map(([f, grupos]) => [f, [...grupos], [...grupos.values()].flat()]).sort((a, b) => volumen(b[2]) - volumen(a[2]))
    .map(([f, grupos]) => {
      if (grupos.length === 1) return grupo(...grupos[0], grupos[0][0], 'est-g', 'est-h');
      return estFila('f:' + f, f, { clase: 'est-g', abierta: abierta('f:' + f) }) + (!abierta('f:' + f) ? ''
        : comunidad('f:' + f, 'est-h') + grupos.sort((a, b) => volumen(b[1]) - volumen(a[1])).map(([g, ds]) => grupo(g, ds, g.slice(f.length + 3) || g, 'est-h', 'est-hh')).join(''));
    }).join('');
}
function estVerTodos(clave, n, texto = 'estVerTodos'){
  const todos = ESTADISTICAS.abiertos.has(clave);
  return `<button type="button" class="est-mas" data-est="mas" data-valor="${clave}" aria-expanded="${todos}">${escapeHtml(todos ? t('estVerMenos') : t(texto, { n: estNumero(n) }))}</button>`;
}
// Las listas largas enseñan un tramo y un botón para el resto, si pasa de dos.
function estTramo(ids, clave, tope, zona){
  const todos = ESTADISTICAS.abiertos.has(clave), larga = ids.length > tope + 2;
  return (todos || !larga ? ids : ids.slice(0, tope)).map(d => estFilaMedio(d, { zona })).join('')
    + (larga ? estVerTodos(clave, ids.length) : '');
}
function estLeyenda(){
  const tramo = ([c, de, a]) => [c, de === -Infinity ? `≤ ${estPorcentaje(a)}` : a === Infinity ? `≥ ${estPorcentaje(de)}` : `${estPorcentaje(de)} … ${estPorcentaje(a)}`];
  return `<ul class="est-ley"><li>${escapeHtml(t('estDifHabitual'))}</li>${[...EST_TRAMOS.map(tramo), ['sin-leer', t('estSinLeer')], ['sin-comparar', estSinComparar()], ['hueco', t('estSinDatos')]]
    .map(([c, texto]) => `<li><i class="est-c ${c}" aria-hidden="true"></i>${escapeHtml(texto)}</li>`).join('')}</ul>`;
}
// Medios sin ninguna lectura buena ese día; antes los que más suelen publicar.
function estSinLeerEn(dominios, i){
  return estPorHabitual(dominios.filter(d => estSinLeer(estSerie(d), i)), i);
}
function estPorHabitual(dominios, i){
  const h = d => estMedio(d).habitual[i] ?? -1;
  return dominios.sort((a, b) => h(b) - h(a) || estNombre(a).localeCompare(estNombre(b)));
}
// Los no leídos y, detrás, los demás de mayor a menor diferencia, sea de más o de menos.
function estMayorDiferencia(dominios, i){
  const p = new Map(dominios.map(d => [d, estDatos([d])[i].diferencia]));
  return [...estSinLeerEn(dominios, i), ...estPorHabitual(dominios.filter(d => p.get(d) != null), i).sort((a, b) => Math.abs(p.get(b)) - Math.abs(p.get(a)))];
}
function estFilas(){
  const ids = estDominios(), i = estIndiceDia(), q = normalize(ESTADISTICAS.consulta);
  if (q){
    const hallados = estPorVolumen(ids.filter(d => normalize(d + ' ' + estNombre(d)).includes(q)), i);
    return hallados.length ? estTramo(hallados, 'busqueda', 40, 'busqueda') : `<p class="est-nota">${escapeHtml(t('estSinMedios'))}</p>`;
  }
  const orden = estMayorDiferencia(ids, i);
  return estFila('', estNombreSeleccion(), { clase: 'est-g', zona: 'total' })
    + (orden.length ? `<h3 class="est-sec">${escapeHtml(t('estMayorDiferencia'))}</h3>` + estTramo(orden, 'diferencia', 10, 'diferencia') : '')
    + `<h3 class="est-sec">${escapeHtml(t('estPorGrupo'))}</h3>` + estArbol(ids, i);
}
// Los que no se leyeron ese día, también si no hubo pasadas. No cuentan los que no
// tienen nada en toda la ventana: ya no se siguen.
function estFaltan(dominios, i){
  const algo = v => v?.some(n => n != null);
  return dominios.map(estSerie).filter(s => s && !(s.ok?.[i] > 0) && (algo(s.pasadas) || algo(s.titulares))).length;
}
// El total y el de una semana antes, cada uno con los medios que faltaron.
function estTotales(){
  const { indice, fecha } = ESTADISTICAS, i = estIndiceDia(), ids = estDominios();
  const j = indice.serie_dias.indexOf(new Date(Date.parse(fecha) - 7 * 864e5).toISOString().slice(0, 10));
  const faltaban = j < 0 ? 0 : estFaltan(ids, j);
  return `<h2 id="est-vista-titulo" tabindex="-1">${escapeHtml([t('estGuardados'), estNombreSeleccion(), estDiaCorto()].join(' · '))}</h2>` + estCifras([
    [t('estTitulares'), estTitularesEn(ids, i) ?? t('estSinDatos')],
    [`${t('estSemanaAntes')}, ${j < 0 ? '' : estFecha(indice.serie_dias[j], true)}${faltaban ? ` · ${t('estSinLeer').toLowerCase()}: ${estNumero(faltaban)}` : ''}`, j < 0 ? null : estTitularesEn(ids, j)],
    [t('estConTitulares'), ids.filter(d => estValor(estSerie(d), i) > 0).length],
    [t('estMediosSinLeer'), estFaltan(ids, i) || null],
  ]);
}
function estParrilla(){
  if (!estDominios().length) return `<h2 id="est-vista-titulo" tabindex="-1">${escapeHtml(t(estModo(estAmbito()) ? 'estModoSinMedios' : 'estSinMedios'))}</h2>`;
  return `${estTotales()}<div style="--est-dias:${estRango().length}">${estEjes()}<div id="est-filas">${estFilas()}</div></div>${estLeyenda()}`;
}

// ── Detalle ────────────────────────────────────────────────────────────────
// Las barras son un solo alto en el tabulador: dentro se va con las flechas.
function estBarras(datos){
  const { serie_dias: dias, dias: publicados } = ESTADISTICAS.indice, abribles = new Set(publicados.map(d => d.fecha));
  const mayor = Math.max(...datos.map(x => x.titulares || 0)), max = Math.max(1, mayor, ...datos.map(x => x.habitual || 0));
  const titulo = [t('estPorDia'), estPeriodo([0, dias.length - 1])].join(', ');
  return estTitulo('estPorDia', estPeriodo([0, dias.length - 1]), estNumero(mayor)) + `<div class="est-barras" role="group" aria-label="${escapeHtml(titulo)}">${dias.map((fecha, i) => {
    const { titulares, habitual, tono } = datos[i], texto = escapeHtml(estTexto(datos[i], i)), hoy = fecha === ESTADISTICAS.fecha;
    return `<button type="button" data-est="fecha" data-valor="${fecha}" data-zona="barras" class="${tono}" tabindex="${hoy ? 0 : -1}"${hoy ? ' aria-current="date"' : ''}${abribles.has(fecha) ? '' : ' disabled'} aria-label="${texto}" title="${texto}" style="--est-valor:${estAlto(titulares, max)}"><i></i>${habitual ? `<u style="bottom:${estAlto(habitual, max)}"></u>` : ''}</button>`;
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
    sinHora -= p.fechas?.con_hora || 0;
  }
  if (!porHora.some(n => n > 0)) return '';
  sinHora += porHora.reduce((a, b) => a + b, 0);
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
// Las palabras que un medio usa más que aquellos con los que se compara, por mil
// titulares de cada parte. Sin fichero (no es prensa de España o aún no se ha
// publicado) no se dice nada.
const estFicheroMedio = d => `palabras-medio-${encodeURIComponent(d)}.json`;
const estPorMil = n => estFormato(Intl.NumberFormat, { minimumFractionDigits: n && n < 1 ? 2 : 1, maximumFractionDigits: n && n < 1 ? 2 : 1 }).format(n);
function estPropias(dominio){
  const f = EST_FICHEROS.get(estFicheroMedio(dominio)), p = f?.datos;
  if (f?.error) return estReintentar(estFicheroMedio(dominio), 'estErrorPalabras');
  if (!p) return p === null ? '' : `<p class="est-nota">${escapeHtml(t('estCargando'))}</p>`;
  const titulo = estTitulo('estPropias', p.periodo.map(x => estFecha(x)).join(' – '));
  if (!p.frente || !p.propias.length) return `${titulo}<p class="est-nota">${escapeHtml(t(p.frente ? 'estSinPropias' : 'estSinFrente'))}</p>`;
  const max = Math.max(...p.propias.map(x => x.por_mil)), todas = ESTADISTICAS.abiertos.has('propias'), larga = p.propias.length > 10;
  const { grupo, l, medios, titulares } = p.frente;
  const quienes = [grupo || t('estPrensaEspana'), estFormato(Intl.DisplayNames, { type: 'language' }).of(l), t('estNMedios', { n: estNumero(medios) }), t('estNTitulares', { n: estNumero(titulares) })].join(' · ');
  return `${titulo}<table class="est-tabla est-propias"><thead><tr><th scope="col"><span class="sr-only">${escapeHtml(t('estPalabra'))}</span></th><td></td><th scope="col">${escapeHtml(t('estEsteMedio'))}</th><th scope="col">${escapeHtml(t('estDemas'))}</th></tr></thead><tbody>
    ${(todas || !larga ? p.propias : p.propias.slice(0, 8)).map(x => `<tr><th scope="row">${escapeHtml(x.t)}</th><td aria-hidden="true"><i style="width:${x.por_mil / max * 100}%"></i></td><td>${estPorMil(x.por_mil)}</td><td>${estPorMil(x.demas)}</td></tr>`).join('')}</tbody></table>
    ${larga ? estVerTodos('propias', p.propias.length) : ''}<p class="est-nota">${escapeHtml(`${t('estDemas')}: ${quienes}`)}</p>`;
}
// En móvil conviven el total, debajo de la lista, y la hoja de un medio.
function estDetalle(clave, hoja = false){
  const s = ESTADISTICAS, dominio = clave.startsWith('m:') ? clave.slice(2) : '', dominios = estDominiosDe(clave);
  if (!dominios.length) return '';
  const i = estIndiceDia(), datos = estDatos(dominios), { titulares: y, habitual, diferencia, comparados, tono } = datos[i], sinLeer = estFaltan(dominios, i);
  const nombre = dominio ? estNombre(dominio) : clave ? clave.slice(2) : estNombreSeleccion();
  const fuentes = Object.keys(estDatoDia()?.medios[dominio]?.pub?.fuentes || {}).join(', ');
  const sub = dominio ? [dominio, estGrupoDe(dominio), fuentes].filter(Boolean).join(' · ') : t('estNMedios', { n: estNumero(dominios.length) });
  return `${hoja ? estPasos('est-hoja') : ''}<div class="est-det-cab"><div><h2 id="${hoja ? 'est-hoja' : 'est-detalle'}-titulo" tabindex="-1">${escapeHtml(nombre)}</h2><p class="est-nota">${escapeHtml(sub)}</p></div>
    ${clave ? `<span class="est-det-botones">${estBotonComunidades(clave)}<button type="button" class="est-ico" data-est="total" aria-label="${escapeHtml(t('estVolverTotal'))}" title="${escapeHtml(t('estVolverTotal'))}">${ico('x')}</button></span>` : ''}</div>
    ${estCifras([[`${t('estTitulares')}, ${estDiaCorto()}`, y ?? t(tono === 'sin-leer' ? 'estSinLeer' : 'estSinDatos')], [t('estHabitual', { dia: estSemana(s.fecha) }), estCifraHabitual(habitual)], [t('estDiferencia'), estPorcentaje(diferencia) || null]])}${estLista(dominio ? [[t('estLectura'), sinLeer && y != null ? t('estSinLeer') : null]]
      : [[t('estComparados'), habitual == null ? null : t('estNDe', { n: estNumero(comparados), total: estNumero(dominios.length) })], [t('estMediosSinLeer'), sinLeer || null]])}
    ${estBarras(datos)}${dominio ? estConDatos(() => estPropias(dominio)) : ''}${estDetalleDia(dominios, dominio)}`;
}
