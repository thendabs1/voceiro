/* Pantalla «Agenda» de Estadísticas: cuántas citas tiene cada deporte y cada
   competición por semana. El estado, la carga y la barra están en
   14-estadisticas.js. Lee un solo fichero; su formato, en agenda/README.md
   («Estadísticas de citas»). Nada se suma aquí: la semana, los días y el total
   de cada deporte vienen dados, porque una cita puede contar en varios. */
const EST_CITAS = 'estadisticas-agenda.json';
const EST_CITAS_MOVIL = 12;   // semanas que caben en móvil
const EST_UNIDADES = { partidos: 'estUPartidos', pruebas: 'estUPruebas', torneos: 'estUTorneos', carreras: 'estUCarreras' };
const estCitasDatos = () => EST_FICHEROS.get(EST_CITAS)?.datos;
const estSemanas = () => estCitasDatos()?.semanas || [];
// La de hoy en Madrid; si no está publicada, la del día del fichero.
const estSemanaActual = () => [estHoy(), estCitasDatos()?.hoy].map(dia => estSemanas().find(l => l <= dia && dia <= estMasDias(l, 6))).find(Boolean) || estSemanas()[0] || '';
// Sin elegir ninguna, o si ya salió de las publicadas, la de hoy.
const estLunes = () => estSemanas().includes(ESTADISTICAS.semana) ? ESTADISTICAS.semana : estSemanaActual();
const estMasDias = (dia, n) => new Date(Date.parse(dia) + n * 864e5).toISOString().slice(0, 10);
// Entre dos años, formatRange pondría los dos: en una semana sobran.
const estLapso = lunes => {
  const domingo = estMasDias(lunes, 6);
  return lunes.slice(0, 4) !== domingo.slice(0, 4) ? `${estFecha(lunes)} – ${estFecha(domingo)}`
    : estFormato(Intl.DateTimeFormat, { day: 'numeric', month: 'short', timeZone: 'UTC' }).formatRange(new Date(lunes), new Date(domingo));
};
// «Por venir» cuenta desde el día del fichero: si no es el de hoy, se dice cuál ('' si lo es).
const estDesde = () => estCitasDatos().hoy === estHoy() ? '' : t('estDesdeDia', { fecha: estFecha(estCitasDatos().hoy) });
const estTextoPorVenir = () => [t('estPorVenir'), estDesde()].filter(Boolean).join(' ');
const estUnidad = (unidad, n) => EST_UNIDADES[unidad] ? t(EST_UNIDADES[unidad] + (n === 1 ? '1' : '')) : unidad;
const estMayuscula = s => s.charAt(0).toUpperCase() + s.slice(1);
const estNombreDeporte = id => id === 'balonmano' ? t('estBalonmano') : CAL_NOMBRES_DEPORTE[id] ? t(CAL_NOMBRES_DEPORTE[id]) : estMayuscula(id);

// 'd:<deporte>' o 'c:<competición>'.
function estCita(clave){
  const p = estCitasDatos(), id = clave.slice(2), deporte = clave.startsWith('d:'), x = (deporte ? p?.deportes : p?.competiciones)?.[id];
  if (!x) return null;
  return deporte ? { ...x, clave, nombre: estNombreDeporte(id), codigos: x.competiciones }
    : { ...x, clave, unidad: p.deportes[x.deporte].unidad, codigos: [id] };
}
const estCompeticionesDe = x => x.codigos.map(id => estCita('c:' + id));
// Con más citas por venir, antes; las acabadas quedan al final.
const estPorVenir = lista => lista.sort((a, b) => b.por_venir - a.por_venir);
const estDeportes = () => estPorVenir(Object.keys(estCitasDatos()?.deportes || {}).map(id => estCita('d:' + id)));
// Con el detalle al lado, sin elegir nada se enseña el primer deporte.
const estCitaAbierta = () => estCita(ESTADISTICAS.cita) || (estMovil() ? null : estDeportes()[0]) || null;

