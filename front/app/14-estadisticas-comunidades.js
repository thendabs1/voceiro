/* Pantalla «Por comunidad» de Estadísticas: dónde sale más una palabra y, en el
   detalle, de qué se habla en cada comunidad. Se abre desde la ficha de una
   palabra o desde un grupo regional de «Medios». Las cuentas están en shared/estadisticas/comunidades.js; qué comunidad
   da para una cifra y sus palabras, en `palabras-comunidades.json`. */
const EST_COMUNIDADES = 'palabras-comunidades.json', EST_PROPIAS_TRAMO = 8;
const EST_ESTADO_CORTO = { idioma: 'estOtroIdioma', sin_datos: 'estSinDatos' };
const estIdiomas = ls => estFormato(Intl.ListFormat, { type: 'conjunction' }).format(ls.map(l => estFormato(Intl.DisplayNames, { type: 'language' }).of(l)));

// Las formas que se suman con la palabra elegida: ella y, si está en la tabla,
// sus traducciones, cada una en su trozo del índice. Una que no sale en tres
// titulares no tiene ficha y no se cuenta.
function estFormasDe(k){
  const x = estSaber(k), fila = x.ficha && variantesDe(x.clave);
  return { ...x, fila, formas: fila ? [...new Set(Object.values(fila).flat())].map(estSaber) : [x] };
}
// Desde «Medios» puede no haberse visto ninguna: la primera sugerencia, también en móvil.
function estPalabraComunidades(){
  const [k, texto] = estPalabras()?.sugerencias?.[0] || [];
  return !estPalabras() ? null : ESTADISTICAS.palabras.at(-1) || (k ? { k, t: texto } : null);
}
function estFicherosComunidades(){
  const s = ESTADISTICAS, ficheros = ['palabras.json', EST_COMUNIDADES], elegida = estPalabraComunidades();
  if (s.escribe) ficheros.push('palabras-lista.json', estFicheroTemas());
  if (elegida) ficheros.push(...estFormasDe(elegida.k).formas.flatMap(x => x.trozos.map(estTrozoIndice)));
  return [...new Set(ficheros)];
}
// Lo que se enseña, o `{ falta }`: 'cargando', 'error' con sus ficheros, o la
// respuesta de una palabra sin ficha.
function estPorComunidad(k){
  const comunidades = EST_FICHEROS.get(EST_COMUNIDADES), x = estFormasDe(k), trozos = [...new Set(x.formas.flatMap(f => f.trozos))].map(estTrozoIndice);
  const error = [...(comunidades?.error || comunidades?.datos === null ? [EST_COMUNIDADES] : []), ...(x.formas.some(f => f.estado === 'error') ? trozos : [])];
  if (error.length) return { falta: 'error', ficheros: error };
  if (!comunidades?.datos || x.formas.some(f => f.estado === 'cargando')) return { falta: 'cargando' };
  if (!x.ficha) return { falta: 'ficha', x };
  const con = [...new Map(x.formas.filter(f => f.ficha).map(f => [f.clave, f])).values()], recuentos = recuentosDe(con);
  // De noches distintas no se mezclan: ni la palabra de una entre los titulares de
  // otra, ni la cifra de hoy con lo que ayer daba para darla.
  // Vale también para el trozo que no trae una forma: ayer podía no salir y hoy sí.
  const noches = new Set([comunidades, ...trozos.map(n => EST_FICHEROS.get(n))].map(f => f.datos.generado));
  if (!recuentos || noches.size > 1) return { falta: 'error', ficheros: [...trozos, EST_COMUNIDADES] };
  const medios = { ...ESTADISTICAS.indice.medios, ...estPalabras().medios };
  let claves = [x.clave];
  // La forma pedida puede llevar a otra clave.
  if (x.fila) claves = Object.fromEntries(Object.entries(x.fila).map(([l, ks]) => [l, [...new Set(ks.map(f => estSaber(f).clave).filter(Boolean))]]));
  else if (!x.ficha.np){
    const sin = idiomasSinPalabra(recuentos, estPalabras().medios, claves);
    claves = Object.fromEntries([...new Set(Object.values(estPalabras().medios).map(m => m.l))].filter(l => !sin.includes(l)).map(l => [l, claves]));
  }
  const r = palabraPorComunidad(recuentos, medios, comunidades.datos.comunidades, claves);
  return { ...r, texto: x.ficha.t, periodo: x.trozo.periodo, formas: con.map(f => f.ficha.t), sinIdioma: [...new Set(r.filas.flatMap(f => f.sinIdioma))], de: comunidades.datos };
}

