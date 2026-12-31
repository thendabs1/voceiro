/* Pantalla «Palabras» de Estadísticas: buscar cuánto sale una palabra en los
   titulares y comparar hasta tres. La lógica está en 14-estadisticas-buscador.js;
   la lista de noticias, en 14-estadisticas-noticias.js. */
const EST_COMPARAR_MAX = 3, EST_MEDIOS_TRAMO = 3, EST_JUNTAS_MAX = 6, EST_TITULARES_MOVIL = 5;
// Las sugerencias al entrar: dos filas a 1255 px. El índice trae más.
const EST_SUGERENCIAS_ENTRADA = 12;
const estPalabras = () => EST_FICHEROS.get('palabras.json')?.datos;
const estTrozoIndice = n => `palabras-b-${String(n).padStart(3, '0')}.json`;
const estTrozoTitulares = clave => `palabras-t-${String(estTrozo(clave, estPalabras().trozos.titulares)).padStart(3, '0')}.json`;
// Una cifra va en la lista solo si es de la misma noche que el periodo que la rotula.
const estMismaNoche = datos => !!datos?.generado && datos.generado === estPalabras().generado;
const estSaber = k => estBuscar(k, estPalabras(), n => EST_FICHEROS.get(estTrozoIndice(n)));
// Los de una palabra: si uno viene mal, las demás siguen.
function estFicherosDe(k){
  if (!k) return [];
  const { trozos, clave, ficha } = estSaber(k);
  return [...trozos.map(estTrozoIndice), ...(ficha ? [estTrozoTitulares(clave)] : [])];
}
// Las elegidas; con el detalle al lado y sin elegir ninguna, la primera sugerencia.
function estElegidas(){
  const { palabras } = ESTADISTICAS, [primera] = estPalabras()?.sugerencias || [];
  return palabras.length ? palabras : estMovil() || !primera ? [] : [{ k: primera[0], t: primera[1] }];
}
// La que enseña sus expresiones en la lista. Al abrir una de ellas sigue siendo
// la misma: si no, las demás desaparecerían. En móvil, la última abierta. La que se
// enseña sin haberla elegido no las lleva.
function estPalabraMadre(){
  const { madre, palabras: [una, otra] } = ESTADISTICAS;
  if (!una || otra) return !una && estMovil() ? madre : null;
  return madre && estSaber(madre.k).ficha?.x?.some(([k]) => k === una.k) ? madre : una;
}
// La lista de completar pesa: solo al ir a escribir. Los trozos, al elegir.
function estFicherosPalabras(){
  const s = ESTADISTICAS, ficheros = ['palabras.json'], elegidas = estPalabras() ? estElegidas() : [];
  if (s.escribe) ficheros.push('palabras-lista.json', estFicheroTemas());
  const madre = estPalabras() && estPalabraMadre();
  for (const { k } of madre ? [...elegidas, madre] : elegidas) ficheros.push(...estSaber(k).trozos.map(estTrozoIndice));
  const sola = elegidas.length === 1 && estSaber(elegidas[0].k);
  if (sola?.ficha) ficheros.push(estTrozoTitulares(sola.clave));
  return [...new Set(ficheros)];
}
const estCuenta = (n, uno, varios) => n === 1 ? t(uno) : t(varios, { n: estNumero(n) });
const estCuentaTitulares = n => estCuenta(n, 'estUnTitular', 'estNTitulares');
const estEntre = ([a, b]) => `${estFecha(a)} – ${estFecha(b)}`;

