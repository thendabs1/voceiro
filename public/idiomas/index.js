import es from './es.js?v=6e7c764490';
import gl from './gl.js?v=6e7c764490';
import ca from './ca.js?v=6e7c764490';
import en from './en.js?v=6e7c764490';
import eu from './eu.js?v=6e7c764490';

export const I18N = { es, gl, ca, en, eu };
// Solo los idiomas propios: «__proto__» o «constructor» también dan algo en
// I18N[x], e Intl lanza RangeError con ellos.
export const idiomaValido = c => typeof c === 'string' && Object.hasOwn(I18N, c);

export function traducir(lang, key, vars){
  const dict = idiomaValido(lang) ? I18N[lang] : I18N.es;
  let s = dict[key] != null ? dict[key] : (I18N.es[key] != null ? I18N.es[key] : key);
  if (vars) for (const k in vars) s = s.replace(new RegExp('\\{' + k + '\\}', 'g'), vars[k]);
  return s;
}
