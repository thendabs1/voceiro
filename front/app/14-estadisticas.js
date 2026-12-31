/* Panel de estadísticas: estado, carga y barra. Lee los resúmenes públicos ya
   calculados, bajo demanda. Cuenta los titulares guardados en el archivo de cada
   día, no artículos únicos por publicación. Las pantallas están en
   14-estadisticas-medios.js, 14-estadisticas-comparar.js, 14-estadisticas-temas.js,
   14-estadisticas-palabras.js, 14-estadisticas-comunidades.js y 14-estadisticas-agenda.js. */
const ESTADISTICAS = {
  // sel: '' (el total), 'f:<familia>', 'g:<grupo>' o 'm:<dominio>'; selZona, la lista de la que se abrió.
  // vista: 'temas', 'medios', 'palabras' o 'agenda'; 'comparar' se abre desde Medios y 'comunidades', desde
  // Palabras, con sel 'c:<comunidad>'. tema: el id del abierto; comparados: los medios elegidos;
  // deGrupo: el de «Medios» desde el que se abrió 'comunidades', si no fue desde «Palabras».
  vista: 'temas', comparados: [], deGrupo: '', tema: '', scrollLista: 0, scrollMedios: 0, atras: null,
  // Lo tecleado (escribe: ya se ha ido a la caja), las palabras abiertas y si la próxima se suma a ellas.
  // madre: la que lleva debajo sus expresiones en la lista.
  escrito: '', escribe: false, palabras: [], sumar: false, madre: null,
  // cita: el deporte o la competición de «Agenda»; semana: su lunes ('', la de hoy).
  cita: '', semana: '',
  abierto: false, fecha: '', ambito: '', sel: '', selZona: '', salto: null, consulta: '', destino: null,
  indice: null, dia: null, cargando: false, error: false, abiertos: new Set(), secuencia: 0,
  controller: null, cache: new Map(), cargadoEn: 0, origen: null, scroll: 0,
};
const EST_CADUCA = 60 * 60 * 1000;
const iconoEstadisticas = () => '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3v17h17M8 16v-5m5 5V6m5 10v-8"/></svg>';
// La parrilla da miles de cifras y fechas: crear un Intl para cada una se nota.
const EST_FORMATOS = new Map();
function estFormato(Tipo, opciones){
  const clave = Tipo.name + ACCES.lang + JSON.stringify(opciones);
  if (!EST_FORMATOS.has(clave)) EST_FORMATOS.set(clave, new Tipo(ACCES.lang, opciones));
  return EST_FORMATOS.get(clave);
}
const estNumero = n => Number.isFinite(n) ? estFormato(Intl.NumberFormat, { useGrouping: 'always' }).format(n) : '—';
// Con su signo; sin dato, nada.
const estPorcentaje = n => Number.isFinite(n) ? estFormato(Intl.NumberFormat, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(n / 100).replace('-', '−') : '';
const EST_HOY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' });
const estHoy = () => EST_HOY.format(new Date());
const estFechaValida = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const estFecha = (s, semana = false) => estFormato(Intl.DateTimeFormat, { ...(semana ? { weekday: 'short' } : {}), day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(s));
const estSemana = s => estFormato(Intl.DateTimeFormat, { weekday: 'long', timeZone: 'UTC' }).format(new Date(s));
const estGenerado = s => estFormato(Intl.DateTimeFormat, { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Madrid' }).format(new Date(s));
const estDuracion = min => !Number.isFinite(min) ? null : min < 90 ? `${min} min` : `${Math.round(min / 60)} h`;
const estMovil = () => matchMedia('(max-width:760px)').matches;

// Ámbito: 'todos', 'modo:<id>' o 'grupo:<grupo o familia>'. Sin elección
// propia (o si el modo elegido ya no existe) sigue al modo activo.
const estModo = ambito => ambito?.startsWith('modo:') ? PRESETS.lista.find(p => 'modo:' + p.id === ambito) || null : null;
function estAmbito(){
  const a = ESTADISTICAS.ambito;
  // Un modo borrado o un grupo que ya no está en el catálogo no dejan la pantalla vacía.
  if (a.startsWith('modo:') ? estModo(a) : a && (!a.startsWith('grupo:') || !ESTADISTICAS.indice || seleccionEstadisticas(ESTADISTICAS.indice.medios, a).length)) return a;
  return PRESET_ACTIVO && estModo('modo:' + PRESETS.activo) ? 'modo:' + PRESETS.activo : 'todos';
}
// Los temas y palabras de un modo no amplían este conjunto. ignore gana a su grupo.
// `extra`: dominios con datos que ya no están en el catálogo; sin ellos «Todos»
// no cuadra con el total del día.
function seleccionEstadisticas(catalogo, ambito, modos = [], extra = []){
  const todos = [...new Set([...Object.keys(catalogo), ...extra])];
  if (ambito.startsWith('grupo:')){
    const g = ambito.slice(6);
    return todos.filter(d => catalogo[d]?.g === g || catalogo[d]?.g.startsWith(g + ' · '));
  }
  if (!ambito.startsWith('modo:')) return todos;
  const modo = modos.find(p => 'modo:' + p.id === ambito);
  if (!modo) return [];
  if (modo.regla){
    const regla = compilarRegla(modo);
    if (regla) return [...new Set([...todos, ...Object.keys(modo.overrides || {})])]
      .filter(d => regla.pasaFuentes({ dominio: d, grupo: catalogo[d]?.g }));
  }
  const ov = modo.overrides || {}, grupos = new Set(modo.grupos || []);
  const incluido = d => ov[d] === 'include' || ov[d] === 'first';
  return [...new Set([...todos, ...Object.keys(ov)])].filter(d => ov[d] !== 'ignore' && (incluido(d) || grupos.has(catalogo[d]?.g)));
}
// Días que se pueden abrir: con fichero publicado y dentro de los 30 de la serie.
function estDias(indice){ return indice.dias.map(d => d.fecha).filter(f => f <= estHoy() && indice.serie_dias.includes(f)).sort(); }
function estUltimoDia(indice){ return estDias(indice).at(-1); }
function validarIndiceEstadisticas(p){
  if (!p || !Array.isArray(p.dias)
      || !Array.isArray(p.serie_dias) || !p.serie || typeof p.serie !== 'object' || Array.isArray(p.serie)
      || typeof p.generado !== 'string' || isNaN(Date.parse(p.generado))
      || !p.dias.every(d => estFechaValida(d.fecha)) || !p.serie_dias.every(estFechaValida)
      || !Object.values(p.serie).every(s => s && Array.isArray(s.titulares) && s.titulares.length === p.serie_dias.length && s.titulares.every(n => n == null || Number.isFinite(n) && n >= 0)
        && ['pasadas', 'ok'].every(c => s[c] == null || Array.isArray(s[c]) && s[c].length === p.serie_dias.length))
      || !estMediosValidos(p.medios)) throw new Error('formato');
  return p;
}
function estDominios(){
  const { indice } = ESTADISTICAS;
  return seleccionEstadisticas(indice.medios, estAmbito(), PRESETS.lista, Object.keys(indice.serie));
}
function estDatoDia(){ return ESTADISTICAS.dia?.fecha === ESTADISTICAS.fecha ? ESTADISTICAS.dia : null; }
function estBoton(accion, texto, valor = ''){
  return `<button type="button" data-est="${accion}" data-valor="${escapeHtml(valor)}">${escapeHtml(texto)}</button>`;
}
function estNombreSeleccion(){
  const a = estAmbito();
  return a.startsWith('grupo:') ? a.slice(6) : estModo(a)?.nombre || t('estTodos');
}
// Hasta el cuarto día la cosecha puede reescribir sus titulares.
const estProvisional = () => ESTADISTICAS.vista === 'temas' ? !!estTemasDia()?.provisional
  : ESTADISTICAS.vista === 'palabras' ? ESTADISTICAS.fecha >= (estPalabras()?.provisional_desde || '9') : ESTADISTICAS.indice?.dias.find(d => d.fecha === ESTADISTICAS.fecha)?.cerrado === false;
// ‹ día ›, en la barra y en la hoja del móvil, que la tapa. En «Agenda», ‹ semana ›.
function estPasos(id){
  const { fecha, indice, vista } = ESTADISTICAS, agenda = vista === 'agenda', actual = agenda ? estLunes() : fecha;
  const dias = agenda ? estSemanas() : indice ? estDias(indice) : [];
  const paso = (lado, valor, clave, icono) => `<button type="button" id="${id}-${lado}" class="est-ico" data-est="${agenda ? 'semana' : 'fecha'}" data-valor="${escapeHtml(valor || '')}"${valor ? '' : ' disabled'} aria-label="${escapeHtml(t(clave))}" title="${escapeHtml(t(clave))}">${ico(icono)}</button>`;
  return `<div class="est-dia">${paso('anterior', dias.filter(f => f < actual).at(-1), agenda ? 'estSemanaAnterior' : 'estDiaAnterior', 'chevron-left')}
    <b aria-live="polite">${!actual ? '—' : escapeHtml(agenda ? estLapso(actual) : estFecha(fecha, true))}</b>
    ${paso('siguiente', dias.find(f => f > actual), agenda ? 'estSemanaSiguiente' : 'estDiaSiguiente', 'chevron-right')}${!agenda && estProvisional() ? `<span class="est-revisable">${escapeHtml(t('estRevisable'))}</span>` : ''}</div>`;
}
// Las pantallas, ‹ día › y cerrar: igual en las cuatro. Lo propio de cada una va encima de su lista.
function estBarra(){
  const s = ESTADISTICAS;
  const actual = { comparar: 'medios', comunidades: s.deGrupo ? 'medios' : 'palabras' }[s.vista] || s.vista;
  const pantalla = (vista, clave) => `<button type="button" data-est="vista" data-valor="${vista}"${actual === vista ? ' aria-current="page"' : ''}>${escapeHtml(t(clave))}</button>`;
  return `<nav class="est-vistas" aria-label="${escapeHtml(t('estTitulo'))}">${pantalla('temas', 'estTemas')}${pantalla('medios', 'estMedios')}${pantalla('palabras', 'estPalabras')}${pantalla('agenda', 'calAgenda')}</nav>
    ${s.vista === 'comparar' ? estBarraComparar() : s.vista === 'comunidades' ? s.deGrupo ? estBoton('salir-comunidades', `‹ ${s.deGrupo.slice(2)}`) : estBoton('ver-palabra', `‹ «${estPalabraComunidades()?.t || t('estPalabras')}»`) : estPasos('est-dia')}
    <button type="button" class="est-ico est-cerrar" data-est="cerrar" aria-label="${escapeHtml(t('estCerrar'))}" title="${escapeHtml(t('estCerrar'))}">${ico('x')}</button>`;
}
// Encima de la lista de «Medios»: la selección, buscar y comparar.
function estFiltrosMedios(){
  const ambito = estAmbito(), catalogo = ESTADISTICAS.indice?.medios || {};
  const option = (valor, texto) => `<option value="${escapeHtml(valor)}"${ambito === valor ? ' selected' : ''}>${escapeHtml(texto)}</option>`;
  // Las familias con varios grupos («Regional») van delante de los suyos.
  const grupos = [...new Set(Object.values(catalogo).flatMap(m => m.g.includes(' · ') ? [m.g, m.g.split(' · ')[0]] : [m.g]))].sort((a, b) => a.localeCompare(b));
  return `<select id="est-ambito" aria-label="${escapeHtml(t('estAmbito'))}">${option('todos', t('estTodos'))}
    ${PRESETS.lista.length ? `<optgroup label="${escapeHtml(t('estModos'))}">${PRESETS.lista.map(p => option('modo:' + p.id, p.nombre)).join('')}</optgroup>` : ''}
    ${grupos.length ? `<optgroup label="${escapeHtml(t('estGrupos'))}">${grupos.map(g => option('grupo:' + g, g)).join('')}</optgroup>` : ''}</select>
    <input type="search" id="est-buscar-medio" placeholder="${escapeHtml(t('estBuscarMedio'))}" aria-label="${escapeHtml(t('estBuscarMedio'))}" autocomplete="off">${estBoton('comparar-medios', t('estComparar'))}`;
}
// Solo se repinta lo que cambia: recrear el campo cierra el teclado del móvil, y
// recrear el detalle lo devuelve arriba.
function estPoner(el, html){
  if (el.estHtml === html) return;
  el.innerHTML = el.estHtml = html;
}
// Mientras llega otro día el detalle es más corto: se recuerda por dónde iba.
function estPonerDetalle(el, html){
  const y = el.estY ?? el.scrollTop;
  estPoner(el, html); estPonerNoticias(el);
  el.scrollTop = y; el.estY = ESTADISTICAS.cargando ? y : null;
}
function estDetalleArriba(){
  for (const c of ['.est-detalle', '.est-hoja']) Object.assign(document.querySelector(c), { scrollTop: 0, estY: null });
  // En «Palabras» se desplaza la página: si el título ha quedado arriba, se vuelve a él.
  const titulo = ESTADISTICAS.vista === 'palabras' && !estMovil() && document.getElementById('est-detalle-titulo');
  if (titulo && titulo.getBoundingClientRect().top < document.getElementById('barra-sup').getBoundingClientRect().bottom) estEncajar();
}
// El fallo de un día se cuenta en el detalle, junto a lo que falta; si el detalle
// no lo dice (selección vacía, renovación fallida), se dice aquí.
function estEstado(detalle){
  const s = ESTADISTICAS;
  if (s.error) return detalle.includes('data-est="reintentar"') ? '' : `${escapeHtml(t('estErrorCarga'))} ${estBoton('reintentar', t('estReintentar'))}`;
  if (s.cargando && !s.indice) return escapeHtml(t('estCargando'));
  return s.salto ? escapeHtml(t('estDiaFuera', { de: estFecha(s.salto), a: estFecha(s.fecha) })) : '';
}
const estClaveFoco = el => el?.id || (el?.dataset?.est ? [el.dataset.est, el.dataset.valor, el.dataset.zona].join('|') : '');
// Un fichero que no cumple su contrato puede fallar al preparar lo que se enseña
// de él: se tira lo guardado (`ficheros`, si se sabe de cuáles es) y se ofrece reintentar.
function estConDatos(preparar, ficheros){
  try { return preparar(); }
  catch (e){
    console.warn('[estadísticas]', e);
    for (const n of ficheros || estFicherosQueTocan()) if (EST_FICHEROS.get(n)?.datos) EST_FICHEROS.set(n, { error: true });
    return preparar();
  }
}
function pintarEstadisticas(){
  const s = ESTADISTICAS, panel = document.getElementById('estadisticas-panel');
  if (!panel) return;
  panel.hidden = !s.abierto;
  document.body.classList.toggle('estadisticas-abiertas', s.abierto);
  document.getElementById('btn-estadisticas')?.setAttribute('aria-expanded', String(s.abierto));
  const hoja = panel.querySelector('.est-hoja');
  if (!s.abierto){ if (hoja?.open) hoja.close(); estVigilarAtras(false); estPedirFicheros([]); return; }
  if (!hoja){
    panel.innerHTML = `<div class="est-cabecera"></div><p class="est-estado" role="status"></p>
      <div class="est-cuerpo"><div class="est-lista"><div class="est-caja"></div><div class="est-contenido"></div></div><aside class="est-detalle" aria-labelledby="est-detalle-titulo"></aside></div>
      <dialog class="est-hoja" aria-labelledby="est-hoja-titulo"></dialog>
      <p class="est-nota est-pie"><span id="total-r2" hidden></span> <span class="est-generado"></span></p>`;
    return pintarEstadisticas();
  }
  const parte = c => panel.querySelector(c), foco = panel.contains(document.activeElement) ? estClaveFoco(document.activeElement) : '';
  panel.setAttribute('aria-label', t('estTitulo')); panel.setAttribute('data-vista', s.vista);
  const medios = s.vista === 'medios', agenda = s.vista === 'agenda', listo = !agenda && s.indice && s.fecha;   // «Agenda» no depende del índice
  const pantalla = (agenda || listo && !medios) && estConDatos({ temas: estPantallaTemas, palabras: estPantallaPalabras, comparar: estPantallaComparar, comunidades: estPantallaComunidades, agenda: estPantallaAgenda }[s.vista]);
  estPedirFicheros(estFicherosQueTocan());
  panel.setAttribute('aria-busy', String(s.cargando || estFicherosQueTocan().some(n => EST_FICHEROS.get(n)?.controller)));
  estPoner(parte('.est-cabecera'), estBarra());
  if (listo && medios && s.sel && !s.sel.startsWith('m:') && !estDominiosDe(s.sel).length) s.sel = '';
  const enHoja = !!(pantalla ? pantalla.ficha : listo && medios && s.sel && estMovil()), enPagina = !!(pantalla?.detalle && estMovil());
  const detalle = pantalla ? pantalla.detalle : listo ? estDetalle(enHoja ? '' : s.sel) : '';
  // La hoja tapa el resto y no deja pulsarlo: abierta, el aviso va dentro. «Comparar» y
  // «Por comunidad» no enseñan nada del día: si falla el suyo, no les toca.
  const ficha = !enHoja ? '' : pantalla ? pantalla.ficha : estDetalle(s.sel, true), estado = agenda || listo && ['comparar', 'comunidades'].includes(s.vista) ? '' : estEstado(enHoja ? ficha : detalle);
  estPoner(parte('.est-estado'), estado);
  parte('.est-cuerpo').classList.toggle('est-tema-abierto', enPagina);
  parte('.est-detalle').hidden = !detalle;
  estVigilarAtras(enPagina);
  // La caja, aparte de lo que cambia al teclear: rehacerla cierra el teclado del móvil.
  estPoner(parte('.est-caja'), medios ? estFiltrosMedios() : ['palabras', 'comunidades'].includes(s.vista) ? `<label for="est-buscar-palabra">${escapeHtml(t('estBuscarPalabra'))}</label><input type="search" id="est-buscar-palabra" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search">` : '');
  const caja = document.getElementById('est-buscar-palabra');
  if (caja && caja.value !== s.escrito) caja.value = s.escrito;
  const buscar = document.getElementById('est-buscar-medio');
  if (buscar && buscar.value !== s.consulta) buscar.value = s.consulta;
  const linea = parte('.est-linea')?.scrollTop || 0;
  estPoner(parte('.est-contenido'), pantalla ? pantalla.lista : listo ? estParrilla() : s.indice ? `<p>${escapeHtml(t('estSinDatos'))}</p>` : '');
  estLineaALaVista(parte('.est-linea'), linea, foco);
  estPonerDetalle(parte('.est-detalle'), detalle);
  estPonerDetalle(hoja, ficha && estado ? `<p class="est-estado" role="status">${estado}</p>${ficha}` : ficha);
  if (enHoja && !hoja.open) hoja.showModal();
  else if (!enHoja && hoja.open) hoja.close();
  const { generado } = (agenda ? estCitasDatos() : s.indice) || {};
  estPoner(parte('.est-generado'), generado ? escapeHtml(t('estGenerado', { fecha: estGenerado(generado) })) : '');
  renderTotalR2();
  // Repintar no debe expulsar el teclado al body.
  if (foco && (!panel.contains(document.activeElement) || document.activeElement.disabled)) estEnfocar(foco);
}
function estEnfocar(clave){
  const panel = document.getElementById('estadisticas-panel'), hoja = panel.querySelector('.est-hoja');
  const el = [...(hoja.open ? hoja : panel).querySelectorAll('[id],[data-est]')].find(e => estClaveFoco(e) === clave && !e.disabled && e.getClientRects().length)
    // Al llegar al primer o último día la flecha se desactiva: el foco pasa a la otra.
    || (/-(anterior|siguiente)$/.test(clave) ? (hoja.open ? hoja : panel).querySelector('.est-dia button:not(:disabled)') : null)
    || document.getElementById(hoja.open ? 'est-hoja-titulo' : 'est-vista-titulo');
  el?.focus({ preventScroll: true });
}

// `status` 404 solo si lo dicen todos los servidores: el fallo de uno no
// demuestra que el fichero no exista.
async function pedirEstadisticas(nombre, signal, { tope = 10000, validar = p => p } = {}){
  const bases = [DATA_BASE, ...Object.values(BACKENDS).map(b => b.data)].filter((b, i, a) => a.indexOf(b) === i);
  let error;
  for (const base of bases){
    try {
      const r = await fetch(`${base}/${nombre}`, { cache: 'no-cache', signal: AbortSignal.any([signal, AbortSignal.timeout(tope)]) });
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
      return validar(await r.json());
    } catch (e){ if (signal.aborted) throw e; if (!error || error.status === 404) error = e; }
  }
  throw error;
}
// Ficheros de temas y palabras, bajo demanda. Cada respuesta se guarda con su
// nombre y la pantalla lee solo los del día y el tema elegidos: una que llega
// tarde no pisa a otra. `datos` es null si no está publicado, y no hay `datos`
// mientras llega; si falla, `error`.
const EST_FICHEROS = new Map(), EST_FICHEROS_MAX = 12;
function estFicherosQueTocan(){
  const s = ESTADISTICAS;
  if (s.vista === 'agenda') return [EST_CITAS];
  if (!s.indice || !s.fecha) return [];
  if (s.vista === 'palabras') return estFicherosPalabras();
  if (s.vista === 'comparar') return estFicherosComparar();
  if (s.vista === 'comunidades') return estFicherosComunidades();
  if (s.vista === 'medios') return s.sel.startsWith('m:') ? [estFicheroMedio(s.sel.slice(2))] : [];
  // Los titulares, solo con un tema abierto. Si la lista está mal no se sabe: valen los que hubiera.
  const temas = estTemasDia()?.temas, abierto = Array.isArray(temas) ? temas.length : EST_FICHEROS.has(estFicheroTitulares());
  return !abierto || estMovil() && !s.tema ? [estFicheroTemas()] : [estFicheroTemas(), estFicheroTitulares()];
}
const estMediosValidos = medios => !!medios && typeof medios === 'object' && !Array.isArray(medios) && Object.values(medios).every(m => m && typeof m.n === 'string' && typeof m.g === 'string');
// Que sea el fichero pedido; si lo de dentro está mal, se ve al pintarlo.
function validarFicheroEstadisticas(nombre, p){
  const suyo = nombre === EST_CITAS ? p?.version === 1 && p.semanas?.length && p.deportes && p.competiciones
    : nombre.startsWith('palabras-medio-') ? p?.dominio && estFicheroMedio(p.dominio) === nombre && [p.titulares, p.minimo].every(Number.isFinite) && [p.palabras, p.periodo].every(Array.isArray)
      && (p.horas === null || p.horas?.length === 24)   // `null`, el medio no da la hora; sin el campo, no se sabe
    : nombre.startsWith('palabras-temas-') ? p?.temas && nombre.endsWith(`-${p.fecha}.json`)
    : nombre === EST_COMUNIDADES ? p?.comunidades && Array.isArray(p.periodo)
    : nombre === 'palabras.json' ? p?.trozos?.indice > 0 && p.trozos.titulares > 0 && p.minimos && estMediosValidos(p.medios) && [p.gramaticales, p.sugerencias, p.periodo].every(Array.isArray)
    : nombre === 'palabras-lista.json' ? Array.isArray(p?.palabras)
    : nombre.startsWith('palabras-t-') ? p?.p && [p.t, p.medios, p.periodo, ...Object.values(p.p)].every(Array.isArray)
    : p?.p && p.a && p.r && Object.values(p.p).every(f => f && [f.s, f.m, f.d].every(Array.isArray)
      && (f.x == null || Array.isArray(f.x) && f.x.every(e => Array.isArray(e) && typeof e[0] === 'string'))) && Object.values(p.a).every(k => typeof k === 'string') && [p.titulares_dia, p.medios, p.titulares_medio, p.periodo].every(Array.isArray);
  if (!suyo) throw new Error('formato');
  return p;
}
// Deja de pedir lo que ya no hace falta: cambiar deprisa de día no acumula descargas.
// La hora se mira solo cuando la persona cambia algo (`cambia`): lo que se ve no caduca solo.
function estPedirFicheros(nombres, cambia = false){
  for (const [nombre, f] of EST_FICHEROS){
    if (nombres.includes(nombre)) continue;
    f.controller?.abort();
    if (f.controller || f.error || EST_FICHEROS.size > EST_FICHEROS_MAX) EST_FICHEROS.delete(nombre);
  }
  if (cambia && nombres.some(n => Date.now() - EST_FICHEROS.get(n)?.en > EST_CADUCA)) estPedirLote(nombres);
  else for (const nombre of nombres) if (!EST_FICHEROS.has(nombre)) estPedirLote([nombre]);
}
const estRenovar = () => estPedirFicheros(estFicherosQueTocan(), true);
// Se cambian a la vez; si uno falla, queda lo que había. Lo de la misma noche no se
// cambia: rehacer la lista perdería el sitio y el foco.
async function estPedirLote(nombres){
  const lote = await Promise.all(nombres.map(async nombre => {
    const antes = EST_FICHEROS.get(nombre), controller = new AbortController(), { signal } = controller;
    antes?.controller?.abort(); EST_FICHEROS.set(nombre, { datos: antes?.datos, en: antes?.en, controller });
    // Los titulares de un día pesan más que el resto.
    const nuevo = await pedirEstadisticas(nombre, signal, { tope: 30000, validar: p => validarFicheroEstadisticas(nombre, p) })
      .then(datos => ({ datos }), e => e.status === 404 ? { datos: null } : { error: true });
    return { nombre, antes, controller, nuevo };
  }));
  // Solo publica la última petición de cada fichero: otra puede haberla sustituido.
  const falla = lote.some(x => x.nuevo.error), vivos = lote.filter(x => EST_FICHEROS.get(x.nombre)?.controller === x.controller);
  for (const { nombre, antes, nuevo } of vivos){
    const sigue = antes?.datos !== undefined && (falla || antes.datos?.generado === nuevo.datos?.generado);
    EST_FICHEROS.set(nombre, { ...(sigue ? { datos: antes.datos } : nuevo), en: sigue && falla ? antes.en : Date.now() });
  }
  if (vivos.length) pintarEstadisticas();
}
// Índice y día se publican en ficheros sueltos: entre las dos peticiones puede
// salir otra revisión. Si no cuadran, el total sería de una y las horas de otra.
function estCuadran(indice, dia){
  const i = indice.serie_dias.indexOf(dia.fecha), igual = (serie, b) => !serie || (serie[i] ?? null) === (b ?? null);
  return Object.keys(dia.medios).every(d => indice.serie[d]) && Object.entries(indice.serie).every(([d, s]) => {
    const { pub, runs } = dia.medios[d] || {};
    // El fichero del día no guarda los recuentos a cero; el índice, sí.
    return igual(s.titulares, pub?.titulares) && igual(s.con_hora, pub && (pub.fechas?.con_hora ?? 0)) && igual(s.pasadas, runs?.pasadas) && igual(s.ok, runs?.ok);
  });
}
async function pedirDiaEstadisticas(fecha, signal){
  const dia = await pedirEstadisticas(`estadisticas-dia-${fecha}.json`, signal);
  if (dia.fecha !== fecha || !dia.medios || typeof dia.medios !== 'object' || Array.isArray(dia.medios)
      || !Object.values(dia.medios).every(m => m && (!m.pub || Number.isFinite(m.pub.titulares) && m.pub.titulares >= 0))) throw new Error('formato');
  return dia;
}
async function cargarEstadisticas(renovar = false){
  const s = ESTADISTICAS, secuencia = ++s.secuencia;
  s.controller?.abort();
  const controller = s.controller = new AbortController();
  s.cargando = true; s.error = false; s.salto = null; pintarEstadisticas();
  // Solo «Medios» usa el fichero del día: se pide al pasar a ella.
  const conDia = s.vista === 'medios';
  let indice, fecha;
  try {
    indice = renovar || !s.indice ? validarIndiceEstadisticas(await pedirEstadisticas('estadisticas.json', controller.signal)) : s.indice;
    // Sin día elegido, o si ya salió de la ventana, el último calculado: el de
    // hoy nunca lo está. Quien miraba el último sigue en el último.
    const seguia = () => s.indice && indice !== s.indice && s.fecha === estUltimoDia(s.indice);
    const elegir = () => !seguia() && estDias(indice).includes(s.fecha) ? s.fecha : estUltimoDia(indice) || '';
    fecha = elegir();
    let dia = fecha && conDia && !renovar && s.cache.get(indice.generado + '/' + fecha) || null;
    if (fecha && conDia && !dia){
      dia = await pedirDiaEstadisticas(fecha, controller.signal);
      if (!estCuadran(indice, dia)){
        const { generado } = indice;
        indice = validarIndiceEstadisticas(await pedirEstadisticas('estadisticas.json', controller.signal));
        // Con el índice nuevo, el día puede haber cambiado o haber salido de la ventana.
        fecha = elegir();
        if (fecha && (indice.generado !== generado || fecha !== dia.fecha)) dia = await pedirDiaEstadisticas(fecha, controller.signal);
        if (!fecha || !estCuadran(indice, dia)) throw new Error('revisiones distintas');
      }
    }
    if (secuencia !== s.secuencia || !s.abierto) return;
    // Publicar juntos índice y detalle: un fallo conserva el resultado anterior.
    if (indice !== s.indice) s.cargadoEn = Date.now();
    if (!seguia() && s.fecha && s.fecha !== fecha) s.salto = s.fecha;
    s.indice = indice; s.dia = dia; s.fecha = fecha;
    if (dia){ if (s.cache.size >= 30) s.cache.clear(); s.cache.set(indice.generado + '/' + fecha, dia); }
    estIrADestino();
  } catch (e){
    if (secuencia !== s.secuencia || controller.signal.aborted) return;
    s.error = true;
    // Sin nada anterior que conservar, la parrilla vale aunque falte el fichero del día.
    if (!s.indice && indice && fecha){ s.indice = indice; s.fecha = fecha; s.cargadoEn = Date.now(); estIrADestino(); }
  } finally { if (secuencia === s.secuencia){ s.cargando = false; estRenovar(); pintarEstadisticas(); } }
}
function estIrADestino(){
  const s = ESTADISTICAS, destino = s.destino;
  s.destino = null;
  if (!destino) return;
  if (destino === 'mis-medios'){ s.ambito = ''; return; }
  const hits = Object.entries(s.indice.medios).filter(([d, m]) => normDomain(d) === normDomain(destino) || normalize(m.n) === normalize(destino));
  if (hits.length === 1) s.sel = 'm:' + hits[0][0];
  else if (!hits.length && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(destino)) s.sel = 'm:' + destino.toLowerCase();
  else { s.ambito = 'todos'; s.consulta = destino; }
}
function abrirEstadisticas(destino = '', origen = null){
  cerrarCalendario(false);
  const s = ESTADISTICAS;
  if (!s.abierto){ s.origen = origen || document.activeElement; s.scroll = window.scrollY; }
  s.vista = destino ? 'medios' : 'temas';
  s.abierto = true; s.destino = destino; s.tema = ''; s.sel = ''; s.consulta = ''; s.cita = ''; s.semana = '';
  Object.assign(s, { escrito: '', escribe: false, palabras: [], sumar: false, madre: null, comparados: [] });
  const carga = cargarEstadisticas(Date.now() - s.cargadoEn > EST_CADUCA), secuencia = s.secuencia;
  carga.then(() => {
    if (!s.abierto || s.secuencia !== secuencia) return;
    document.getElementById(!s.sel ? 'est-vista-titulo' : estMovil() ? 'est-hoja-titulo' : 'est-detalle-titulo')?.focus({ preventScroll: true });
  });
  estEncajar();
}
// Al abrir, el panel empieza bajo la cabecera.
function estEncajar(){
  const barra = document.getElementById('barra-sup');
  requestAnimationFrame(() => {
    const p = document.getElementById('estadisticas-panel');
    if (!ESTADISTICAS.abierto || !p) return;
    barra?.classList.remove('cab-oculta');
    const alto = barra?.getBoundingClientRect().height || 0;
    window.scrollTo({ top: Math.max(0, window.scrollY + p.getBoundingClientRect().top - alto - 8), behavior: 'auto' });
  });
}
function cerrarEstadisticas(volver = true){
  const s = ESTADISTICAS;
  if (!s.abierto) return;
  s.abierto = false; s.secuencia++; s.controller?.abort(); s.cargando = false;
  pintarEstadisticas();
  if (!volver) return;
  const origen = s.origen?.isConnected && s.origen.getClientRects().length ? s.origen : document.getElementById('btn-estadisticas');
  const menu = origen?.closest?.('#cab-menu');
  (menu && !menu.open ? menu.querySelector('summary') : origen)?.focus({ preventScroll: true });
  window.scrollTo({ top: s.scroll, behavior: 'auto' });
}

// Se consume la orden solo al confirmarla. Escribir «estadísticas» sigue
// siendo una búsqueda normal; el texto restante nunca contiene la orden.
function ordenEstadisticas(raw){
  // tokenizeQuery espera comillas cerradas. Mientras se completa un nombre,
  // tampoco enviar ese fragmento a la búsqueda de noticias.
  const abierto = raw.match(/(?:^|\s)(?:estadisticas|stats):"([^"]*)$/i);
  const incompleto = abierto && (raw.slice(0, abierto.index).match(/"/g) || []).length % 2 === 0 ? abierto : null;
  const todos = tokenizeQuery(incompleto ? raw.slice(0, incompleto.index) : raw), esOrden = x => /^(estadisticas|stats)$/i.test(x.prefix);
  const tokens = todos.filter(esOrden);
  if (!tokens.length && !incompleto) return null;
  return { destino: incompleto ? incompleto[1] : tokens.at(-1).text, resto: todos.filter(x => !esOrden(x)).map(x => x.raw).join(' ') };
}
function consumirOrdenEstadisticas(){
  const input = document.getElementById('buscar'), orden = ordenEstadisticas(input.value);
  if (!orden) return false;
  input.value = orden.resto; cerrarSugerencias();
  document.getElementById('buscar-clear').hidden = !input.value;
  aplicarFiltros(); abrirEstadisticas(orden.destino, input);
  return true;
}
function sugerenciasEstadisticas(raw){
  const m = raw.match(/(?:^|\s)(?:estadisticas|stats):(?:"([^"]*)|([^\s"]*))$/i);
  if (!m) return null;
  const q = normalize(m[1] ?? m[2]);
  const items = [{ value: '', label: t('estTitulo') }, { value: 'mis-medios', label: t('estMisMedios') },
    ...MEDIOS_UNICOS.map(m => ({ value: m.dominio, label: m.medio || m.dominio, meta: m.dominio }))];
  return items.filter(x => normalize(x.label + ' ' + x.value).includes(q)).slice(0, 8).map(x => ({ ...x, kind: 'estadisticas', tipo: t('estTitulo') }));
}
function estSeleccionar(clave, zona = ''){
  const s = ESTADISTICAS, grupo = /^[fg]:/.test(clave), abierto = s.abiertos.has(clave);
  s.destino = null;
  // Un grupo se despliega y, si el detalle está al lado, también se enseña. Uno
  // ya abierto que no era el del detalle solo se enseña: no se pliega sin querer.
  if (grupo && (estMovil() || !abierto || s.sel === clave)) abierto ? s.abiertos.delete(clave) : s.abiertos.add(clave);
  if (grupo && estMovil()) return pintarEstadisticas();
  const cambia = s.sel !== clave;
  s.sel = clave; s.selZona = zona; estRenovar(); pintarEstadisticas();
  if (cambia) estDetalleArriba();
}
// Cerrar el detalle devuelve el foco a la fila que lo abrió: un medio sin leer
// también está en el árbol. Si esa ya no está, a la otra, y a la vista.
function estVolverTotal(){
  const { sel, selZona, cita, vista } = ESTADISTICAS, agenda = vista === 'agenda';
  ESTADISTICAS[agenda ? 'cita' : 'sel'] = ''; pintarEstadisticas();
  const filas = [...document.querySelectorAll(`.est-lista [data-est="${agenda ? 'cita' : 'sel'}"]`)].filter(b => b.dataset.valor === (agenda ? cita : sel));
  (filas.find(b => b.dataset.zona === selZona) || filas[0] || document.getElementById('est-vista-titulo'))?.focus();
}
function wireEstadisticas(){
  const s = ESTADISTICAS, p = document.getElementById('estadisticas-panel');
  document.getElementById('btn-estadisticas').addEventListener('click', e => s.abierto ? cerrarEstadisticas() : abrirEstadisticas('', e.currentTarget));
  p.addEventListener('click', e => {
    if (e.target.matches('.est-hoja')) return estVolverTotal();   // el fondo de la hoja
    const b = e.target.closest('[data-est]');
    if (!b) return;
    const { est: accion, valor } = b.dataset;
    if (accion === 'cerrar') return cerrarEstadisticas();
    if (accion === 'reintentar') return void cargarEstadisticas(true);
    if (accion === 'total') return estVolverTotal();
    if (accion === 'sel') return estSeleccionar(valor, b.dataset.zona);
    if (accion === 'fecha'){ s.fecha = valor; s.abiertos.delete('medios-tema'); if (s.vista !== 'medios') estDetalleArriba(); return void cargarEstadisticas(); }
    if (accion === 'semana') return estElegirSemana(valor, b.closest('[data-est="cita"]')?.dataset.valor);
    if (accion === 'cita') return estElegirCita(valor);
    if (accion === 'ver-agenda') return estVerEnAgenda();
    // En móvil, lo elegido antes en «Agenda» abriría su hoja al entrar.
    if (accion === 'vista'){ s.vista = valor; s.tema = ''; if (s.sel.startsWith('c:')) s.sel = ''; if (estMovil()) s.cita = ''; void cargarEstadisticas(); return estDetalleArriba(); }
    if (accion === 'tema') return estAbrirTema(valor);
    if (accion === 'cerrar-tema' || accion === 'cerrar-palabra') return estCerrarDetalle();
    if (accion === 'palabra' || accion === 'ver-tema'){
      // Desde una ficha se va a otra palabra: lo escrito era para la anterior.
      if (b.dataset.zona === 'ficha' && !s.sumar) s.escrito = '';
      if (accion === 'palabra') estElegirPalabra(valor, b.dataset.texto); else { s.vista = 'temas'; estAbrirTema(valor); }
      // Lo pulsado ya no está: ni en la ficha de otra palabra ni en otra pantalla.
      if (!b.isConnected && !b.closest('.est-sug[data-est="palabra"]')) document.getElementById('est-detalle-titulo')?.focus({ preventScroll: true });
      return;
    }
    if (accion === 'comparar') return estComparar();
    if (accion === 'comparar-medios') return estCompararMedios();
    if (accion === 'salir-comparar') return estSalirDeComparar();
    if (accion === 'quitar-medio') return estCambiarComparados(s.comparados.filter(d => d !== valor));
    if (accion === 'por-comunidad') return estVerPorComunidad(valor);
    if (accion === 'salir-comunidades') return estSalirDeComunidades();
    if (accion === 'ver-palabra') return estVerPalabra(valor, b.dataset.texto);
    if (accion === 'no-comparar') return estNoComparar();
    if (accion === 'quitar-palabra') return estQuitarPalabra(valor);
    if (accion === 'reintentar-fichero'){ valor.split(' ').forEach(n => { EST_FICHEROS.get(n)?.controller?.abort(); EST_FICHEROS.delete(n); }); return pintarEstadisticas(); }
    if (accion === 'mas'){
      s.abiertos.has(valor) ? s.abiertos.delete(valor) : s.abiertos.add(valor);
      pintarEstadisticas();
      if (valor === 'titulares-palabra'){
        const fila = p.querySelectorAll('.est-titulares li')[EST_TITULARES_MOVIL]?.firstElementChild;
        if (s.abiertos.has(valor) && fila){
          if (!fila.href) fila.tabIndex = -1;
          fila.focus();
        } else p.querySelector('[data-est="mas"][data-valor="titulares-palabra"]')?.focus();
      }
    }
  });
  // Escape cierra primero la hoja del móvil, no el panel entero.
  p.addEventListener('keydown', e => {
    if (e.key === 'Escape' && e.target.closest('.est-hoja')){ e.preventDefault(); e.stopPropagation(); return estVolverTotal(); }
    if (estTeclaPalabras(e) || estTeclaAnadir(e)) return;
    const barra = e.target.closest('.est-barras button'), paso = { ArrowLeft: -1, ArrowRight: 1, Home: -99, End: 99 }[e.key];
    if (!barra || !paso) return;
    e.preventDefault();
    const todas = [...barra.parentElement.querySelectorAll('button:not(:disabled)')];
    todas[Math.min(todas.length - 1, Math.max(0, todas.indexOf(barra) + paso))].focus();
  });
  // El gesto de atrás de Android cierra la hoja sin pasar por Escape.
  p.addEventListener('cancel', e => { e.preventDefault(); estVolverTotal(); }, true);
  // Texto de cada casilla, al pasar por ella: ponerlo en todas serían miles.
  p.addEventListener('mouseover', e => {
    const c = e.target.closest('.est-tira .est-c');
    if (!c || c.title) return;
    if (c.dataset.valor){ c.title = estTextoCita(estCita(c.closest('button').dataset.valor), estSemanas().indexOf(c.dataset.valor)); return; }
    const i = estVentana()[0] + [...c.parentElement.children].indexOf(c);
    c.title = estTexto(estDatos(estDominiosDe(c.closest('[data-valor]').dataset.valor))[i], i);
  });
  p.addEventListener('change', e => {
    if (e.target.id === 'est-anadir-medio') return estAnadirMedio(e.target);
    if (e.target.id !== 'est-ambito') return;
    s.destino = null; s.ambito = e.target.value; s.sel = ''; pintarEstadisticas();
  });
  for (const tipo of ['pointerdown', 'focusout']) p.addEventListener(tipo, estDejarAnadir);
  // La lista de completar y los temas pesan: solo al ir a escribir.
  p.addEventListener('focusin', e => {
    if (e.target.id !== 'est-buscar-palabra' || s.escribe) return;
    s.escribe = true; pintarEstadisticas();
  });
  p.addEventListener('input', e => {
    if (e.target.id === 'est-buscar-palabra'){ s.escrito = e.target.value; p.querySelector('.est-linea')?.scrollTo(0, 0); return pintarEstadisticas(); }
    if (e.target.id !== 'est-buscar-medio') return;
    s.destino = null; s.consulta = e.target.value; s.abiertos.delete('busqueda'); pintarEstadisticas();
  });
  matchMedia('(max-width:760px)').addEventListener('change', pintarEstadisticas);
  // El detalle fijo empieza bajo la cabecera, mida lo que mida.
  new ResizeObserver(([{ target: barra }]) => {
    p.style.setProperty('--est-barra', `${Math.ceil(barra.offsetHeight)}px`);
    p.style.setProperty('--est-cab', barra.style.getPropertyValue('--cab-h') || '0px');
  }).observe(document.getElementById('barra-sup'));
  // El panel tapa el feed: escribir otra búsqueda vuelve a él sin mover el foco.
  document.getElementById('buscar').addEventListener('input', e => {
    if (s.abierto && !/(?:^|\s)(?:estadisticas|stats):/i.test(e.target.value)) cerrarEstadisticas(false);
  });
  document.getElementById('buscar').addEventListener('keydown', e => {
    if (e.key === 'Enter' && ordenEstadisticas(e.target.value)) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (SUG_STATE.open && SUG_STATE.items[SUG_STATE.sel]?.kind === 'estadisticas') aplicarSugerencia(SUG_STATE.sel);
      else consumirOrdenEstadisticas();
    }
  }, true);
}
