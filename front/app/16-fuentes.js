/* ═══════════════════════════════════════════════════════════════
   FUENTES DE UN MODO (#417): árbol de grupos y medios con casillas.
   crearArbolFuentes(contenedor, modelo, alCambiar) pinta el árbol de un
   modelo { grupos, overrides, regla } y no guarda nada: avisa de cada
   cambio con { dominio, valor } ('' = sin excepción) o { grupo, incluido }
   y quien lo usa lo escribe (el editor en el modo; el asistente, en su
   borrador). El orden se fija al crearlo y los cambios se pintan en su
   sitio, sin reordenar ni mover el foco. Las filas se crean al desplegar.
   ═══════════════════════════════════════════════════════════════ */
const FUENTES_FUERA = '\u0000fuera';   // «Fuera del catálogo»: agrupación visual, no un grupo
const FUENTES_GENERALES = '\u0000generales';   // categorías de un solo grupo con su nombre

// Orden de una sesión: primero los grupos donde el modo tiene algo y luego
// el resto bajo su categoría. Dentro de cada grupo, lo configurado primero.
function ordenFuentes(medios, modelo){
  const porGrupo = new Map();
  medios.forEach(m => {
    const id = m.fuera ? FUENTES_FUERA : m.grupo;
    if (!porGrupo.has(id)) porGrupo.set(id, []);
    porGrupo.get(id).push(m);
  });
  const ov = modelo?.overrides || {};
  const enModo = id => (modelo?.grupos || []).includes(id) || porGrupo.get(id).some(m => ov[m.dominio]);
  const { buckets, supers } = bucketPorSuper(
    ordenarGruposPorIdioma([...porGrupo.keys()].filter(id => id !== FUENTES_FUERA)), g => g);
  const base = supers.flatMap(s => buckets.get(s));
  const activos = id => porGrupo.get(id).filter(m => medioActivoEnModo(m, modelo)).length;
  const grupo = id => ({ id, medios: porGrupo.get(id).slice().sort((a, b) =>
    Number(!ov[a.dominio]) - Number(!ov[b.dominio])
    || (a.medio || a.dominio).localeCompare(b.medio || b.dominio)) });
  const propios = base.filter(enModo)
    .sort((a, b) => activos(b) - activos(a) || base.indexOf(a) - base.indexOf(b));
  if (porGrupo.has(FUENTES_FUERA)) propios.push(FUENTES_FUERA);
  const secciones = propios.length ? [{ id: '', grupos: propios.map(grupo) }] : [];
  const generales = { id: FUENTES_GENERALES, grupos: [] };
  supers.forEach(s => {
    const resto = buckets.get(s).filter(id => !enModo(id));
    if (!resto.length) return;
    // «Deportes» dentro de DEPORTES repetiría el título: van juntas en «Generales».
    if (buckets.get(s).length === 1 && buckets.get(s)[0] === s){
      if (!generales.grupos.length) secciones.push(generales);
      generales.grupos.push(grupo(s));
    } else secciones.push({ id: s, grupos: resto.map(grupo) });
  });
  return secciones;
}
// Fila «Fuentes ›» de la página del modo. Cuenta con el mismo criterio que
// las cabeceras del árbol: dominios de la lista (catálogo y fuera de él) que
// son fuentes del modo, un destacado una vez y los bloqueados fuera.
function resumenFuentes(modo){
  const medios = mediosDelPanel(modo), ov = Object.values(modo?.overrides || {});
  const n = medios.filter(m => medioActivoEnModo(m, modo)).length;
  const bloqueados = ov.filter(v => v === 'ignore').length, destacados = ov.filter(v => v === 'first').length;
  const extra = [bloqueados && t('fuNBloqueados', { n: bloqueados }), destacados && t('fuNDestacados', { n: destacados })]
    .filter(Boolean);
  const regla = normalizarRegla(modo?.regla);
  if (regla?.fuentes === 'todas') return { seleccion: [t('fuTodosLosMedios'), ...extra].join(' · '), cuenta: '', aviso: false };
  if (!n) return { seleccion: t(regla ? 'fuSinFuentes' : 'fuNinguno'), cuenta: extra.join(' · '), aviso: !!regla };
  const grupos = (modo.grupos || []).map(g => {
    const sin = medios.filter(m => !m.fuera && m.grupo === g && !medioActivoEnModo(m, modo)).length;
    return sin ? t('fuGrupoSin', { X: g, n: sin }) : g;
  });
  const sueltos = medios.filter(m => overrideIncluye(getOverride(m.dominio, modo)) && !medioPorDefecto(m, modo))
    .map(m => m.medio || m.dominio).sort((a, b) => a.localeCompare(b));
  return { seleccion: [...grupos, ...sueltos].join(' · '), cuenta: [t('fuNMedios', { n }), ...extra].join(' · '), aviso: false };
}
// Bajo su categoría, «Regional · Galicia» se lee «Galicia».
function etiquetaGrupoFuentes(id, seccion){
  if (id === FUENTES_FUERA) return t('cfgMediosOtros');
  return (seccion && id.startsWith(seccion + ' · ') ? id.slice(seccion.length + 3) : id) || seccion;
}
function fuGrupoDe(m){ return m.fuera ? FUENTES_FUERA : m.grupo; }
function fuCoincide(m, q){
  return normalize([m.medio, m.dominio, m.fuera ? t('cfgMediosOtros') : m.grupo].join(' ')).includes(q);
}

