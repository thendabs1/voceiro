import es from './es.js?v=35a1b5978b';
import gl from './gl.js?v=35a1b5978b';
import ca from './ca.js?v=35a1b5978b';
import en from './en.js?v=35a1b5978b';
import eu from './eu.js?v=35a1b5978b';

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
