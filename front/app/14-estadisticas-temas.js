/* Pantalla «Temas» de Estadísticas: de qué hablan los titulares de un día y todas
   sus noticias. El estado, la carga y la barra están en 14-estadisticas.js; la
   lista de noticias, en 14-estadisticas-noticias.js. El formato de los ficheros,
   en cosecha/README.md («Contrato de los palabras*.json»). */
const EST_TEMAS_TRAMO = 8;
const estFicheroTemas = () => `palabras-temas-${ESTADISTICAS.fecha}.json`;
const estFicheroTitulares = () => `palabras-temas-titulares-${ESTADISTICAS.fecha}.json`;
const estTemasDia = () => EST_FICHEROS.get(estFicheroTemas())?.datos;
const estNombreTema = x => x.nombre.join(' · ');
// Con el detalle al lado, sin elegir ninguno se enseña el primero.
function estTemaAbierto(){
  const temas = estTemasDia()?.temas || [];
  return temas.find(x => x.id === ESTADISTICAS.tema) || (estMovil() ? null : temas[0]) || null;
}
// Las series acaban en el día del tema. `null` es un día sin leer.
const estSerieTema = (x, dias) => dias.map((fecha, i) => {
  const medios = x.serie.medios[i], titulares = x.serie.titulares[i];
  return { fecha, medios, texto: `${estFecha(fecha, true)}: ${medios == null ? t('estSinLeer').toLowerCase()
    : [t('estNMedios', { n: estNumero(medios) }), t('estNTitulares', { n: estNumero(titulares) })].join(' · ')}` };
});
function estBarrasTema(serie, max){
  return serie.map(({ medios, texto }, i) => `<span class="${medios == null ? 'sin-leer' : i === serie.length - 1 ? 'est-hoy' : ''}" style="--est-valor:${estAlto(medios, max)}" title="${escapeHtml(texto)}"><i></i></span>`).join('');
}
const estReintentar = (ficheros, clave) => `<p class="est-aviso">${escapeHtml(t(clave))} ${estBoton('reintentar-fichero', t('estReintentar'), ficheros)}</p>`;

function estFilaTema(x, abierto, mayor, dias){
  const serie = estSerieTema(x, dias), max = Math.max(1, ...serie.map(y => y.medios || 0));
  return `<button type="button" class="est-tema" data-est="tema" data-valor="${escapeHtml(x.id)}"${abierto ? ' aria-current="true"' : ''}>
    <b>${escapeHtml(estNombreTema(x))}</b>
    <span class="est-tema-m"><i style="width:${x.medios / mayor * 100}%" aria-hidden="true"></i></span><span class="est-tema-v">${escapeHtml(t('estNMedios', { n: estNumero(x.medios) }))}</span>
    <small>${escapeHtml(x.ejemplos[0]?.t || '')}</small>
    <span class="est-barras est-mini" aria-hidden="true">${estBarrasTema(serie, max)}</span><span class="est-tema-v">${escapeHtml(t('estNTitulares', { n: estNumero(x.titulares) }))}</span></button>`;
}
function estTemas(){
  const titulo = `<h2 id="est-vista-titulo" tabindex="-1">${escapeHtml(`${t('estTemasDia')} · ${estDiaCorto()}`)}</h2>`, p = estTemasDia();
  if (EST_FICHEROS.get(estFicheroTemas())?.error) return titulo + estReintentar(`${estFicheroTemas()} ${estFicheroTitulares()}`, 'estErrorTemas');
  if (!p?.temas.length) return `${titulo}<p class="est-nota">${escapeHtml(t(p ? 'estNingunTema' : p === null ? 'estSinTemas' : 'estCargando'))}</p>`;
  const abierto = estTemaAbierto(), mayor = Math.max(...p.temas.map(x => x.medios));
  const todos = ESTADISTICAS.abiertos.has('temas'), larga = p.temas.length > EST_TEMAS_TRAMO + 2;
  return `${titulo}<p class="est-nota est-orden">${escapeHtml([t('estTitularesDe', { n: estNumero(p.titulares), m: estNumero(p.medios) }), t('estTemasAmbito'), t('estTemasOrden')].join(' · '))}</p>
    ${(todos || !larga ? p.temas : p.temas.slice(0, EST_TEMAS_TRAMO)).map(x => estFilaTema(x, x === abierto, mayor, p.dias)).join('')}
    ${larga ? estVerTodos('temas', p.temas.length) : ''}`;
}

function estPantallaTemas(){
  // Al cambiar de día, un tema que ese día no está no queda elegido.
  if (estTemasDia()?.temas.every(x => x.id !== ESTADISTICAS.tema)) ESTADISTICAS.tema = '';
  return { lista: estTemas(), detalle: estDetalleTema() };
}