function crearArbolFuentes(contenedor, modelo, alCambiar){
  const a = { contenedor, modelo, alCambiar, q: '', menu: null };
  // Los manejadores se ponen una vez por contenedor y usan su árbol vigente.
  contenedor._fuentes = a;
  if (!contenedor._fuentesCableado){
    contenedor._fuentesCableado = true;
    fuCablear(contenedor);
  }
  fuConstruir(a);
  return {
    actualizar: m => fuActualizar(a, m),
    buscar: q => fuBuscar(a, q),
    mostrar: d => fuMostrar(a, d),
  };
}
// Fija el orden. Si se vuelve a ordenar porque llega el catálogo tras abrir,
// se conservan las filas transitorias, lo abierto (a mano y en la búsqueda)
// y el foco, en la cabecera o en la fila donde estuviera.
function fuConstruir(a){
  const n = a.medios && fuNodo(a, document.activeElement);
  const antes = a.medios && {
    medios: [...a.medios.values()].map(r => r.m),
    grupos: new Map([...a.grupos.values()].map(g => [g.id, g])),
    foco: n?.tipo === 'cab' ? { g: n.g.id } : n?.d ? { d: n.d } : null,
  };
  a.menu = null;
  a.secciones = [];
  a.grupos = new Map();
  a.medios = new Map();
  a.nodos = new Map();   // elemento → qué representa (cabecera, fila, menú, acción)
  a.conCatalogo = MEDIOS_UNICOS.length > 0;
  a.contenedor.replaceChildren();
  const medios = mediosDelPanel(a.modelo);
  if (antes){
    const hay = new Set(medios.map(m => m.dominio));
    antes.medios.forEach(m => { if (!hay.has(m.dominio)) medios.push(m); });
  }
  ordenFuentes(medios, a.modelo).forEach(s => {
    const sec = fuSeccion(a, s.id);
    s.grupos.forEach(g => fuGrupo(a, sec, g.id, g.medios));
  });
  if (antes) a.grupos.forEach(g => { g.abiertoMano = !!antes.grupos.get(g.id)?.abiertoMano; });
  fuFiltrar(a, true);
  if (antes) a.grupos.forEach(g => {
    const previo = antes.grupos.get(g.id);
    if (a.q && previo?.coincide?.size) g.abiertoBusqueda = previo.abiertoBusqueda;
  });
  fuVista(a);
  if (antes?.foco?.g && a.grupos.has(antes.foco.g)) a.grupos.get(antes.foco.g).cab.focus();
  else if (antes?.foco?.d) fuMostrar(a, antes.foco.d);
}
function fuCrear(tag, clase){
  const el = document.createElement(tag);
  if (clase) el.className = clase;
  return el;
}
function fuSeccion(a, id){
  const el = fuCrear('section', 'fu-seccion'), tit = fuCrear('h3', 'fu-seccion-tit');
  el.append(tit);
  const sec = { id, el, tit, grupos: [] };
  // «En este modo» va siempre primero; una categoría nueva, al final.
  if (id === ''){ a.contenedor.prepend(el); a.secciones.unshift(sec); }
  else { a.contenedor.append(el); a.secciones.push(sec); }
  return sec;
}
function fuGrupo(a, sec, id, medios){
  const el = fuCrear('div', 'fu-grupo'), cab = fuCrear('button', 'fu-cab'), cuerpo = fuCrear('div', 'fu-cuerpo'),
    nombre = fuCrear('span', 'fu-cab-nombre'), n = fuCrear('span', 'fu-cab-n');
  cab.type = 'button';
  cab.append(nombre, n);
  cuerpo.hidden = true;
  el.append(cab, cuerpo);
  sec.el.append(el);
  const g = { id, sec, el, cab, nombre, n, cuerpo, medios: [], abiertoMano: false, abiertoBusqueda: false,
    coincide: null, pintado: false, todo: null };
  a.nodos.set(cab, { tipo: 'cab', g });
  a.grupos.set(id, g);
  sec.grupos.push(g);
  medios.forEach(m => { g.medios.push(m.dominio); a.medios.set(m.dominio, { m, g, fila: null }); });
  return g;
}
// Grupo de la sesión para un id; uno nuevo va al final de su categoría.
function fuGrupoPara(a, id){
  if (a.grupos.has(id)) return a.grupos.get(id);
  const sid = id === FUENTES_FUERA ? '' : superGrupo(id);
  const sec = a.secciones.find(s => s.id === sid)
    || (sid === id && a.secciones.find(s => s.id === FUENTES_GENERALES))
    || fuSeccion(a, sid === id ? FUENTES_GENERALES : sid);
  return fuGrupo(a, sec, id, []);
}
// Un medio que aparece durante la sesión va al final de su grupo.
function fuAnadirMedio(a, m){
  const g = fuGrupoPara(a, fuGrupoDe(m));
  const r = { m, g, fila: null };
  g.medios.push(m.dominio);
  a.medios.set(m.dominio, r);
  if (g.pintado) fuCrearFila(a, r);
}
function fuPintarCuerpo(a, g){
  g.pintado = true;
  if (g.id !== FUENTES_FUERA){
    const el = fuCrear('label', 'fu-fila fu-todo'), casilla = fuCrear('input', 'fu-casilla'),
      texto = fuCrear('span', 'fu-nombre');
    casilla.type = 'checkbox';
    el.append(casilla, texto);
    g.cuerpo.append(el);
    g.todo = { el, casilla, texto };
    a.nodos.set(el, { tipo: 'todo', g });
  }
  g.medios.forEach(d => fuCrearFila(a, a.medios.get(d)));
}
function fuCrearFila(a, r){
  const el = fuCrear('div', 'fu-fila'), lbl = fuCrear('label', 'fu-medio'), casilla = fuCrear('input', 'fu-casilla'),
    nombre = fuCrear('span', 'fu-nombre'), dominio = fuCrear('span', 'fu-dominio'),
    etiqueta = fuCrear('span', 'fu-etiqueta'), menu = fuCrear('details', 'fu-menu'),
    summary = fuCrear('summary'), panel = fuCrear('div', 'fu-menu-panel'),
    destacar = fuCrear('button'), bloquear = fuCrear('button');
  casilla.type = 'checkbox';
  destacar.type = bloquear.type = 'button';
  summary.innerHTML = ico('ellipsis');
  lbl.append(casilla, nombre, dominio, etiqueta);
  panel.append(destacar, bloquear);
  menu.append(summary, panel);
  el.append(lbl, menu);
  r.g.cuerpo.append(el);
  r.fila = { el, casilla, nombre, dominio, etiqueta, menu, summary, destacar, bloquear };
  const d = r.m.dominio;
  a.nodos.set(el, { tipo: 'medio', d });
  a.nodos.set(summary, { tipo: 'menu', d });
  a.nodos.set(destacar, { tipo: 'accion', d, boton: destacar });
  a.nodos.set(bloquear, { tipo: 'accion', d, boton: bloquear });
}