// ── Lista ──────────────────────────────────────────────────────────────────
function estFilaPalabra({ k, t: texto, n, tema, dentro }){
  const tipo = t(tema ? 'estTema' : k.includes(' ') ? 'estExpresion' : 'estPalabra');
  const abierta = !tema && estElegidas().some(x => x.k === k);
  // La que no trae cifra la tiene en su ficha, si está abierta.
  if (abierta && n == null){ const { ficha, trozo } = estSaber(k); if (estMismaNoche(trozo)) n = ficha?.n; }
  // Con sitio, el tipo de las palabras va solo en el texto accesible; el de un tema se ve siempre.
  return `<button type="button" class="est-sug${dentro ? ' est-sug-x' : tema ? ' est-sug-tema' : ''}" ${tema ? `data-est="ver-tema" data-valor="${escapeHtml(tema.id)}"` : `data-est="palabra" data-valor="${escapeHtml(k)}" data-texto="${escapeHtml(texto)}"${abierta ? ' aria-current="true"' : ''}`}>
    <b>${escapeHtml(tema ? estNombreTema(tema) : texto)}</b> <small${tema || estMovil() ? '' : ' class="sr-only"'}>${escapeHtml(tipo)}</small> ${n || tema ? `<span class="sr-only">${escapeHtml(estCuentaTitulares(tema ? tema.titulares : n))}</span><span aria-hidden="true">${estNumero(tema ? tema.titulares : n)}</span>` : ''}</button>`;
}
// Las filas y, aparte, las expresiones de la palabra abierta, una sola vez. Si no está
// en la lista (se abrió desde otra ficha), va delante; con algo escrito no se añade.
function estConExpresiones(filas, escrito){
  const madre = estPalabraMadre(), { ficha, trozo } = madre ? estSaber(madre.k) : {}, x = ficha?.x, vale = estMismaNoche(trozo);
  if (!madre) return { filas, suyas: [] };
  const todas = (x || []).map(([k, texto, n]) => ({ k, t: texto, n: vale ? n : null, dentro: true }));
  const sobran = estContenidas([...todas, ...filas].filter(f => f.k && f.n != null));
  const suyas = todas.filter(e => !sobran.has(e.k)), i = filas.findIndex(f => f.k === madre.k);
  const quedan = filas.filter((f, j) => j === i || escrito && !j || !sobran.has(f.k) && !suyas.some(e => e.k === f.k));
  if (i < 0) return escrito ? { filas, suyas: [] } : { filas: [madre, ...quedan], suyas };
  return { filas: quedan, suyas };
}
function estListaPalabras(){
  const s = ESTADISTICAS, p = estPalabras(), titulo = x => `<h2 id="est-vista-titulo" tabindex="-1">${escapeHtml(x)}</h2>`;
  const franja = html => `<div class="est-franja">${html}</div>`;
  if (EST_FICHEROS.get('palabras.json')?.error) return titulo(t('estPalabras')) + franja(estReintentar('palabras.json', 'estErrorPalabras'));
  if (!p) return titulo(t('estPalabras')) + franja(`<p class="est-nota">${escapeHtml(t(p === null ? 'estSinPalabras' : 'estCargando'))}</p>`);
  const lista = EST_FICHEROS.get('palabras-lista.json'), temas = EST_FICHEROS.get(estFicheroTemas()), escrito = !!estClave(s.escrito);
  const vale = estMismaNoche(lista?.datos);
  const filas = escrito ? estSugerir(s.escrito, lista?.datos?.palabras, temas?.datos?.temas).map(x => x.tema || vale ? x : { ...x, n: null }) : p.sugerencias.slice(0, EST_SUGERENCIAS_ENTRADA).map(([k, texto, n]) => ({ k, t: texto, n }));
  const fallan = escrito ? [['palabras-lista.json', lista], [estFicheroTemas(), temas]].filter(([, f]) => f?.error).map(([n]) => n) : [];
  const aviso = s.sumar ? `<p class="est-aviso">${escapeHtml(t('estCompararCon', { palabra: estElegidas().map(x => x.t).join(', ') }))} ${estBoton('no-comparar', t('estCancelar'))}</p>` : '';
  const estado = fallan.length ? estReintentar(fallan.join(' '), 'estErrorSugerencias') : escrito && [lista, temas].some(f => !f || f.controller && f.datos === undefined) ? `<p class="est-nota">${escapeHtml(t('estCargando'))}</p>` : '';
  // En móvil, una lista, con las expresiones bajo su palabra. Con sitio, las palabras en
  // línea y las expresiones detrás de todas, que es donde se ven.
  const madre = estPalabraMadre(), movil = estMovil(), { filas: ver, suyas } = estConDatos(() => estConExpresiones(filas, escrito), estFicherosDe(madre?.k)), pon = l => l.map(estFilaPalabra).join('');
  const palabras = movil ? pon(ver.flatMap(f => f.k && f.k === madre?.k ? [f, ...suyas] : [f]))
    : `<div class="est-linea">${pon(ver)}</div>${suyas.length ? `<div class="est-linea est-suyas" role="group" aria-label="${escapeHtml(madre.t)}">${pon(suyas)}</div>` : ''}`;
  const rotulos = [`${t('estTitulares')}: ${estEntre(p.periodo)}`];
  if (s.vista === 'palabras') rotulos.push(t('estPrensaEspana'));
  if (escrito) rotulos.push(`${t('estTemas')}: ${temas?.datos === null ? t('estSinTemas').toLowerCase() : estDiaCorto()}`);
  return `${movil ? aviso : ''}${titulo(t(escrito ? 'estCoincidencias' : 'estSugerencias'))}
    <p class="est-nota est-orden">${escapeHtml(rotulos.map(x => x.replaceAll(' ', '\u00a0')).join('\u00a0· '))}</p>
    ${franja((movil ? '' : aviso) + palabras + estado)}`;
}
// Con muchas coincidencias, la línea se desplaza. Al rehacerla sigue donde estaba, con
// la del foco a la vista o, si no está en ella, la elegida.
function estLineaALaVista(linea, antes, foco = ''){
  if (!linea) return;
  linea.scrollTop = antes;
  const elegida = foco && [...linea.querySelectorAll('.est-sug')].find(e => estClaveFoco(e) === foco) || linea.querySelector('[aria-current]');
  if (!elegida) return;
  const arriba = elegida.offsetTop - linea.offsetTop, abajo = arriba + elegida.offsetHeight - linea.clientHeight;
  if (linea.scrollTop > arriba) linea.scrollTop = arriba; else if (linea.scrollTop < abajo) linea.scrollTop = abajo;
}

