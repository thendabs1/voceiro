/* ── Super-grupos (prefijo antes de " · ") ── */
function superGrupo(grupo){
  if (!grupo) return 'Otros';
  const i = grupo.indexOf(' · ');
  return i > 0 ? grupo.slice(0, i) : grupo;
}

const ORDEN_SUPER = [
  'Nacional',
  'Deportes', 'Economía', 'Tecnología', 'Ciencia', 'Cultura',
  'Regional',
  'Instituciones', 'Federaciones', 'Clubes',
  'Internacional',      // ← al final
];

function ordenSuper(s){
  const i = ORDEN_SUPER.indexOf(s);
  return i >= 0 ? i : 999;
}

// Bucketea `items` por super-grupo usando `keyFn(item)` como clave.
// Devuelve { buckets: Map<super, items[]>, supers: string[] ordenados }.
function bucketPorSuper(items, keyFn){
  const buckets = new Map();
  items.forEach(it => {
    const s = superGrupo(keyFn(it));
    if (!buckets.has(s)) buckets.set(s, []);
    buckets.get(s).push(it);
  });
  const supers = [...buckets.keys()]
    .sort((a, b) => ordenSuper(a) - ordenSuper(b) || a.localeCompare(b));
  return { buckets, supers };
}


/* ═══════════════════════════════════════════════════════════════
   GRUPOS, LISTAS Y MEDIOS (panel config)
   ═══════════════════════════════════════════════════════════════ */
function ordenarGruposPorIdioma(grupos){
  const target = (ACCES && ACCES.lang) || 'es';
  const stats = {};
  MEDIOS_UNICOS.forEach(m => {
    if (!stats[m.grupo]) stats[m.grupo] = { total: 0, matches: 0 };
    stats[m.grupo].total++;
    if (m.lang === target) stats[m.grupo].matches++;
  });
  return grupos.slice().sort((a, b) => {
    const sa = stats[a] || { total: 0, matches: 0 };
    const sb = stats[b] || { total: 0, matches: 0 };
    if (sa.matches !== sb.matches) return sb.matches - sa.matches;
    const ra = sa.total ? sa.matches / sa.total : 0;
    const rb = sb.total ? sb.matches / sb.total : 0;
    if (ra !== rb) return rb - ra;
    return a.localeCompare(b);
  });
}
function reconstruirSelectores(){
  const grupos = ordenarGruposPorIdioma([...new Set(MEDIOS_UNICOS.map(m => m.grupo))]);
  const { buckets, supers } = bucketPorSuper(grupos, g => g);

  const poblar = (sel, labelTodo) => {
    const prev = sel.value;

    // ── Limpieza TOTAL: options + optgroups ──
    sel.innerHTML = '';
    sel.appendChild(new Option(labelTodo, ''));

    supers.forEach(s => {
      const enCat = buckets.get(s);

      // Si la categoría tiene un único grupo que se llama igual
      // (Nacional, Deportes, Economía…), la mostramos como opción
      // top-level. Sin optgroup redundante → sin "Deportes / Deportes".
      if (enCat.length === 1 && enCat[0] === s){
        sel.appendChild(new Option(s, s));
        return;
      }

      const og = document.createElement('optgroup');
      og.label = s;
      enCat.forEach(g => og.appendChild(new Option(g, g)));
      sel.appendChild(og);
    });

    if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
  };

  poblar($('#grupo'), t('fltGrupo'));
}
// Medios del modo que se edita en Ajustes (página Fuentes, 16-fuentes.js).
function medioActivoEnModo(m, modo){
  const estado = getOverride(m.dominio, modo);
  if (estado === 'ignore') return false;
  // Con «todas» entra cualquier medio no bloqueado (shared/busqueda/reglas.js).
  return overrideIncluye(estado) || medioPorDefecto(m, modo);
}
// Un medio «entra por defecto» si el modo usa todas las fuentes o tiene su
// grupo entero; entonces no necesita excepción para estar marcado.
function medioPorDefecto(m, modo){
  return normalizarRegla(modo?.regla)?.fuentes === 'todas'
    || (!m.fuera && (modo?.grupos || []).includes(m.grupo));
}
// Página Fuentes: excepción que deja cada acción sobre un medio ('' = ninguna).
// Repetir una acción no cambia nada: marcar lo marcado no añade un `include`.
function transicionMedio(estado, accion, porDefecto){
  estado = estado || '';
  const marcado = estado === 'ignore' ? false : overrideIncluye(estado) || porDefecto;
  if (accion === 'marcar') return marcado ? estado : porDefecto ? '' : 'include';
  if (accion === 'desmarcar') return marcado ? (porDefecto ? 'ignore' : '') : estado;
  if (accion === 'destacar') return 'first';
  if (accion === 'quitarDestacado') return estado !== 'first' ? estado : porDefecto ? '' : 'include';
  if (accion === 'bloquear') return 'ignore';
  if (accion === 'desbloquear') return estado === 'ignore' ? '' : estado;
  return estado;
}
// Los dominios añadidos a mano se editan junto al catálogo («Fuera del catálogo»).
function mediosDelPanel(modo){
  const conocidos = new Set(MEDIOS_UNICOS.map(m => m.dominio));
  const extras = Object.keys((modo && modo.overrides) || {}).filter(d => !conocidos.has(d))
    .map(d => ({ dominio: d, medio: d, grupo: t('cfgMediosOtros'), fuera: true }));
  return [...MEDIOS_UNICOS, ...extras];
}

function actualizarAddBar(visibles){
  const bar   = $('#filtro-medio-add');
  const label = $('#filtro-medio-add-label');
  if (!bar || !label) return;

  const raw = $('#filtro-medio').value.trim();
  const dom = normalizarDominioInput(raw);

  // Solo ofrecemos añadir si:
  //  - hay texto
  //  - parece un dominio válido
  //  - no hay ningún medio visible
  //  - ese dominio no está ya como override
  const esValido = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(dom);
  const modo     = modoEnPanel();
  const yaEsta   = !!(modo && modo.overrides && modo.overrides[dom]);

  const enCatalogo = MEDIOS_UNICOS.some(m => m.dominio === dom);
  if (!raw || !esValido || visibles > 0 || yaEsta || enCatalogo){
    bar.hidden = true;
    return;
  }

  label.innerHTML = t('cfgMedioAddLabel', { X: '<code>' + escapeHtml(dom) + '</code>' });
  bar.hidden = false;
}
