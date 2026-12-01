// DOM mínimo para probar componentes que crean sus nodos con createElement
// y delegan los eventos en su contenedor. No interpreta HTML ni selectores:
// solo árbol, atributos, foco y eventos que burbujean hasta document.
export function crearDocumento(){
  const doc = { activeElement: null, oyentes: {} };
  class Nodo {
    constructor(tag){
      Object.assign(this, { tagName: tag.toUpperCase(), children: [], parentNode: null, oyentes: {},
        atributos: new Map(), _texto: '', className: '', hidden: false, checked: false, open: false,
        value: '', type: '', title: '', innerHTML: '' });
    }
    get textContent(){ return this.children.length ? this.children.map(c => c.textContent).join('') : this._texto; }
    set textContent(v){ this.replaceChildren(); this._texto = String(v); }
    get classList(){
      const el = this, clases = () => new Set(el.className.split(/\s+/).filter(Boolean));
      return {
        contains: c => clases().has(c),
        toggle(c, forzar){
          const s = clases(), si = forzar ?? !s.has(c);
          if (si) s.add(c); else s.delete(c);
          el.className = [...s].join(' ');
          return si;
        },
      };
    }
    setAttribute(k, v){ this.atributos.set(k, String(v)); }
    getAttribute(k){ return this.atributos.has(k) ? this.atributos.get(k) : null; }
    removeAttribute(k){ this.atributos.delete(k); }
    append(...nodos){ nodos.forEach(n => { n.remove(); n.parentNode = this; this.children.push(n); }); }
    prepend(...nodos){ nodos.reverse().forEach(n => { n.remove(); n.parentNode = this; this.children.unshift(n); }); }
    remove(){
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter(c => c !== this);
      this.parentNode = null;
    }
    replaceChildren(...nodos){
      this.children.forEach(c => { c.parentNode = null; });
      this.children = [];
      this.append(...nodos);
    }
    contains(n){ for (; n; n = n.parentNode) if (n === this) return true; return false; }
    addEventListener(tipo, fn){ (this.oyentes[tipo] ||= []).push(fn); }
    focus(){ doc.activeElement = this; }
    // Para las pruebas: descendientes con una clase, en orden del documento.
    todos(clase){
      return this.children.flatMap(c => [...(c.classList.contains(clase) ? [c] : []), ...c.todos(clase)]);
    }
    // Visible si ni él ni ningún antepasado está oculto.
    get visible(){ for (let n = this; n; n = n.parentNode) if (n.hidden) return false; return true; }
  }
  doc.createElement = tag => new Nodo(tag);
  doc.addEventListener = (tipo, fn) => { (doc.oyentes[tipo] ||= []).push(fn); };
  // Dispara un evento que burbujea por los antepasados y acaba en document.
  doc.disparar = (target, tipo, extra = {}) => {
    let parado = false;
    const ev = { type: tipo, target, defaultPrevented: false, ...extra,
      preventDefault(){ this.defaultPrevented = true; }, stopPropagation(){ parado = true; } };
    for (let n = target; n && !parado; n = n.parentNode) (n.oyentes[tipo] || []).forEach(fn => fn(ev));
    if (!parado) (doc.oyentes[tipo] || []).forEach(fn => fn(ev));
    return ev;
  };
  // Lo que hace el navegador al pulsar una casilla o el summary de un details.
  doc.pulsarCasilla = casilla => { casilla.checked = !casilla.checked; doc.disparar(casilla, 'change'); };
  doc.pulsarSummary = summary => { doc.disparar(summary, 'click'); summary.parentNode.open = !summary.parentNode.open; };
  return doc;
}