// Los días que aún pueden cambiar. Si el trozo es de otra noche no se sabe cuáles son.
function estPuntosDe({ ficha, trozo }){
  const { provisional_desde: desde } = estPalabras(), puntos = estPuntos(ficha, trozo);
  return desde && estMismaNoche(trozo) ? puntos.map(p => ({ ...p, provisional: p.mil != null && p.fecha >= desde })) : puntos;
}

// ── Curva ──────────────────────────────────────────────────────────────────
// Un día sin dato corta el trazo y se ve a rayas; uno provisional lleva un punto
// hueco, con su rótulo debajo. Con varias, escala común, cada
// trazo distinto y su nombre al final.
function estCurva(series){
  const dias = series[0].puntos, max = Math.max(...series.flatMap(x => x.puntos.map(p => p.mil || 0))) || 1, varias = series.length > 1;
  const x = i => (i + .5) / dias.length * 100, y = mil => 100 - mil / max * 100;
  const trazo = puntos => puntos.map((p, i) => p.mil == null ? '' : `${puntos[i - 1]?.mil == null ? 'M' : 'L'}${x(i).toFixed(2)} ${y(p.mil).toFixed(2)}${puntos[i - 1]?.mil == null && puntos[i + 1]?.mil == null ? 'h.01' : ''}`).join('');
  const valor = p => p.mil == null ? t('estSinDatos').toLowerCase() : estPorMil(p.mil), prov = p => p.provisional ? [t('estRevisable')] : [], dia = i => dias[i].fecha === ESTADISTICAS.fecha;
  const texto = i => `${estFecha(dias[i].fecha, true)}: ${series.map(s => [varias ? `${s.nombre} ${valor(s.puntos[i])}` : valor(s.puntos[i]), ...(varias || s.puntos[i].n == null ? [] : [estCuentaTitulares(s.puntos[i].n)]), ...prov(s.puntos[i])].join(varias ? ', ' : ' · ')).join(' · ')}`;
  // Los nombres que caerían uno encima de otro se separan.
  const nombres = varias ? series.map((s, i) => ({ s, i, y: y(s.puntos.findLast(p => p.mil != null)?.mil || 0) })).sort((a, b) => a.y - b.y) : [];
  nombres.forEach((n, i) => { n.y = Math.max(n.y, i ? nombres[i - 1].y + 17 : 7); });
  for (let i = nombres.length - 1, tope = 92; i >= 0; i--){ nombres[i].y = Math.min(nombres[i].y, tope); tope = nombres[i].y - 17; }
  const textos = dias.map((_, i) => texto(i));
  const sinEstado = series.filter(s => !estMismaNoche(s.trozo));
  const nota = sinEstado.length ? (sinEstado.length < series.length ? sinEstado.map(s => s.nombre).join(', ') + ' · ' : '') + t('estProvisionalDesconocido') : '';
  const huecos = (s, i) => {
    const d = s.puntos.map((p, j) => p.provisional ? `M${x(j).toFixed(2)} ${y(p.mil).toFixed(2)}h.01` : '').join('');
    return d && `<path class="est-t${i} est-aro" d="${d}"/><path class="est-aro-c" d="${d}"/>`;
  };
  return `${estTitulo('estPorMil', estEntre([dias[0].fecha, dias.at(-1).fecha]), estPorMil(max))}
    <div class="est-curva${varias ? ' est-varias' : ''}" role="img" aria-label="${escapeHtml(`${t('estPorMil')}. ${textos.join('; ')}${nota ? '. ' + nota : ''}`)}">
      <div class="est-curva-dias">${dias.map((p, i) => `<span class="${series.every(s => s.puntos[i].mil == null) ? 'sin-leer' : ''}${dia(i) ? ' est-hoy' : ''}" title="${escapeHtml(textos[i])}"></span>`).join('')}</div>
      <div class="est-curva-trazos"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${series.map((s, i) => `<path class="est-t${i}" d="${trazo(s.puntos)}"/>${huecos(s, i)}`).join('')}</svg></div>
      ${nombres.map(({ s, i, y: alto }) => `<span class="est-curva-n est-t${i}" style="top:${alto.toFixed(1)}%">${escapeHtml(s.nombre)}</span>`).join('')}</div>${series.some(s => s.puntos.some(p => p.provisional)) ? `<p class="est-curva-prov${varias ? ' est-varias' : ''}" aria-hidden="true"><i></i> ${escapeHtml(t('estRevisable'))}</p>` : ''}${nota ? `<p class="est-nota">${escapeHtml(nota)}</p>` : ''}`;
}