// ── Lista ──────────────────────────────────────────────────────────────────
function estFilaComunidad(f, elegida, max, media){
  const motivo = EST_ESTADO_CORTO[f.estado];
  return `<button type="button" class="est-com" data-est="sel" data-valor="c:${escapeHtml(f.comunidad)}"${elegida === f ? ' aria-current="true"' : ''}><span>${escapeHtml(f.comunidad)}</span>
    ${f.porMil == null ? (motivo ? `<small>${escapeHtml(t(motivo).toLowerCase())}</small>` : '')
      : `<span class="est-com-b" aria-hidden="true">${estTrazo(f.porMil / max)}<u style="left:${media / max * 100}%"></u></span><span class="est-v">${estPorMil(f.porMil)}</span>`}</button>`;
}
function estListaComunidades(r, elegida){
  const max = Math.max(r.media, ...r.filas.map(f => f.porMil || 0)) || 1;
  const filas = [], pocas = [];
  for (const f of r.filas){
    if (f.porMil == null && ['pocos', 'pocos_casos', 'un_medio'].includes(f.estado)) pocas.push(f);
    else filas.push(estFilaComunidad(f, elegida, max, r.media));
  }
  // Desplegado sigue así al repintar: al cerrar el detalle en móvil, el foco vuelve a su fila.
  const abierta = document.querySelector('#estadisticas-panel .est-com-pocas')?.open || pocas.some(f => 'c:' + f.comunidad === ESTADISTICAS.sel);
  const resumen = pocas.length ? `<details class="est-com-pocas"${abierta ? ' open' : ''}>
    <summary id="est-com-pocas" class="est-nota">${escapeHtml(estCuenta(pocas.length, 'estUnaComunidad', 'estNComunidades'))} · ${escapeHtml(t('estPocosDatos'))}</summary>
    ${pocas.map(f => estFilaComunidad(f, elegida, max, r.media)).join('')}</details>` : '';
  const notas = [r.formas.length > 1 ? `${t('estFormas')}: ${r.formas.join(', ')}` : '', r.sinIdioma.length ? t('estSinPrensaEn', { idioma: estIdiomas(r.sinIdioma) }) : ''].filter(Boolean);
  return `<p class="est-nota est-orden">${escapeHtml([t('estPorMilRegional'), estEntre(r.periodo)].join(' · '))} · <span class="est-com-media">${escapeHtml(`${t('estConjunto')}: ${estPorMil(r.media)}`)}</span></p>
    ${filas.join('')}${resumen}
    ${notas.map(n => `<p class="est-nota est-com-nota">${escapeHtml(n)}</p>`).join('')}`;
}

// ── Detalle ────────────────────────────────────────────────────────────────
function estMotivo(f, x){
  if (f.estado === 'un_medio') return `${t('estPocosDatos')}: ${t('estUnSoloMedio', { n: estParte(x.mayor[1] / x.titulares), medio: estNombre(x.mayor[0]) })}`;
  if (f.estado === 'pocos') return `${t('estPocosDatos')}: ${estCuentaTitulares(x.titulares)}`;
  if (f.estado === 'pocos_casos') return `${t('estPocosDatos')}: ${t('estPocosCasos')}`;
  return f.estado === 'idioma' ? t('estSinPrensaEn', { idioma: estIdiomas(f.sinIdioma) }) : t('estSinDatos');
}
function estDetalleComunidad(r, f, hoja){
  const x = r.de.comunidades[f.comunidad], ok = f.porMil != null, propias = x?.propias || [];
  const todas = ESTADISTICAS.abiertos.has('propias-comunidad'), larga = propias.length > EST_PROPIAS_TRAMO + 2;
  // Salen de los medios en el idioma en que más se publica allí: si los hay en otro, se dice.
  const varios = propias.length > 0 && Object.values(estPalabras().medios).some(m => comunidadDe(m) === f.comunidad && m.l !== x?.l);
  const titulo = estTitulo('estPropias', [varios || x?.solo_nombres ? t('estPrensaEn', { idioma: estIdiomas([x.l]) }) : '', x?.solo_nombres ? t('estSoloNombres') : ''].filter(Boolean).join(', '));
  return `<div class="est-det-cab"><h2 id="${hoja ? 'est-hoja' : 'est-detalle'}-titulo" tabindex="-1">${escapeHtml(f.comunidad)}</h2>
    ${hoja ? `<button type="button" class="est-ico" data-est="total" aria-label="${escapeHtml(t('estVolverTotal'))}" title="${escapeHtml(t('estVolverTotal'))}">${ico('x')}</button>` : ''}</div>
    <h3>«${escapeHtml(r.texto)}»</h3>
    ${ok ? '' : `<p class="est-aviso">${escapeHtml(estMotivo(f, x))}</p>`}
    ${f.estado === 'sin_datos' || f.estado === 'idioma' ? '' : estLista([
      [t('estPorMil'), ok ? estPorMil(f.porMil) : null],
      [t('estMargen'), ok ? f.margen.map(estPorMil).join(' – ') : null],
      [t('estSinEl', { medio: f.decide && estNombre(f.decide.dominio) }), f.decide ? estPorMil(f.decide.sinEl) : null],
      [t('estTitulares'), t('estNDe', { n: estNumero(f.n), total: estNumero(f.titulares) })],
      [t('estMedios'), f.medios]])}
    ${propias.length ? titulo + estBarrasPalabras((todas || !larga ? [...propias] : propias.slice(0, EST_PROPIAS_TRAMO)).sort((a, b) => b.por_mil - a.por_mil).map(p => ({
      clave: p.k, texto: p.t, porMil: p.por_mil, otros: [estPorMil(p.demas)], casos: [estCuentaTitulares(p.n), estCuenta(p.medios, 'estUnMedio', 'estNMedios')].join(' · ') })),
    escapeHtml(t('estAqui')), [t('estLasDemas')], Math.max(...propias.map(p => p.por_mil))) + (larga ? estVerTodos('propias-comunidad', propias.length) : '') : ''}`;
}
function estPantallaComunidades(){
  const s = ESTADISTICAS, elegida = estPalabraComunidades();
  // Mientras se escribe, las sugerencias son las de «Palabras».
  if (!elegida || estClave(s.escrito)) return { lista: estListaPalabras(), detalle: '' };
  const r = estPorComunidad(elegida.k), titulo = `<h2 id="est-vista-titulo" tabindex="-1">${escapeHtml(t('estPalabraPorComunidad', { palabra: r.texto || elegida.t }))}</h2>`;
  if (r.falta === 'error') return { lista: titulo + estReintentar(r.ficheros.join(' '), 'estErrorPalabras'), detalle: '' };
  if (r.falta === 'cargando') return { lista: titulo + estNotaDe('estCargando'), detalle: '' };
  if (r.falta) return { lista: `${titulo}<p class="est-dice">${escapeHtml(estSinFicha(r.x)[0])}</p>`, detalle: '' };
  const suya = r.filas.find(f => 'c:' + f.comunidad === s.sel), movil = estMovil(), f = suya || (movil ? null : r.filas[0]);
  return { lista: titulo + estListaComunidades(r, f), detalle: f && !movil ? estDetalleComunidad(r, f) : '', ficha: f && movil ? estDetalleComunidad(r, f, true) : '' };
}