// ── Lectura de una semana ──────────────────────────────────────────────────
// `null` es «no se sabe», no un cero. Una cifra puede ser de unos pocos días:
// los conocidos se cuentan y se dice.
const estDiasSabidos = (x, i) => (x.dias[i] || []).filter(n => n != null).length;
const estParcial = (x, i) => x.semanas[i] != null && estDiasSabidos(x, i) < 7;
function estTextoCita(x, i){
  const n = x.semanas[i];
  return `${estLapso(estSemanas()[i])}: ${n == null ? t('estSinFechas') : `${estNumero(n)} ${estUnidad(x.unidad, n)}`}${estParcial(x, i) ? ` · ${t('estDiasConFechas', { n: estDiasSabidos(x, i) })}` : ''}`;
}
// Pasadas las semanas de la pantalla, una fecha sin año se confunde con la de este.
function estHasta(x){
  const lejos = x.hasta > estMasDias(estSemanas().at(-1), 6);
  return !x.hasta ? '' : lejos ? estFormato(Intl.DateTimeFormat, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(x.hasta)) : estFecha(x.hasta);
}

// ── Lista ──────────────────────────────────────────────────────────────────
// En móvil caben 12 semanas: desde la anterior a la de hoy o, si se mira otra, las que la incluyen.
function estVentanaSemanas(){
  const lunes = estSemanas(), n = lunes.length, i = lunes.indexOf(estLunes());
  if (!estMovil() || n <= EST_CITAS_MOVIL) return lunes.map((_, j) => j);
  const base = Math.min(Math.max(0, lunes.indexOf(estSemanaActual()) - 1), n - EST_CITAS_MOVIL);
  const desde = i < base ? i : Math.max(base, i - EST_CITAS_MOVIL + 1);
  return lunes.map((_, j) => j).slice(desde, desde + EST_CITAS_MOVIL);
}
// El color va de cero al máximo de la fila; el cero lleva su 0 y sin fechas es un hueco con puntos.
function estCasilla(n, max, clase = '', datos = ''){
  return `<i class="est-c${n == null ? ' hueco' : ''}${clase}"${datos} style="--est-p:${n ? 20 + n / max * 80 : 0}%">${n === 0 ? '0' : ''}</i>`;
}
function estFilaCita(x, abierta){
  const lunes = estSemanas(), i = lunes.indexOf(estLunes()), n = x.semanas[i], max = Math.max(1, ...x.semanas), deporte = abierta != null;
  const nota = deporte ? estUnidad(x.unidad) : x.hasta ? t('estHastaDia', { fecha: estHasta(x) }) : '';
  return `<button type="button" class="est-fila ${deporte ? 'est-g' : 'est-h'}" data-est="cita" data-valor="${escapeHtml(x.clave)}"${deporte ? ` aria-expanded="${abierta}"` : ''}${estCitaAbierta()?.clave === x.clave ? ' aria-current="true"' : ''}>
    <span class="est-n">${escapeHtml(x.nombre)} <small>${escapeHtml(nota)}</small></span>
    <span class="est-tira" aria-hidden="true">${estVentanaSemanas().map(j => estCasilla(x.semanas[j], max, j === i ? ' est-hoy' : '', ` data-est="semana" data-valor="${escapeHtml(lunes[j])}"`)).join('')}</span>
    <span class="est-v"><span class="sr-only">${escapeHtml(estTextoCita(x, i))}</span><span aria-hidden="true">${estNumero(n)}${estParcial(x, i) ? '<sup>*</sup>' : ''}</span></span>
    <span class="est-p"><span class="sr-only">${escapeHtml(estTextoPorVenir())}: </span>${estNumero(x.por_venir)}</span></button>`;
}
// Atajo de ratón, como en «Medios»: al tacto se cambia con ‹ ›, y con teclado también en las barras.
function estEjeSemanas(){
  const lunes = estSemanas();
  return `<div class="est-fila est-cab" aria-hidden="true"><span class="est-n"></span><span class="est-ejes">${estVentanaSemanas().map(j => {
    const estrena = Number(lunes[j].slice(8)) < 8;
    return `<span data-est="semana" data-valor="${escapeHtml(lunes[j])}">${estrena ? escapeHtml(estFormato(Intl.DateTimeFormat, { month: 'short', timeZone: 'UTC' }).format(new Date(lunes[j]))) : ''}</span>`;
  }).join('')}</span><span class="est-v">${escapeHtml(t('estColSemana'))}</span><span class="est-p">${escapeHtml(t('estPorVenir'))}${estDesde() ? ` <small>${escapeHtml(estDesde())}</small>` : ''}</span></div>`;
}
function estCitas(){
  const titulo = `<h2 id="est-vista-titulo" tabindex="-1">${escapeHtml(t('estCitasSemana'))}</h2>`, p = estCitasDatos(), lunes = estSemanas();
  if (EST_FICHEROS.get(EST_CITAS)?.error) return titulo + estReintentar(EST_CITAS, 'estErrorCitas');
  if (!lunes.length) return `${titulo}<p class="est-nota">${escapeHtml(t(p === undefined ? 'estCargando' : 'estSinCitas'))}</p>`;
  const periodo = estFormato(Intl.DateTimeFormat, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).formatRange(new Date(lunes[0]), new Date(estMasDias(lunes.at(-1), 6)));
  const filas = estDeportes().map(x => {
    const abierta = ESTADISTICAS.abiertos.has(x.clave);
    return estFilaCita(x, abierta) + (abierta ? estPorVenir(estCompeticionesDe(x)).map(c => estFilaCita(c)).join('') : '');
  }).join('');
  return `${titulo}<p class="est-nota est-orden">${escapeHtml([t('estCitasAmbito'), periodo].join(' · '))}</p>
    <div class="est-citas" style="--est-dias:${estVentanaSemanas().length}">${estEjeSemanas()}${filas}</div>
    <ul class="est-ley est-citas"><li><span class="est-muestra" aria-hidden="true">${[0, 25, 65, 100].map(n => estCasilla(n, 100)).join('')}</span>${escapeHtml(t('estDeCeroAMaximo'))}</li>
    <li>${estCasilla(null)}${escapeHtml(t('estSinFechas'))}</li><li>* ${escapeHtml(t('estSoloDiasConFechas'))}</li></ul>`;
}