// ── Detalle ────────────────────────────────────────────────────────────────
// Lo que se responde cuando no hay ficha. Un fallo de carga va aparte.
function estSinFicha({ estado, n, trozo }){
  const { minimos } = estPalabras(), dice = {
    pocos: () => [estCuentaTitulares(n), t('estSoloCifra', { n: minimos.palabra })],
    cero: () => [estCuentaTitulares(0)],
    corriente: () => [t('estCorriente')], numero: () => [t('estNumeroCorto')],
    expresion: () => [t('estExpresionSin'), t('estExpresionMenos', { n: minimos.expresion })],
    'sin-dato': () => [t('estSinDatos')], cargando: () => [t('estCargando')],
  }[estado]();
  return [dice[0], [dice[1], trozo && estEntre(trozo.periodo)].filter(Boolean).join(' · ')];
}
const estChips = (clave, lista) => lista?.length ? `<h3>${escapeHtml(t(clave))}</h3><div class="est-chips">${lista.map(([k, texto, n]) => `<button type="button" data-est="palabra" data-zona="ficha" data-valor="${escapeHtml(k)}" data-texto="${escapeHtml(texto)}">${escapeHtml(texto)}${n ? ` <small>${estNumero(n)}</small>` : ''}</button>`).join('')}</div>` : '';
function estMediosDePalabra(ficha, trozo){
  const todos = estMediosPalabra(ficha, trozo), abierto = ESTADISTICAS.abiertos.has('medios-palabra'), larga = todos.length > EST_MEDIOS_TRAMO;
  const ver = abierto || !larga ? todos : todos.slice(0, EST_MEDIOS_TRAMO), max = Math.max(...todos.map(x => x.mil || 0)) || 1;
  return `<table class="est-tabla est-propias"><thead><tr><th scope="col">${escapeHtml(t('estPorMedio'))}</th><td></td><th scope="col">${escapeHtml(t('estMil'))}</th><th scope="col">${escapeHtml(t('estTitulares'))}</th></tr></thead><tbody>
    ${ver.map(x => `<tr><th scope="row">${escapeHtml(estNombre(x.d))}</th><td aria-hidden="true">${x.mil == null ? '' : `<i style="width:${x.mil / max * 100}%"></i>`}</td><td>${x.mil == null ? '—' : estPorMil(x.mil)}</td><td>${estNumero(x.n)}</td></tr>`).join('')}</tbody></table>
    ${larga ? estVerTodos('medios-palabra', todos.length, 'estVerMedios') : ''}${ver.some(x => x.mil == null) ? `<p class="est-nota">${escapeHtml(t('estPocosMedio', { n: estNumero(EST_MINIMO_MEDIO) }))}</p>` : ''}`;
}
// Los titulares llegan en otro fichero. Si es de otra noche valen igual, pero no
// se cuentan contra el total de esta.
function estTitularesFicha({ clave, ficha, trozo }){
  const nombre = estTrozoTitulares(clave), f = EST_FICHEROS.get(nombre), lista = f?.datos && estTitularesPalabra(clave, f.datos);
  const titulo = extra => `<h3>${escapeHtml([t('estTitulares'), extra].filter(Boolean).join(' · '))}</h3>`;
  if (f?.error || f?.datos === null || f?.datos && !lista) return titulo() + estReintentar(nombre, 'estErrorTitulares');
  if (!lista) return `${titulo()}<p class="est-nota">${escapeHtml(t('estCargando'))}</p>`;
  const n = estNumero(lista.length), total = estNumero(ficha.n);
  return titulo(f.datos.generado !== trozo.generado ? estEntre(f.datos.periodo) : lista.length >= ficha.n ? total
    : t(lista.length < EST_TITULARES_MAX ? 'estDistintos' : 'estUltimos', { n, total })) + '<div data-noticias></div>'
    + (estMovil() && lista.length > EST_TITULARES_MOVIL ? estVerTodos('titulares-palabra', lista.length) : '');
}
function estCabeceraPalabra(titulo, botones){
  return `<div class="est-det-cab"><h2 id="est-detalle-titulo" tabindex="-1">${escapeHtml(titulo)}</h2><span class="est-det-botones">${botones}
    ${estMovil() ? `<button type="button" class="est-ico" data-est="cerrar-palabra" aria-label="${escapeHtml(t('estVolverTotal'))}" title="${escapeHtml(t('estVolverTotal'))}">${ico('x')}</button>` : ''}</span></div>`;
}
function estFichaPalabra({ k, t: texto }){
  const x = estSaber(k), { ficha, trozo } = x;
  if (x.estado === 'error') return estCabeceraPalabra(texto, '') + estReintentar(x.trozos.map(estTrozoIndice).join(' '), 'estErrorPalabras');
  if (!ficha){
    const [dice, nota] = estSinFicha(x), partes = x.estado === 'expresion' ? k.split(' ').filter(p => !estPalabras().gramaticales.includes(p)) : [];
    return `${estCabeceraPalabra(texto, '')}<p class="est-dice">${escapeHtml(dice)}</p><p class="est-nota">${escapeHtml(nota)}</p>${estChips('estPorSeparado', [...new Set(partes)].map(p => [p, p]))}`;
  }
  const puntos = estPuntosDe(x), dia = puntos.find(p => p.fecha === ESTADISTICAS.fecha);
  const formas = Object.entries(ficha.v || {}).sort((a, b) => b[1] - a[1]);
  // La curva ya dice sus días: el periodo de las cifras, solo si es otro.
  const mismo = [puntos[0]?.fecha, puntos.at(-1)?.fecha].join() === trozo.periodo.join();
  // Con sitio, primero los titulares y al lado los datos. En móvil, tras la curva y solo los primeros.
  const cifras = `
    ${estCifras([[t('estTitulares'), ficha.n], [t('estMedios'), ficha.d.length / 3], [t('estPorMil'), estPorMil(ficha.n / estTotal(trozo) * 1000)]])}
    ${mismo ? '' : `<p class="est-nota">${escapeHtml(estEntre(trozo.periodo))}</p>`}
    ${estCurva([{ nombre: ficha.t, puntos, trozo }])}
    ${dia ? `<p class="est-nota est-curva-pie">${escapeHtml(`${estFecha(dia.fecha, true)}: ${dia.n == null ? t('estSinDatos').toLowerCase() : [estCuentaTitulares(dia.n), estCuenta(dia.medios, 'estUnMedio', 'estNMedios'), dia.mil == null ? '' : `${estPorMil(dia.mil)} ${t('estMil').toLowerCase()}`].filter(Boolean).join(' · ')}`)}</p>` : ''}
`;
  const medios = `<div class="est-bloque">${estMediosDePalabra(ficha, trozo)}</div>`, movil = estMovil();
  const titulares = `<div class="est-titulares${movil && !ESTADISTICAS.abiertos.has('titulares-palabra') ? ' est-cortos' : ''}">${estTitularesFicha(x)}</div>`;
  const juntas = `${estChips('estSaleCon', ficha.j?.slice(0, EST_JUNTAS_MAX))}
    ${formas.length > 1 ? `<p class="est-nota est-formas">${escapeHtml(`${t('estFormas')}: ${formas.map(([forma, n]) => `${forma} ${estNumero(n)}`).join(' · ')}`)}</p>` : ''}`;
  return `${estCabeceraPalabra(ficha.t, estBoton('comparar', t('estComparar')) + estBoton('por-comunidad', t('estPorComunidad')))}<div class="est-ficha">${movil ? cifras + titulares + medios + juntas : `${titulares}<div class="est-datos"><div>${cifras}</div><div>${medios}${juntas}</div></div>`}</div>`;
}
function estComparacion(elegidas){
  const filas = elegidas.map(e => estConDatos(() => {
    const x = estSaber(e.k), { ficha, trozo } = x;
    return { ...e, ...x, ...(ficha && { puntos: estPuntosDe(x), nombre: ficha.t, medios: ficha.d.length / 3, mil: ficha.n / estTotal(trozo) * 1000 }),
      periodo: ficha || ['pocos', 'cero', 'expresion'].includes(x.estado) ? estEntre(trozo.periodo) : '' };
  }, estFicherosDe(e.k)));
  const con = filas.filter(x => x.ficha), puntos = estDiasComunes(con.map(x => x.puntos));
  const periodos = [...new Set(filas.map(x => x.periodo).filter(Boolean))], fallan = filas.filter(x => x.estado === 'error').flatMap(x => x.trozos.map(estTrozoIndice));
  const muestra = i => `<svg class="est-muestra" viewBox="0 0 26 8" aria-hidden="true"><path class="est-t${i}" d="M1 4h24"/></svg>`;
  return `${estCabeceraPalabra(t('estComparar'), elegidas.length < EST_COMPARAR_MAX ? estBoton('comparar', t('estAnadir')) : '')}
    <div class="est-ficha">${puntos[0]?.length || fallan.length ? '<div>' : ''}${puntos[0]?.length ? estCurva(con.map((x, i) => ({ nombre: x.nombre, puntos: puntos[i], trozo: x.trozo }))) : ''}
    ${fallan.length ? estReintentar(fallan.join(' '), 'estErrorPalabras') : ''}${puntos[0]?.length || fallan.length ? '</div>' : ''}
    <div class="est-datos"><table class="est-tabla est-comparadas"><thead><tr><th scope="col">${escapeHtml(periodos.length === 1 ? periodos[0] : t('estPalabra'))}</th><th scope="col">${escapeHtml(t('estTitulares'))}</th><th scope="col">${escapeHtml(t('estMedios'))}</th><th scope="col">${escapeHtml(t('estMil'))}</th><td></td></tr></thead><tbody>
    ${filas.map(x => {
      const nombre = x.nombre || x.t, i = con.indexOf(x);
      return `<tr><th scope="row">${i < 0 ? '' : muestra(i)}${escapeHtml(nombre)}${x.periodo && periodos.length > 1 ? `<small>${escapeHtml(x.periodo)}</small>` : ''}</th>${x.ficha
        ? `<td>${estNumero(x.ficha.n)}</td><td>${estNumero(x.medios)}</td><td>${estPorMil(x.mil)}</td>`
        : `<td colspan="3">${escapeHtml(x.estado === 'error' ? '—' : estSinFicha(x)[0])}</td>`}<td><button type="button" class="est-ico" data-est="quitar-palabra" data-valor="${escapeHtml(x.k)}" aria-label="${escapeHtml(t('estQuitar', { palabra: nombre }))}" title="${escapeHtml(t('estQuitar', { palabra: nombre }))}">${ico('x')}</button></td></tr>`;
    }).join('')}</tbody></table></div></div>`;
}
function estPantallaPalabras(){
  const s = ESTADISTICAS;
  // Dos formas de la misma son una sola elegida: se sabe al llegar su trozo.
  if (estPalabras() && s.palabras.length > 1){
    const vistas = new Set();
    s.palabras = s.palabras.filter(({ k }) => { const { clave } = estSaber(k); return !clave || !vistas.has(clave) && vistas.add(clave); });
  }
  const elegidas = estPalabras() && !(s.sumar && estMovil()) ? estElegidas() : [];
  return { lista: estListaPalabras(), detalle: !elegidas.length ? '' : elegidas.length > 1 ? estComparacion(elegidas) : estConDatos(() => estFichaPalabra(elegidas[0]), estFicherosDe(elegidas[0].k)) };
}