// ── Acciones ───────────────────────────────────────────────────────────────
const estEsRegional = clave => clave === 'f:Regional' || !!comunidadDe({ g: clave.slice(2) });
const estBotonComunidades = clave => estEsRegional(clave) ? estBoton('por-comunidad', t('estPorComunidad'), clave) : '';
// Sin `grupo`, desde la ficha de una palabra. Con él, su comunidad queda elegida.
function estVerPorComunidad(grupo){
  const s = ESTADISTICAS, suya = comunidadDe({ g: grupo.slice(2) });
  if (!grupo) s.palabras = estElegidas(); else s.scrollMedios = window.scrollY;
  s.deGrupo = grupo; s.vista = 'comunidades'; s.sel = suya ? 'c:' + suya : ''; s.sumar = false;
  estPorOtraPalabra();
}
// La comunidad elegida se queda al cambiar de palabra.
function estPorOtraPalabra(){
  ESTADISTICAS.escrito = ''; estRenovar(); pintarEstadisticas(); estDetalleArriba(); estEncajar();
  if (!document.querySelector('#estadisticas-panel .est-hoja[open]')) document.getElementById('est-vista-titulo')?.focus({ preventScroll: true });
}
// Al mismo sitio de la lista. En móvil un grupo no tiene detalle que volver a abrir.
function estSalirDeComunidades(){
  const s = ESTADISTICAS, clave = s.deGrupo;
  s.vista = 'medios'; s.sel = estMovil() ? '' : clave; s.escrito = '';
  void cargarEstadisticas(); estDetalleArriba();
  const boton = [...document.querySelectorAll('#estadisticas-panel [data-est="por-comunidad"]')].find(b => b.dataset.valor === clave);
  if (boton){ window.scrollTo({ top: s.scrollMedios, behavior: 'auto' }); boton.scrollIntoView({ block: 'nearest' }); } else estEncajar();
  (boton || document.getElementById('est-vista-titulo'))?.focus({ preventScroll: true });
}
// A la ficha de la palabra de la que se venía o, desde una lista de palabras, a la pulsada.
function estVerPalabra(k, texto){
  const s = ESTADISTICAS, vuelve = !k;
  Object.assign(s, { vista: 'palabras', sel: '', escrito: '', sumar: false });
  if (k) s.palabras = [{ k, t: texto }];
  estRenovar(); pintarEstadisticas(); estDetalleArriba(); estEncajar();
  (vuelve && document.querySelector('#estadisticas-panel .est-detalle [data-est="por-comunidad"]') || document.getElementById('est-detalle-titulo'))?.focus({ preventScroll: true });
}