// ── Detalle ────────────────────────────────────────────────────────────────
// `undefined` mientras no han llegado. Los dos ficheros pueden ser de noches
// distintas por la caché: si no cuadran, no se enseñan mezclados.
const estTitularesTema = x => EST_FICHEROS.get(estFicheroTitulares())?.datos?.temas[x.id];
function estGruposTema(x, titulares){
  const abierto = titulares && ESTADISTICAS.abiertos.has('medios-tema');
  let grupos = Object.entries(x.grupos).map(([g, [n, medios]]) => [g || t('estSinSeguimiento'), n, medios, []]);
  if (abierto){
    const porMedio = new Map(), porGrupo = new Map();
    for (const { d } of titulares) porMedio.set(d, (porMedio.get(d) || 0) + 1);
    for (const [d, n] of porMedio){
      const g = estGrupoDe(d), y = porGrupo.get(g) || [g, 0, 0, []];
      porGrupo.set(g, y); y[1] += n; y[2]++; y[3].push([estNombre(d), n]);
    }
    grupos = [...porGrupo.values()].sort((a, b) => b[1] - a[1]);
  }
  const fila = (nombre, medios, n, clase = '') => `<tr${clase}><th scope="row">${escapeHtml(nombre)}</th><td>${medios}</td><td>${estNumero(n)}</td></tr>`;
  return `<table class="est-tabla"><thead><tr><th scope="col">${escapeHtml(t('estPorGrupo'))}</th><th scope="col">${escapeHtml(t('estMedios'))}</th><th scope="col">${escapeHtml(t('estTitulares'))}</th></tr></thead><tbody>
    ${(abierto ? grupos : grupos.slice(0, 3)).map(([g, n, medios, suyos]) => fila(g, estNumero(medios), n, abierto ? ' class="est-tg"' : '')
      + suyos.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([nombre, m]) => fila(nombre, '', m)).join('')).join('')}</tbody></table>
    ${titulares ? estVerTodos('medios-tema', x.medios, 'estVerMedios') : ''}`;
}
function estDetalleTema(){
  const x = estTemaAbierto(), p = estTemasDia();
  if (!x) return '';
  const serie = estSerieTema(x, p.dias), max = Math.max(1, ...serie.map(y => y.medios || 0)), titulares = estTitularesTema(x);
  const f = EST_FICHEROS.get(estFicheroTitulares()), llegado = f && !f.controller, 
    cuadran = p.generado && f?.datos?.generado === p.generado && titulares?.length === x.titulares && titulares.every(y => y?.d);
  return `<div class="est-det-cab"><h2 id="est-detalle-titulo" tabindex="-1">${escapeHtml(estNombreTema(x))}</h2>
    ${estMovil() ? `<button type="button" class="est-ico" data-est="cerrar-tema" aria-label="${escapeHtml(t('estVolverTotal'))}" title="${escapeHtml(t('estVolverTotal'))}">${ico('x')}</button>` : ''}</div>
    ${estCifras([[t('estMedios'), x.medios], [t('estTitulares'), x.titulares], [t('estTemaHabitual'), x.habitual]])}
    ${estTitulo('estMediosPorDia', `${estFecha(p.dias[0])} – ${estFecha(p.dias.at(-1))}`, estNumero(max))}
    <div class="est-barras est-serie" role="img" aria-label="${escapeHtml(`${t('estMediosPorDia')}. ${serie.map(y => y.texto).join('; ')}`)}">${estBarrasTema(serie, max)}</div>
    ${estGruposTema(x, cuadran ? titulares : null)}
    ${estTitulo('estTitulares', estDiaCorto())}
    ${cuadran ? '<div data-noticias></div>' : llegado ? estReintentar(`${estFicheroTemas()} ${estFicheroTitulares()}`, 'estErrorTitulares') : `<p class="est-nota">${escapeHtml(t('estCargando'))}</p>`}`;
}
function estPonerNoticias(el){
  const hueco = el.querySelector('[data-noticias]');
  if (!hueco) return;
  if (ESTADISTICAS.vista === 'temas') return estMontarNoticias(hueco, estTitularesTema(estTemaAbierto()));
  const { clave } = estSaber(estElegidas()[0].k);
  estMontarNoticias(hueco, estTitularesPalabra(clave, EST_FICHEROS.get(estTrozoTitulares(clave)).datos));
}
// En el móvil el detalle ocupa el sitio de la lista, en la misma página: no hay
// un desplazamiento dentro de otro. Al cerrarlo se vuelve a la fila. Vale para
// «Temas» y «Palabras».
function estAbrirDetalle(elegir){
  const s = ESTADISTICAS, movil = estMovil();
  if (movil && !document.querySelector('.est-tema-abierto')) s.scrollLista = window.scrollY;
  elegir(); estRenovar(); pintarEstadisticas(); estDetalleArriba();
  if (!movil) return;
  estEncajar();
  document.getElementById('est-detalle-titulo')?.focus({ preventScroll: true });
}
const estAbrirTema = id => estAbrirDetalle(() => { ESTADISTICAS.tema = id; ESTADISTICAS.abiertos.delete('medios-tema'); });
function estCerrarDetalle(){
  const s = ESTADISTICAS, id = s.vista === 'temas' ? s.tema : s.palabras.at(-1)?.k;
  if (s.vista !== 'temas'){ s.madre = estPalabraMadre(); s.palabras = []; }
  else {
    s.tema = '';
    if (estTemasDia()?.temas.findIndex(x => x.id === id) >= EST_TEMAS_TRAMO) s.abiertos.add('temas');
  }
  pintarEstadisticas();
  const fila = [...document.querySelectorAll('.est-lista :is([data-est="tema"],[data-est="palabra"])')].find(b => b.dataset.valor === id);
  // Si entretanto se ha cambiado de día, la fila puede estar en otro sitio.
  if (fila){ window.scrollTo({ top: s.scrollLista, behavior: 'auto' }); fila.scrollIntoView({ block: 'nearest' }); } else estEncajar();
  (fila || document.getElementById('est-vista-titulo'))?.focus({ preventScroll: true });
}
// El gesto de atrás de Android cierra el detalle, como cierra la hoja de «Medios».
function estVigilarAtras(abierto){
  const s = ESTADISTICAS;
  if (!abierto){ s.atras?.destroy(); s.atras = null; }
  else if (!s.atras && globalThis.CloseWatcher){
    s.atras = new CloseWatcher();
    s.atras.onclose = () => { s.atras = null; estCerrarDetalle(); };
  }
}