// ── Acciones ───────────────────────────────────────────────────────────────
function estElegirPalabra(k, texto){
  if (ESTADISTICAS.vista === 'comunidades'){ ESTADISTICAS.palabras = [{ k, t: texto }]; return estPorOtraPalabra(); }
  const s = ESTADISTICAS, antes = s.sumar ? estElegidas().filter(x => x.k !== k) : [];
  estAbrirDetalle(() => { s.madre = estPalabraMadre(); s.palabras = [...antes, { k, t: texto }].slice(-EST_COMPARAR_MAX); s.sumar = false; s.abiertos.delete('medios-palabra'); s.abiertos.delete('titulares-palabra'); });
}
function estIrABuscar(){
  const caja = document.getElementById('est-buscar-palabra');
  estEncajar();
  caja?.focus({ preventScroll: true }); caja?.select();
}
function estComparar(){
  const s = ESTADISTICAS;
  s.palabras = estElegidas(); s.sumar = true; pintarEstadisticas(); estIrABuscar();
}
function estNoComparar(){
  ESTADISTICAS.sumar = false; pintarEstadisticas();
  document.getElementById('est-detalle-titulo')?.focus({ preventScroll: true });
}
function estQuitarPalabra(k){
  const s = ESTADISTICAS;
  s.palabras = s.palabras.filter(x => x.k !== k); estRenovar(); pintarEstadisticas(); estDetalleArriba();
  document.getElementById('est-detalle-titulo')?.focus({ preventScroll: true });
}
// Con las flechas se va de la caja a la lista y se recorre; Intro en la caja abre
// la primera, que es siempre lo escrito.
function estTeclaPalabras(e){
  const s = ESTADISTICAS, caja = e.target.closest('#est-buscar-palabra'), fila = e.target.closest('.est-sug');
  if (!caja && !fila) return false;
  const filas = [...document.querySelectorAll('.est-lista .est-sug')], i = filas.indexOf(fila);
  if (e.key === 'ArrowDown' || e.key === 'ArrowRight' && fila) filas[Math.min(i + 1, filas.length - 1)]?.focus();
  else if (['ArrowUp', 'ArrowLeft'].includes(e.key) && fila) (filas[i - 1] || document.getElementById('est-buscar-palabra')).focus();
  else if (e.key === 'Enter' && caja){ if (estClave(s.escrito)) filas[0]?.click(); }
  else if (e.key === 'Escape' && fila) document.getElementById('est-buscar-palabra').focus();
  else if (e.key === 'Escape' && s.sumar) estNoComparar();
  else if (e.key === 'Escape' && s.escrito){ s.escrito = ''; pintarEstadisticas(); }
  else return false;
  e.preventDefault(); e.stopPropagation();
  return true;
}