function fuAbierto(a, g){ return a.q ? g.abiertoBusqueda : g.abiertoMano; }
// Pone casillas, etiquetas, contadores y textos al día sin crear ni quitar
// nada (salvo las filas de un grupo que se abre por primera vez).
function fuVista(a){
  const modelo = a.modelo, todas = normalizarRegla(modelo?.regla)?.fuentes === 'todas';
  a.secciones.forEach(sec => {
    sec.tit.textContent = sec.id === '' ? t('fuEnEsteModo') : sec.id === FUENTES_GENERALES ? t('fuGenerales') : sec.id;
  });
  a.grupos.forEach(g => {
    const medios = g.medios.map(d => a.medios.get(d).m);
    const activos = medios.filter(m => medioActivoEnModo(m, modelo)).length;
    const entero = g.id !== FUENTES_FUERA && (modelo?.grupos || []).includes(g.id);
    const abierto = fuAbierto(a, g);
    if (abierto && !g.pintado) fuPintarCuerpo(a, g);
    g.nombre.textContent = etiquetaGrupoFuentes(g.id, g.sec.id);
    g.n.textContent = activos + '/' + medios.length + (entero && !todas ? ' · ' + t('fuGrupoEntero') : '');
    g.cab.setAttribute('aria-expanded', String(abierto));
    g.cuerpo.hidden = !abierto;
    if (g.todo){
      g.todo.el.hidden = todas;   // con «todas» los grupos no cuentan, pero se conservan
      g.todo.casilla.checked = entero;
      g.todo.texto.textContent = t('fuTodoGrupo');
    }
    g.medios.forEach(d => { const r = a.medios.get(d); if (r.fila) fuFila(a, r); });
  });
}
function fuFila(a, r){
  const { m, fila } = r;
  const estado = getOverride(m.dominio, a.modelo);
  const nombre = m.medio || m.dominio;
  fila.casilla.checked = medioActivoEnModo(m, a.modelo);
  fila.nombre.textContent = nombre;
  fila.dominio.textContent = nombre === m.dominio ? '' : m.dominio;
  fila.etiqueta.textContent = estado === 'ignore' ? t('fuBloqueado') : estado === 'first' ? '★' : '';
  if (estado === 'first'){
    fila.etiqueta.setAttribute('role', 'img');
    fila.etiqueta.setAttribute('aria-label', t('fuDestacado'));
    fila.etiqueta.title = t('fuDestacado');
  } else {
    fila.etiqueta.removeAttribute('role');
    fila.etiqueta.removeAttribute('aria-label');
    fila.etiqueta.title = '';
  }
  fila.el.classList.toggle('fu-bloqueado', estado === 'ignore');
  fila.destacar.value = estado === 'first' ? 'quitarDestacado' : 'destacar';
  fila.destacar.textContent = t(estado === 'first' ? 'fuQuitarDestacado' : 'fuDestacar');
  fila.bloquear.value = estado === 'ignore' ? 'desbloquear' : 'bloquear';
  fila.bloquear.textContent = t(estado === 'ignore' ? 'fuDesbloquear' : 'fuBloquear');
  fila.summary.setAttribute('aria-label', t('fuOpciones', { X: nombre }));
  fila.el.hidden = !!(a.q && r.g.coincide && !r.g.coincide.has(m.dominio));
}