// ── Detalle ────────────────────────────────────────────────────────────────
// Un solo alto en el tabulador; dentro se va con las flechas (14-estadisticas.js). Sin
// ninguna semana con fechas no hay máximo.
function estBarrasSemanas(x, i){
  const lunes = estSemanas(), sabidas = x.semanas.filter(n => n != null), mayor = Math.max(0, ...sabidas), periodo = `${estFecha(lunes[0])} – ${estFecha(estMasDias(lunes.at(-1), 6))}`;
  return `${estTitulo('estPorSemana', periodo, sabidas.length ? estNumero(mayor) : '')}<div class="est-barras est-serie" role="group" aria-label="${escapeHtml(`${t('estPorSemana')}, ${periodo}`)}">${lunes.map((l, j) => {
    const texto = escapeHtml(estTextoCita(x, j));
    return `<button type="button" data-est="semana" data-valor="${escapeHtml(l)}" data-zona="barras"${x.semanas[j] == null ? ' class="est-vacia"' : ''} tabindex="${j === i ? 0 : -1}"${j === i ? ' aria-current="date"' : ''} aria-label="${texto}" title="${texto}" style="--est-valor:${estAlto(x.semanas[j], Math.max(1, mayor))}"><i></i></button>`;
  }).join('')}</div>`;
}
function estDiasCita(x, i){
  const lunes = estSemanas()[i], dias = x.dias[i];
  if (!dias || x.semanas[i] == null) return '';
  const max = Math.max(1, ...dias), dia = j => estMasDias(lunes, j);
  const textos = dias.map((n, j) => `${estFecha(dia(j), true)}: ${n == null ? t('estSinFechas') : `${estNumero(n)} ${estUnidad(x.unidad, n)}`}`);
  return `${estTitulo('estPorDiaSemana', estLapso(lunes))}<div class="est-diasem" role="img" aria-label="${escapeHtml(textos.join('; '))}">${dias.map((n, j) =>
    `<span${n == null ? ' class="est-vacia"' : ''} style="--est-valor:${estAlto(n, max)}" title="${escapeHtml(textos[j])}"><b>${n == null ? '' : estNumero(n)}</b><i></i><small>${escapeHtml(estFormato(Intl.DateTimeFormat, { weekday: 'narrow', timeZone: 'UTC' }).format(new Date(dia(j))))}</small></span>`).join('')}</div>
    ${dias.reduce((a, b) => a + b, 0) > x.semanas[i] ? `<p class="est-nota">${escapeHtml(t('estCitasVariosDias'))}</p>` : ''}`;
}
function estTablaCompeticiones(x, i){
  const todas = estCompeticionesDe(x).sort((a, b) => (b.semanas[i] ?? -1) - (a.semanas[i] ?? -1)), max = Math.max(1, ...todas.map(c => c.semanas[i]));
  const larga = todas.length > 10, filas = larga && !ESTADISTICAS.abiertos.has('competiciones') ? todas.slice(0, 8) : todas;
  const repetidas = todas.reduce((n, c) => n + c.semanas[i], 0) > x.semanas[i];
  // El total de una semana por venir es de lo publicado: se dice a cuáles les falta calendario.
  const { hoy } = estCitasDatos(), domingo = estMasDias(estSemanas()[i], 6);
  const faltan = todas.filter(c => domingo >= hoy && c.hasta >= hoy && c.hasta < domingo).map(c => c.nombre);
  return `${estTitulo('estPorCompeticion', estLapso(estSemanas()[i]))}<table class="est-tabla est-propias"><thead><tr><th scope="col"><span class="sr-only">${escapeHtml(t('estPorCompeticion'))}</span></th><td></td><th scope="col">${escapeHtml(estMayuscula(estUnidad(x.unidad)))}</th><th scope="col">${escapeHtml(t('estCalendarioHasta'))}</th></tr></thead><tbody>
    ${filas.map(c => `<tr><th scope="row">${escapeHtml(c.nombre)}</th><td aria-hidden="true">${c.semanas[i] ? `<i style="width:${c.semanas[i] / max * 100}%"></i>` : ''}</td><td>${c.semanas[i] == null ? `<span class="sr-only">${escapeHtml(t('estSinFechas'))}</span><span aria-hidden="true">—</span>` : estNumero(c.semanas[i]) + (estParcial(c, i) ? '<sup>*</sup>' : '')}</td><td>${escapeHtml(estHasta(c))}</td></tr>`).join('')}</tbody></table>
    ${larga ? estVerTodos('competiciones', todas.length) : ''}${repetidas ? `<p class="est-nota">${escapeHtml(t('estCitasRepetidas'))}</p>` : ''}${faltan.length ? `<p class="est-nota">${escapeHtml(t('estSinCalendario', { x: faltan.join(', ') }))}</p>` : ''}`;
}
// Lo que entró después de empezar la historia puede explicar un salto: se da la fecha, sin más.
function estFuentesNuevas(x){
  const { historia_desde: desde } = estCitasDatos(), porFecha = new Map(), deporte = x.clave.startsWith('d:');
  for (const c of estCompeticionesDe(x)) for (const f of new Set([c.alta, ...Object.values(c.fuentes)]))
    if (f > desde) porFecha.set(f, [...porFecha.get(f) || [], c.nombre]);
  return [...porFecha].sort(([a], [b]) => a.localeCompare(b)).map(([f, nombres]) => `<p class="est-nota">${escapeHtml(`${t('estFuenteNueva', { fecha: estFecha(f) })}${deporte ? `: ${nombres.join(', ')}` : ''}`)}</p>`).join('');
}
// La cifra de un deporte es de las competiciones con fechas esa semana. Va junto a
// ella y no en la tabla, que se recorta y las deja al final.
function estCompeticionesSinFechas(x, i){
  const todas = estCompeticionesDe(x), n = todas.filter(c => c.semanas[i] == null).length;
  return n && x.semanas[i] != null ? `<p class="est-nota">${escapeHtml(t('estCompeticionesSinFechas', { n: estNumero(n), total: estNumero(todas.length) }))}</p>` : '';
}
function estDetalleCita(hoja = false){
  const x = estCitaAbierta();
  if (!x) return '';
  const i = estSemanas().indexOf(estLunes()), n = x.semanas[i], lapso = estLapso(estLunes()), deporte = x.clave.startsWith('d:');
  return `${hoja ? estPasos('est-hoja') : ''}<div class="est-det-cab"><div><h2 id="${hoja ? 'est-hoja' : 'est-detalle'}-titulo" tabindex="-1">${escapeHtml(x.nombre)}</h2>
    ${deporte ? '' : `<p class="est-nota">${escapeHtml(estNombreDeporte(x.deporte))}</p>`}</div>
    ${hoja ? `<button type="button" class="est-ico" data-est="total" aria-label="${escapeHtml(t('estVolverTotal'))}" title="${escapeHtml(t('estVolverTotal'))}">${ico('x')}</button>` : ''}</div>
    ${estCifras([[`${estMayuscula(estUnidad(x.unidad, n))}, ${lapso}`, n ?? '—'], [estMayuscula(estDesde()) || t('estDeHoyEnAdelante'), x.por_venir]])}
    ${n == null ? `<p class="est-nota">${escapeHtml(`${lapso}: ${t('estSinFechas')}`)}</p>` : estParcial(x, i) ? `<p class="est-nota">${escapeHtml(t('estDiasConFechas', { n: estDiasSabidos(x, i) }))}</p>` : ''}
    ${deporte ? estCompeticionesSinFechas(x, i) : ''}${estBarrasSemanas(x, i)}${estDiasCita(x, i)}
    ${deporte ? estTablaCompeticiones(x, i) : estLista([[t('estCalendarioPublicado'), estHasta(x)]])}${estFuentesNuevas(x)}
    ${estCodigosAgenda(x).length ? `<button type="button" class="est-ver" data-est="ver-agenda">${escapeHtml(t('estVerAgenda'))}</button>` : ''}`;
}
// En móvil, el detalle va en la hoja (`ficha`).
function estPantallaAgenda(){
  const s = ESTADISTICAS, hoja = estMovil();
  // La que ya no está en el fichero no queda elegida.
  if (estCitasDatos() && !estCita(s.cita)) s.cita = '';
  return { lista: estCitas(), detalle: hoja ? '' : estDetalleCita(), ficha: hoja ? estDetalleCita(true) : '' };
}
// Un deporte se despliega y se enseña a la vez; ya desplegado, el segundo toque
// lo pliega. Al lado del detalle, pulsar uno que no era el suyo solo lo enseña.
function estElegirCita(clave){
  const s = ESTADISTICAS, abierto = s.abiertos.has(clave), era = estCitaAbierta()?.clave === clave;
  if (clave.startsWith('d:') && (estMovil() || !abierto || era)){
    abierto ? s.abiertos.delete(clave) : s.abiertos.add(clave);
    if (abierto && estMovil()) return pintarEstadisticas();
  }
  s.cita = clave; estRenovar(); pintarEstadisticas();
  if (!era) estDetalleArriba();
}
// Una casilla de la parrilla lleva también su fila (`cita`), que ni se pliega ni se despliega.
function estElegirSemana(lunes, cita = ESTADISTICAS.cita){
  const s = ESTADISTICAS, cambia = cita && cita !== estCitaAbierta()?.clave;
  s.semana = lunes; s.cita = cita; estRenovar(); pintarEstadisticas();
  if (cambia) estDetalleArriba();
}
// La Agenda se abre con su orden de la barra y el día pedido, como desde la
// cabecera de una competición. Lo que hubiera escrito se quita (vuelve con atrás):
// un `desde:` o una palabra darían otra semana u otras citas.
const estCodigosAgenda = x => x.codigos.filter(c => Object.hasOwn(COMPETICIONES, c));
function estVerEnAgenda(){
  const orden = 'calendario:' + estCodigosAgenda(estCitaAbierta()).join(',');
  CALENDARIO.diaPedido = estLunes();
  cerrarEstadisticas(false);
  conPaso(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    // Vaciarla antes: la misma orden, ya escrita, no vuelve a abrir la Agenda.
    escribirBusqueda(''); escribirBusqueda(orden);
  });
  CALENDARIO.diaPedido = '';
  requestAnimationFrame(() => document.getElementById('cal-titulo')?.focus({ preventScroll: true }));
}
