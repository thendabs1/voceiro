/* Pantalla «Comparar» de Estadísticas: dos o tres medios, una columna cada uno.
   Se abre desde «Medios» y vuelve a ella. Las cuentas están en
   shared/estadisticas/comparar.js; los datos son los `palabras-medio-*.json`
   (cosecha/README.md) y, para los titulares por día, el índice. */
const EST_COPIAS = 1 / 3;   // parte de los titulares de una palabra que lleva también otro medio, desde la que se marca con *

// Palabras con su barra y su cifra; detrás, en gris, las de los demás, cada una
// bajo su nombre (`propio` es HTML). `max` es común a las tablas que se comparan; `marca`, un *
// que explica quien la llama. Pulsar una palabra lleva a su ficha.
function estBarrasPalabras(filas, propio, otros, max){
  return `<table class="est-tabla est-propias est-frente"><thead><tr><th scope="col"><span class="sr-only">${escapeHtml(t('estPalabra'))}</span></th><td></td><th scope="col">${propio}</th>${otros.map(o => `<th scope="col">${escapeHtml(o)}</th>`).join('')}</tr></thead><tbody>
    ${filas.map(x => `<tr title="${escapeHtml(x.casos)}"><th scope="row"><button type="button" data-est="ver-palabra" data-valor="${escapeHtml(x.clave)}" data-texto="${escapeHtml(x.texto)}">${escapeHtml(x.texto)}${x.marca ? '<sup>*</sup>' : ''}</button></th><td aria-hidden="true">${estTrazo(x.porMil / max)}</td><td>${estPorMil(x.porMil)}</td>${x.otros.map(o => `<td>${escapeHtml(o)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

// Un cero no lleva barra: la más corta mide 2 px para que se vea.
const estTrazo = parte => parte > 0 ? `<i style="width:${parte * 100}%"></i>` : '';

const estFicheroDe = d => EST_FICHEROS.get(estFicheroMedio(d));
const estFicherosComparar = () => ['palabras.json', ...ESTADISTICAS.comparados.map(estFicheroMedio)];
// Buscar entre miles de palabras en cada repintado se nota: vale mientras los ficheros sean los mismos.
let EST_COMPARACION = { ficheros: [] };
function estPropiasDe(ficheros){
  if (ficheros.length !== EST_COMPARACION.ficheros.length || ficheros.some((f, i) => f !== EST_COMPARACION.ficheros[i]))
    EST_COMPARACION = { ficheros, r: palabrasPropias(ficheros) };
  return EST_COMPARACION.r;
}

// Un bloque: su título y, debajo, una columna por medio.
function estColumnas(titulo, ids, columna){
  return `${titulo}<div class="est-cols">${ids.map((d, i) => `<section aria-label="${escapeHtml(estNombre(d))}"><b class="est-col-n" aria-hidden="true">${escapeHtml(estNombre(d))}</b>${columna(d, i)}</section>`).join('')}</div>`;
}
const estNotaDe = clave => `<p class="est-nota">${escapeHtml(t(clave))}</p>`;

function estCompararPalabras(ids, r){
  const max = r ? Math.max(1, ...Object.values(r.medios).flat().map(x => x.porMil)) : 1;
  const casos = (d, n) => `${estNombre(d)}: ${t('estNDe', { n, total: estNumero(estFicheroDe(d).datos.titulares) })}`;
  const marca = x => x.compartida >= EST_COPIAS, hay = r && Object.values(r.medios).flat().some(marca);
  // Con uno sin fichero o con pocos titulares, las palabras se contrastan solo con los otros.
  const entran = r ? ids.filter(d => r.medios[d]) : [], faltan = entran.length > 0 && entran.length < ids.length;
  return estColumnas(estTitulo('estPropias', [faltan ? entran.map(estNombre).join(', ') : '', r?.soloNombres ? t('estSoloNombres') : ''].filter(Boolean).join(' · ')), ids, d => {
    const f = estFicheroDe(d), lista = r?.medios[d];
    if (f?.error) return estReintentar(estFicheroMedio(d), 'estErrorPalabras');
    if (!r) return estNotaDe('estCargando');
    if (!lista) return estNotaDe(!f?.datos || r.estados[d] === 'sin_datos' ? 'estSinDatos' : r.estados[d] === 'pocos' ? 'estPocosDatos' : 'estSinOtro');
    if (!lista.length) return estNotaDe('estSinPropias');
    return estBarrasPalabras([...lista].sort((a, b) => b.porMil - a.porMil).map(x => ({ ...x, marca: marca(x),
      casos: [casos(d, estNumero(x.n)), ...x.otros.map(o => casos(o.dominio, o.menosDe ? `< ${estNumero(estFicheroDe(o.dominio).datos.minimo)}` : estNumero(o.n))), marca(x) ? t('estCompartida', { n: estParte(x.compartida) }) : ''].filter(Boolean).join(' · '),
      otros: x.otros.map(o => o.menosDe ? `< ${estPorMil(o.menosDe)}` : estPorMil(o.porMil)) })),
    `<span class="sr-only">${escapeHtml(estNombre(d))}</span>`, lista[0].otros.map(o => estNombre(o.dominio)), max);
  }) + (hay ? `<p class="est-nota est-llamada">* ${escapeHtml(t('estCompartidas', { n: estParte(EST_COPIAS) }))}</p>` : '');
}
const estParte = x => estFormato(Intl.NumberFormat, { style: 'percent', maximumFractionDigits: 0 }).format(x);

// Cada día frente a la media del propio medio: así caben en la misma escala uno
// de 60 titulares y otro de 400.
function estCompararDias(ids){
  const { serie_dias: dias } = ESTADISTICAS.indice;
  // Un día sin leer puede traer titulares rescatados: se dicen, y no entran en la media.
  const leidos = ids.map(d => { const { valores, sinLeer } = estMedio(d); return valores.map((v, i) => sinLeer[i] ? null : v); });
  const r = titularesPorDia(leidos), max = Math.max(100, ...r.medios.flatMap(m => (m.ritmo || []).map(v => v || 0)));
  return estColumnas(estTitulo('estPorDiaMedia', estPeriodo([0, dias.length - 1]), estParte(max / 100)), ids, (d, k) => {
    const { ritmo, media } = r.medios[k], { valores, sinLeer } = estMedio(d), hueco = i => leidos[k][i] == null;
    if (valores.every(n => n == null)) return estNotaDe('estSinDatos');
    const textos = valores.map((n, i) => `${estFecha(dias[i], true)}: ${[n == null ? '' : estCuentaTitulares(n), sinLeer[i] ? t('estSinLeer').toLowerCase() : n == null ? t('estSinDatos').toLowerCase() : ritmo ? estParte(ritmo[i] / 100) : ''].filter(Boolean).join(' · ')}`);
    return `<div class="est-barras est-serie${media == null ? '' : ' est-media'}" style="--est-media:${100 / max * 100}%" role="img" aria-label="${escapeHtml(textos.join('; '))}">${valores.map((_, i) => `<span class="${hueco(i) ? 'sin-leer' : ''}" style="--est-valor:${estAlto(ritmo?.[i], max)}" title="${escapeHtml(textos[i])}"><i></i></span>`).join('')}</div>`;
  });
}
function estCompararHoras(ids){
  const repartos = ids.map(d => repartoHoras(estFicheroDe(d)?.datos?.horas));
  if (!repartos.some(x => x.horas)) return '';
  const max = Math.max(...repartos.flatMap(x => x.horas || []));
  return estColumnas(estTitulo('estPorHoraDeclarada', '', estParte(max / 100)), ids, (d, k) => {
    const { estado, horas } = repartos[k];
    if (!horas) return estNotaDe(!estFicheroDe(d)?.datos ? 'estSinDatos' : estado === 'pocos' ? 'estPocosDatos' : 'estSinHora');
    const textos = horas.map((v, h) => `${h} h: ${estParte(v / 100)}`);
    return `<div class="est-barras est-horas" role="img" aria-label="${escapeHtml(textos.join('; '))}">${horas.map((v, h) => `<span style="--est-valor:${estAlto(v, max)}" title="${escapeHtml(textos[h])}"><i></i></span>`).join('')}</div>
      <div class="est-eje">${[0, 6, 12, 18, 23].map(h => `<span>${h} h</span>`).join('')}</div>`;
  });
}
const estPorcentajeFino = n => estFormato(Intl.NumberFormat, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n / 100);
function estCompararSecciones(ids){
  const r = repartoSecciones(ids.map(d => estFicheroDe(d)?.datos || {}));
  if (!r.filas.length) return '';
  const max = Math.max(...r.filas.flatMap(f => f.medios.map(m => m?.pct || 0))) || 1;
  const cifra = m => !m ? '—' : m.pct == null ? `< ${estPorcentajeFino(m.hasta)}` : estPorcentajeFino(m.pct);
  return `${estTitulo('estSecciones', '')}<table class="est-tabla est-comparar-sec"><thead><tr><td></td>${ids.map(d => `<th scope="col">${escapeHtml(estNombre(d))}</th>`).join('')}</tr></thead><tbody>
    ${r.filas.slice(0, 8).map(f => `<tr><th scope="row">${escapeHtml(nombreSeccion(f.seccion))}</th>${f.medios.map(m => `<td><div><span aria-hidden="true">${estTrazo((m?.pct || 0) / max)}</span>${escapeHtml(cifra(m))}</div></td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
function estPantallaComparar(){
  const ids = ESTADISTICAS.comparados, ficheros = ids.map(d => estFicheroDe(d)?.datos).filter(Boolean);
  const esperan = ids.some(d => { const f = estFicheroDe(d); return !f || f.controller && f.datos === undefined; });
  // El periodo, una vez; si los ficheros son de noches distintas, el de cada uno.
  const periodos = new Set(ficheros.map(f => estEntre(f.periodo))), uno = periodos.size === 1;
  const cabeza = ids.map(d => {
    const f = estFicheroDe(d)?.datos, quitar = escapeHtml(t('estQuitar', { palabra: estNombre(d) }));
    return `<div><span><b>${escapeHtml(estNombre(d))}</b> <span class="est-nota">${f ? escapeHtml([estCuentaTitulares(f.titulares), uno ? '' : estEntre(f.periodo)].filter(Boolean).join(' · ')) : ''}</span></span>
      <button type="button" class="est-ico" data-est="quitar-medio" data-valor="${escapeHtml(d)}" aria-label="${quitar}" title="${quitar}">${ico('x')}</button></div>`;
  }).join('');
  return { lista: `<h2 id="est-vista-titulo" tabindex="-1">${escapeHtml([t('estCompararMedios'), uno ? [...periodos][0] : ''].filter(Boolean).join(' · '))}</h2>
    <div style="--est-n:${Math.max(ids.length, 2)}">${cabeza ? `<div class="est-cols est-cols-cab">${cabeza}</div>` : ''}
    ${ids.length < 2 ? estNotaDe(EST_FICHEROS.get('palabras.json')?.datos === null ? 'estSinPalabras' : ids.length ? 'estFaltaUno' : 'estFaltanDos')
      : estCompararPalabras(ids, esperan ? null : estPropiasDe(ficheros)) + (esperan ? '' : estCompararHoras(ids) + estCompararSecciones(ids)) + estCompararDias(ids)}</div>`, detalle: '' };
}
// Lo que lleva la barra: volver y añadir. La lista sale de `palabras.json`: solo
// esos medios tienen fichero.
function estBarraComparar(){
  const { comparados } = ESTADISTICAS, indice = EST_FICHEROS.get('palabras.json'), medios = indice?.datos?.medios || {}, grupos = new Map();
  for (const [d, m] of Object.entries(medios)) if (!comparados.includes(d)) grupos.set(m.g, [...(grupos.get(m.g) || []), [d, m.n]]);
  const opciones = [...grupos].sort((a, b) => a[0].localeCompare(b[0])).map(([g, ds]) => `<optgroup label="${escapeHtml(g || t('estSinSeguimiento'))}">${ds.sort((a, b) => a[1].localeCompare(b[1])).map(([d, n]) => `<option value="${escapeHtml(d)}">${escapeHtml(n)}</option>`).join('')}</optgroup>`).join('');
  return `${estBoton('salir-comparar', `‹ ${t('estTodos')}`)}${comparados.length >= MAX_MEDIOS ? '' : indice?.datos === null ? '' : indice?.error ? estReintentar('palabras.json', 'estErrorPalabras')
    : `<select id="est-anadir-medio" aria-label="${escapeHtml(t('estAnadirMedio'))}"><option value="">+ ${escapeHtml(t('estAnadirMedio'))}</option>${opciones}</select>`}`;
}

// ── Acciones ───────────────────────────────────────────────────────────────
// Empieza con el medio abierto en la parrilla, si no estaba ya entre los elegidos.
function estCompararMedios(){
  const s = ESTADISTICAS, d = s.sel.startsWith('m:') ? s.sel.slice(2) : '';
  if (d && !s.comparados.includes(d)) s.comparados = [d];
  s.vista = 'comparar'; estRenovar(); pintarEstadisticas(); estEncajar();
  document.getElementById(s.comparados.length < 2 ? 'est-anadir-medio' : 'est-vista-titulo')?.focus({ preventScroll: true });
}
function estSalirDeComparar(){
  ESTADISTICAS.vista = 'medios'; void cargarEstadisticas(); estEncajar();
  document.querySelector('#estadisticas-panel [data-est="comparar-medios"]')?.focus({ preventScroll: true });
}
// Con la lista cerrada, una letra o una flecha ya cambia el valor: entonces se
// añade con Intro y no a cada tecla. Desplegada (Espacio, Alt y flecha o el ratón), al elegir.
let EST_TANTEO = false, EST_DESPLEGADA = false;
function estAnadirMedio(lista){
  if (EST_TANTEO || !lista.value) return;
  EST_DESPLEGADA = false;
  estCambiarComparados([...ESTADISTICAS.comparados, lista.value]);
}
function estTeclaAnadir(e){
  if (e.target.id !== 'est-anadir-medio') return false;
  const { value } = e.target;
  const flecha = /^(Arrow|Page|Home|End)/.test(e.key);
  if (flecha && e.altKey || e.key === 'F4' || e.key === ' ' && !value) EST_DESPLEGADA = true;
  else if (/^(Enter|Escape|Tab)$/.test(e.key)) EST_DESPLEGADA = false;
  EST_TANTEO = !EST_DESPLEGADA && (flecha || e.key.length === 1);
  if (e.key !== 'Enter' || !value) return false;
  e.preventDefault(); estAnadirMedio(e.target);
  return true;
}
// Lo tanteado y no confirmado no se queda puesto como si estuviera elegido.
function estDejarAnadir(e){
  if (e.target.id !== 'est-anadir-medio') return;
  EST_TANTEO = false; EST_DESPLEGADA = e.type === 'pointerdown';
  if (e.type === 'focusout') e.target.value = '';
}
function estCambiarComparados(comparados){
  ESTADISTICAS.comparados = comparados; estRenovar(); pintarEstadisticas();
}