// Filtra sobre los datos (nombre, dominio y grupo), abre los grupos con
// coincidencias y devuelve cuántos medios quedan a la vista.
function fuBuscar(a, texto){
  const q = normalize(String(texto || '').trim());
  const nueva = q !== a.q;
  a.q = q;
  return fuFiltrar(a, nueva);
}
// Aplica la búsqueda vigente; con datos nuevos (nueva = false) se respeta lo
// que se abrió o cerró a mano durante la búsqueda.
function fuFiltrar(a, nueva){
  const q = a.q;
  let n = 0;
  a.grupos.forEach(g => {
    const antes = g.coincide;
    g.coincide = q ? new Set(g.medios.filter(d => fuCoincide(a.medios.get(d).m, q))) : null;
    if (q && (nueva || !antes?.size)) g.abiertoBusqueda = g.coincide.size > 0;
    g.el.hidden = !g.medios.length || (!!q && !g.coincide.size);
    n += q ? g.coincide.size : g.medios.length;
  });
  a.secciones.forEach(sec => { sec.el.hidden = sec.grupos.every(g => g.el.hidden); });
  fuVista(a);
  return n;
}
function fuAlternar(a, g){
  const abrir = !fuAbierto(a, g);
  if (a.q) g.abiertoBusqueda = abrir;
  else g.abiertoMano = abrir;
  fuVista(a);
}
// Datos nuevos (sincronización, importar, idioma, capas): el modelo puede ser
// otro objeto. Se conservan orden, grupos abiertos, búsqueda y filas que ya
// no tengan excepción (un dominio fuera del catálogo sigue hasta salir).
function fuActualizar(a, modelo){
  a.modelo = modelo;
  if (!a.conCatalogo && MEDIOS_UNICOS.length){ fuConstruir(a); return; }
  let foco = null;
  mediosDelPanel(modelo).forEach(m => {
    const r = a.medios.get(m.dominio);
    if (!r){ fuAnadirMedio(a, m); return; }
    r.m = m;
    if (fuGrupoDe(m) !== r.g.id && fuMover(a, r)) foco = m.dominio;
  });
  fuFiltrar(a, false);
  if (foco) fuMostrar(a, foco);
}
// Un dominio de «Fuera del catálogo» que llega al catálogo (capas) pasa al
// final de su grupo, para que lo cuente su cabecera. Devuelve si tenía el foco.
function fuMover(a, r){
  const d = r.m.dominio, foco = !!r.fila?.el.contains(document.activeElement);
  if (a.menu === d) fuCerrarMenu(a, false);
  r.g.medios = r.g.medios.filter(x => x !== d);
  r.g = fuGrupoPara(a, fuGrupoDe(r.m));
  r.g.medios.push(d);
  if (r.fila && r.g.pintado) r.g.cuerpo.append(r.fila.el);
  else if (r.fila){ r.fila.el.remove(); r.fila = null; }
  return foco;
}
function fuMostrar(a, dominio){
  const r = a.medios.get(dominio);
  if (!r) return;
  if (a.q) r.g.abiertoBusqueda = true;
  else r.g.abiertoMano = true;
  fuVista(a);
  r.fila.casilla.focus();
}
function fuAplicar(a, dominio, accion){
  const r = a.medios.get(dominio);
  const estado = getOverride(dominio, a.modelo);
  const valor = transicionMedio(estado, accion, medioPorDefecto(r.m, a.modelo));
  if (valor !== estado) a.alCambiar({ dominio, valor });
  fuVista(a);
}
function fuNodo(a, el){
  for (let n = el; n && n !== a.contenedor; n = n.parentNode){
    if (a.nodos.has(n)) return a.nodos.get(n);
  }
  return null;
}
function fuCerrarMenu(a, foco){
  const r = a.menu && a.medios.get(a.menu);
  a.menu = null;
  if (!r?.fila) return;
  r.fila.menu.open = false;
  if (foco) r.fila.summary.focus();
}
// Menú ⋯ como el de la cabecera (#cab-menu): uno abierto a la vez; se cierra
// al elegir, con Escape (sin cerrar Ajustes), al salir el foco o al pulsar fuera.
function fuCablear(cont){
  const arbol = () => cont._fuentes;
  cont.addEventListener('click', e => {
    const a = arbol(), n = fuNodo(a, e.target);
    if (!n) return;
    if (n.tipo === 'cab') fuAlternar(a, n.g);
    else if (n.tipo === 'menu'){
      const abierto = a.medios.get(n.d).fila.menu.open;   // el clic lo alterna después
      if (a.menu !== n.d) fuCerrarMenu(a, false);
      a.menu = abierto ? null : n.d;
    } else if (n.tipo === 'accion'){
      fuAplicar(a, n.d, n.boton.value);
      a.menu = n.d;
      fuCerrarMenu(a, true);
    }
  });
  cont.addEventListener('change', e => {
    const a = arbol(), n = fuNodo(a, e.target);
    if (n?.tipo === 'todo'){
      a.alCambiar({ grupo: n.g.id, incluido: e.target.checked });
      fuVista(a);
    } else if (n?.tipo === 'medio') fuAplicar(a, n.d, e.target.checked ? 'marcar' : 'desmarcar');
  });
  cont.addEventListener('keydown', e => {
    const a = arbol(), r = a.menu && a.medios.get(a.menu);
    if (e.key !== 'Escape' || !r?.fila.menu.open || !r.fila.menu.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();   // el Escape global cerraría Ajustes
    fuCerrarMenu(a, true);
  });
  cont.addEventListener('focusout', e => {
    const a = arbol(), r = a.menu && a.medios.get(a.menu);
    if (r?.fila.menu.open && !r.fila.menu.contains(e.relatedTarget)) fuCerrarMenu(a, false);
  });
  document.addEventListener('pointerdown', e => {
    const a = arbol(), r = a.menu && a.medios.get(a.menu);
    if (r?.fila.menu.open && !r.fila.menu.contains(e.target)) fuCerrarMenu(a, false);
  });
}
