/* Lista de noticias del panel de Estadísticas. Recibe titulares ya descargados
   `{d, t, u, h, f}` (dominio, titular, enlace, hora y, si hace falta, día) y no
   sabe de dónde salen. Los pone por tramos según se baja: un tema llega a miles. */
const EST_NOTICIAS_TRAMO = 40;
function estEnlace(url){
  try { return /^https?:$/.test(new URL(url).protocol) ? url : ''; } catch { return ''; }
}
function estNoticia({ d, t: titular, u, h, f }){
  const enlace = estEnlace(u), datos = [estNombre(d), f && estFecha(f), h].filter(Boolean).join(' · ');
  const texto = `${escapeHtml(titular)}<small>${escapeHtml(datos)}</small>`;
  return `<li>${enlace ? `<a href="${escapeHtml(enlace)}" target="_blank" rel="noopener">${texto}</a>` : `<span>${texto}</span>`}</li>`;
}
function estMontarNoticias(el, titulares){
  if (el.estTitulares === titulares) return;
  el.estTitulares = titulares;
  el.innerHTML = '<ul class="est-noticias"></ul><button type="button" class="est-mas"></button>';
  // Las filas se preparan todas (una mala falla aquí, no a media lista) y se ponen por tramos.
  const [lista, boton] = el.children, filas = titulares.map(estNoticia);
  let puestos = 0;
  // Sirve igual si se desplaza el detalle (escritorio) o la página (móvil).
  const margen = '0px 0px 400px', vigia = new IntersectionObserver(entradas => {
    if (!boton.isConnected) vigia.disconnect();
    else if (entradas.at(-1).isIntersecting) mas();
  }, { rootMargin: margen, scrollMargin: margen });
  function mas(){
    const desde = puestos, conFoco = document.activeElement === boton;
    puestos = Math.min(desde + EST_NOTICIAS_TRAMO, titulares.length);
    lista.insertAdjacentHTML('beforeend', filas.slice(desde, puestos).join(''));
    boton.hidden = puestos >= titulares.length;
    boton.textContent = t('estVerMas', { n: estNumero(puestos), total: estNumero(titulares.length) });
    // Volver a observarlo avisa otra vez si el tramo no ha llenado la vista.
    vigia.disconnect();
    if (!boton.hidden) vigia.observe(boton);
    // Lo nuevo queda antes del botón: el foco va a la primera noticia nueva.
    if (conFoco){
      const fila = lista.children[desde].firstElementChild;
      if (!fila.href) fila.tabIndex = -1;
      fila.focus();
    }
  }
  boton.addEventListener('click', mas);
  mas();
}
