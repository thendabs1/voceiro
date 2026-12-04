// Borrador en memoria: ni los pasos ni la prueba escriben modos o ajustes.
// La única escritura se hace al confirmar la selección en el último paso.
let ASISTENTE_MODO = null;
// Árbol del paso Fuentes (16-fuentes.js) mientras se está en ese paso; al
// volver a él empieza de nuevo. Su contenedor es siempre el mismo nodo,
// para no repetir sus manejadores cada vez que se rehace el formulario.
let ASISTENTE_ARBOL = null;
let _asArbolCont = null;

function abrirAsistenteModo(){
  ajGuardarTemas();
  ASISTENTE_MODO = {
    paso: 0, tipo: 'medios', fuentes: 'elegidas', grupos: [], overrides: {},
    textoTemas: '', nombre: '',
  };
  ASISTENTE_ARBOL = null;
  ajEmpujar('asistente');
}
function pasosAsistente(){
  return ASISTENTE_MODO?.tipo === 'temas'
    ? ['intencion', 'fuentes', 'temas', 'resumen'] : ['intencion', 'fuentes', 'resumen'];
}
function modoAsistente(){
  const b = ASISTENTE_MODO;
  return {
    nombre: b.nombre.trim(), grupos: b.fuentes === 'todas' ? [] : [...b.grupos],
    palabras: b.tipo === 'temas' ? parseLista(b.textoTemas) : [],
    overrides: { ...b.overrides }, regla: { v: 1, fuentes: b.fuentes },
  };
}
function errorAsistente(paso){
  const m = modoAsistente();
  if (paso === 'fuentes' && m.regla.fuentes === 'elegidas'
      && !m.grupos.length && !Object.values(m.overrides).some(overrideIncluye)) return t('asSinFuentes');
  if (paso === 'temas' || paso === 'resumen'){
    if (ASISTENTE_MODO.tipo === 'temas'){
      const validas = new Set(compilarTemas(m.palabras).map(x => x.etiqueta));
      const invalidas = m.palabras.filter(x => !validas.has(x) || tokenizeQuery(x).some(tk => tk.prefix));
      if (!m.palabras.length || invalidas.length)
        return t('asTemasInvalidos', { X: invalidas.join(' · ') });
    }
  }
  if (paso === 'resumen' && !m.nombre) return t('asNombreFalta');
  return '';
}
function avanzarAsistente(delta){
  const b = ASISTENTE_MODO;
  if (!b) return;
  const pasos = pasosAsistente();
  const error = delta > 0 ? errorAsistente(pasos[b.paso]) : '';
  if (error){ $('#as-error').textContent = error; return; }
  b.paso = Math.max(0, Math.min(pasos.length - 1, b.paso + delta));
  pintarAsistenteModo();
  $('#as-paso-titulo').focus();
  $('#panel-ajustes .aj-cuerpo').scrollTop = 0;
}
function pintarAsistenteModo(){
  const b = ASISTENTE_MODO;
  if (!b) return;
  const form = $('#asistente-modo');
  const pasos = pasosAsistente(), paso = pasos[b.paso];
  const mismo = form.dataset.paso === String(b.paso);
  // Datos nuevos en el paso Fuentes: el árbol se pone al día en su sitio, sin
  // perder foco, búsqueda ni grupos abiertos. Un cambio de idioma rehace los
  // textos del paso, pero el árbol sigue siendo el mismo.
  const seguir = paso === 'fuentes' && mismo && ASISTENTE_ARBOL;
  if (seguir && form.dataset.lang === String(ACCES.lang)){ refrescarFuentesAsistente(); return; }
  // Una carga de datos no debe sustituir un campo mientras se escribe.
  if (!seguir && form.contains(document.activeElement) && mismo) return;
  const foco = seguir && document.activeElement;
  const buscar = seguir ? $('#as-buscar').value : '';
  const e = escapeHtml;
  let contenido = '';
  if (paso === 'intencion'){
    contenido = `<p class="aj-hint">${e(t('asIntencionHint'))}</p>`
      + `<div class="aj-radios">${['medios', 'temas'].map(tipo =>
        `<label><input type="radio" name="as-tipo" value="${tipo}"${b.tipo === tipo ? ' checked' : ''}>`
        + `<span>${e(t(tipo === 'medios' ? 'asMedios' : 'asTemas'))}</span></label>`).join('')}</div>`
      + `<details class="as-ayuda"><summary>${e(t('asPortadas'))}</summary>`
      + `<p class="aj-hint">${e(t('asPortadasHint'))}</p>`
      + `<button type="button" data-as="portadas">${e(t('asVerPortadas'))}</button></details>`;
  } else if (paso === 'fuentes'){
    contenido = `<p class="aj-hint">${e(t('asFuentesHint'))}</p>`
      + `<div class="aj-radios">${['elegidas', 'todas'].map(f =>
        `<label><input type="radio" name="as-fuentes" value="${f}"${b.fuentes === f ? ' checked' : ''}>`
        + `<span>${e(t(f === 'todas' ? 'asFuentesTodas' : 'asFuentesElegidas'))}</span></label>`).join('')}</div>`
      + `<div class="fu-buscar"><input id="as-buscar" type="search" value="${e(buscar)}" autocomplete="off"`
      + ` placeholder="${e(t('fuBuscar'))}" aria-label="${e(t('fuBuscar'))}"></div>`
      + `<p id="as-leyenda" class="aj-hint"></p>`
      + `<div id="as-anadir" class="filtro-medio-add" hidden><span id="as-anadir-lbl" class="filtro-medio-add-label"></span>`
      + `<button type="button" class="filtro-medio-add-btn force" data-as-anadir="include">${e(t('cfgMedioAddForce'))}</button>`
      + `<button type="button" class="filtro-medio-add-btn ignore" data-as-anadir="ignore">${e(t('cfgMedioAddIgnore'))}</button>`
      + `<p class="fu-anadir-hint">${e(t('asDominioHint'))}</p></div>`
      + `<p id="as-vacio" class="aj-hint" role="status" hidden>${e(t('cfgMediosVacio'))}</p>`
      + `<p id="as-sin-catalogo" class="aj-hint" hidden>${e(t('asSinCatalogo'))}</p>`
      + `<div id="as-fuentes-sitio"></div>`;
  } else if (paso === 'temas'){
    contenido = `<p class="aj-hint">${e(t('asTemasHint'))}</p>`
      + `<label class="as-campo" for="as-temas">${e(t('cfgPalabras'))}`
      + `<textarea id="as-temas" class="preset-texto" spellcheck="false" placeholder="${e(t('cfgPalabrasPlaceholder'))}">${e(b.textoTemas)}</textarea></label>`
      + `<details class="as-ayuda"><summary>${e(t('cfgPalabrasHint'))}</summary><ul>`
      + t('cfgTemasAyuda').split('\n').map(l => {
        const [ej, txt] = l.split('|');
        return `<li><code>${e(ej)}</code> → ${e(txt || '')}</li>`;
      }).join('') + '</ul></details>';
  } else {
    contenido = `<label class="as-campo" for="as-nombre">${e(t('asNombre'))}`
      + `<input id="as-nombre" maxlength="100" value="${e(b.nombre)}" autocomplete="off" required></label>`
      + `<div id="as-seleccion-resumen" class="aj-pista"></div>`
      + `<p id="as-preview-count" role="status"></p><p class="aj-hint">${e(t('asVistaParcial'))}</p>`
      + `<ul id="as-preview" class="as-preview"></ul>`
      + `<p class="aj-hint">${e(t('asFiltrosVista'))}</p>`;
  }
  const titulos = { intencion: 'asIntencion', fuentes: 'cfgMedios', temas: 'cfgPalabras', resumen: 'asRevisar' };
  form.dataset.paso = String(b.paso);
  form.dataset.lang = String(ACCES.lang);
  form.classList.toggle('as-paso-fuentes', paso === 'fuentes');
  // En Fuentes el árbol es largo: resumen, error y botones quedan al pie.
  form.innerHTML = `<p class="aj-hint">${e(t('asPaso', { n: b.paso + 1, total: pasos.length }))}</p>`
    + `<h3 id="as-paso-titulo" tabindex="-1">${e(t(titulos[paso]))}</h3>`
    + contenido + `<p class="aj-hint">${e(t('asBorrador'))}</p><div class="as-pie">`
    + (paso === 'fuentes' ? '<p id="as-fuentes-resumen" class="as-resumen" role="status">'
      + '<span id="as-resumen-sel"></span> <span id="as-resumen-n"></span></p>' : '')
    + `<p id="as-error" class="as-error" role="alert"></p><div class="as-acciones">`
    + `<button type="button" data-as="cancelar">${e(t('asCancelar'))}</button>`
    + (b.paso ? `<button type="button" data-as="anterior">${e(t('asAnterior'))}</button>` : '')
    + `<button type="submit" class="primary">${e(t(paso === 'resumen' ? 'asGuardar' : 'asSiguiente'))}</button></div></div>`;
  if (paso === 'fuentes') montarFuentesAsistente(seguir, foco);
  else ASISTENTE_ARBOL = null;
  if (paso === 'resumen') pintarPruebaAsistente();
}
// Modelo del árbol: el borrador con su regla. Con «todas» los grupos del
// borrador se conservan (no cuentan); modoAsistente los vacía al guardar.
function modeloFuentesAsistente(){
  const b = ASISTENTE_MODO;
  return { grupos: b.grupos, overrides: b.overrides, regla: { v: 1, fuentes: b.fuentes } };
}
// Pone el árbol en su sitio del formulario recién pintado: uno nuevo al
// entrar en el paso, o el mismo (con su sesión) si solo cambian los textos.
function montarFuentesAsistente(seguir, foco){
  if (!_asArbolCont){
    _asArbolCont = document.createElement('div');
    _asArbolCont.className = 'fu-arbol';
  }
  $('#as-fuentes-sitio').append(_asArbolCont);
  if (!seguir) ASISTENTE_ARBOL = crearArbolFuentes(_asArbolCont, modeloFuentesAsistente(), cambioFuentesAsistente);
  refrescarFuentesAsistente();
  if (foco && _asArbolCont.contains(foco)) foco.focus({ preventScroll: true });
  else if (foco?.id === 'as-buscar') $('#as-buscar').focus({ preventScroll: true });
}
// Cada cambio del árbol se escribe solo en el borrador.
function cambioFuentesAsistente(cambio){
  const b = ASISTENTE_MODO;
  if (!b) return;
  if (cambio.grupo != null){
    b.grupos = b.grupos.filter(g => g !== cambio.grupo);
    if (cambio.incluido) b.grupos.push(cambio.grupo);
  } else if (cambio.valor) b.overrides[cambio.dominio] = cambio.valor;
  else delete b.overrides[cambio.dominio];
  ASISTENTE_ARBOL.actualizar(modeloFuentesAsistente());
  pintarResumenFuentesAsistente();
  $('#as-error').textContent = '';
}
// Datos nuevos, regla cambiada o dominio añadido: todo en su sitio.
function refrescarFuentesAsistente(){
  if (!ASISTENTE_MODO || !ASISTENTE_ARBOL) return;
  ASISTENTE_ARBOL.actualizar(modeloFuentesAsistente());
  $('#as-leyenda').textContent = t(ASISTENTE_MODO.fuentes === 'todas' ? 'fuLeyendaTodas' : 'fuLeyendaElegidas');
  $('#as-sin-catalogo').hidden = MEDIOS_UNICOS.length > 0;
  filtrarFuentesAsistente();
  pintarResumenFuentesAsistente();
}
function filtrarFuentesAsistente(){
  if (!ASISTENTE_MODO || !ASISTENTE_ARBOL) return;
  const texto = $('#as-buscar').value;
  const visibles = ASISTENTE_ARBOL.buscar(texto);
  $('#as-vacio').hidden = visibles > 0 || !MEDIOS_UNICOS.length;
  const dominio = dominioParaAnadirAsistente(texto, visibles);
  $('#as-anadir').hidden = !dominio;
  $('#as-anadir').dataset.dominio = dominio;
  if (dominio) $('#as-anadir-lbl').innerHTML = t('cfgMedioAddLabel', { X: '<code>' + escapeHtml(dominio) + '</code>' });
}
const _asFiltrar = debounce(filtrarFuentesAsistente, 120);
// Como en Fuentes del editor: solo sin coincidencias y con un dominio válido
// que no esté en el catálogo ni tenga ya excepción.
function dominioParaAnadirAsistente(texto, visibles){
  const d = normalizarDominioInput(texto);
  if (visibles > 0 || !/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(d)) return '';
  if (Object.hasOwn(ASISTENTE_MODO.overrides, d) || MEDIOS_UNICOS.some(m => m.dominio === d)) return '';
  return d;
}
// Se añade el dominio que anuncia la barra; si el texto cambió antes de que
// se filtrara (espera de 120 ms), solo se pone al día la barra.
function anadirDominioAsistente(valor){
  if (!ASISTENTE_ARBOL) return;
  const anunciado = $('#as-anadir').dataset.dominio;
  filtrarFuentesAsistente();
  const d = $('#as-anadir').dataset.dominio;
  if (!d || d !== anunciado) return;
  ASISTENTE_MODO.overrides[d] = valor;
  $('#as-buscar').value = '';
  refrescarFuentesAsistente();   // la fila nueva va a «Fuera del catálogo»
  ASISTENTE_ARBOL.mostrar(d);
}
// Mismo resumen que la fila «Fuentes ›» del editor. Mientras no hay fuentes
// se dice en tono neutro: el aviso lo da Siguiente (asSinFuentes).
function pintarResumenFuentesAsistente(){
  const r = resumenFuentes(modeloFuentesAsistente());
  $('#as-resumen-sel').textContent = r.aviso ? t('fuNinguno') : r.seleccion;
  $('#as-resumen-n').textContent = r.cuenta;
}
function pintarPruebaAsistente(){
  const modo = modoAsistente(), regla = compilarRegla(modo), e = escapeHtml;
  const fuentes = modo.regla.fuentes === 'todas' ? t('asResumenTodas')
    : t('asResumenElegidas', { X: [...modo.grupos, ...Object.entries(modo.overrides)
      .filter(([, v]) => overrideIncluye(v)).map(([d]) => d)].join(' · ') });
  const silencios = Object.entries(modo.overrides).filter(([, v]) => v === 'ignore').map(([d]) => d);
  $('#as-seleccion-resumen').innerHTML = `<p>${e(fuentes)}</p>`
    + `<p>${e(modo.palabras.length ? t('asResumenTemas', { X: modo.palabras.join(' / ') }) : t('asSinTemas'))}</p>`
    + (silencios.length ? `<p>${e(t('cfgMedioBloquear'))}: ${e(silencios.join(' · '))}</p>` : '');
  // Solo datos propios ya cargados: nunca se lanza una consulta ni una
  // descarga masiva para probar un borrador. No influye el modo activo.
  const propias = NOTICIAS.filter(n => !(n._capas && _soloDeConsulta(n)));
  const noticias = propias.filter(regla.pasa).sort((a, b) => (b._tsActualidad || 0) - (a._tsActualidad || 0));
  $('#as-preview-count').textContent = t('asVistaPrevia', { n: noticias.length, total: propias.length });
  $('#as-preview').innerHTML = noticias.slice(0, 8).map(n =>
    `<li><strong>${e(n.titular)}</strong><small>${e(n.medio || n.dominio)}</small></li>`).join('')
    || `<li>${e(t('asSinCoincidencias'))}</li>`;
}
function guardarAsistenteModo(){
  if (!ASISTENTE_MODO) return;
  for (const paso of pasosAsistente()){
    const error = errorAsistente(paso);
    if (error){ $('#as-error').textContent = error; return; }
  }
  const modo = normalizarPreset({ ...modoAsistente(), id: 'm-' + crypto.randomUUID() });
  PRESETS.lista.push(modo);
  MODO_EDITADO = modo.id;
  ASISTENTE_MODO = null;
  AJ_PILA[AJ_PILA.length - 1] = 'modo';
  activarModo(modo.id);  // Guarda y recompila con el mismo motor de la prueba.
  ajPintar();
  toast(t('asGuardado', { X: modo.nombre }), 3000);
}
function wireAsistenteModo(){
  $('#btn-asistente-modo').addEventListener('click', abrirAsistenteModo);
  $('#btn-as-modo').addEventListener('click', abrirAsistenteModo);
  const form = $('#asistente-modo');
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    if (!ASISTENTE_MODO) return;
    if (pasosAsistente()[ASISTENTE_MODO.paso] === 'resumen') guardarAsistenteModo();
    else avanzarAsistente(1);
  });
  // Enter en el buscador o en una casilla del árbol no envía el paso (como en
  // el editor). Cabeceras y menú ⋯ son botones: Enter debe seguir abriéndolos.
  form.addEventListener('keydown', ev => {
    if (ev.key !== 'Enter') return;
    if (ev.target.id === 'as-buscar' || (ev.target.type === 'checkbox' && _asArbolCont?.contains(ev.target)))
      ev.preventDefault();
  });
  form.addEventListener('input', ev => {
    const b = ASISTENTE_MODO;
    if (!b) return;
    if (ev.target.id === 'as-temas') b.textoTemas = ev.target.value;
    if (ev.target.id === 'as-nombre') b.nombre = ev.target.value;
    if (ev.target.id === 'as-buscar') _asFiltrar();
    $('#as-error').textContent = '';
  });
  form.addEventListener('change', ev => {
    const b = ASISTENTE_MODO, el = ev.target;
    if (!b) return;
    if (el.name === 'as-tipo'){
      b.tipo = el.value;
      b.fuentes = b.tipo === 'temas' ? 'todas' : 'elegidas';
      // Solo cambia el número de pasos; se conserva el control enfocado.
      form.querySelector('.aj-hint').textContent = t('asPaso', { n: 1, total: pasosAsistente().length });
    }
    if (el.name === 'as-fuentes'){ b.fuentes = el.value; refrescarFuentesAsistente(); }
    $('#as-error').textContent = '';
  });
  form.addEventListener('click', ev => {
    const el = ev.target.closest('button');
    if (!el || !ASISTENTE_MODO) return;
    if (el.dataset.as === 'anterior') avanzarAsistente(-1);
    if (el.dataset.as === 'cancelar'){ ASISTENTE_MODO = null; ajAtras(); }
    if (el.dataset.as === 'portadas'){ ASISTENTE_MODO = null; ajIrSeccion('feed'); }
    if (el.dataset.asAnadir) anadirDominioAsistente(el.dataset.asAnadir);
  });
}
