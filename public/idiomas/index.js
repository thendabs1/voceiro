import es from './es.js?v=5f4c300c7a';
import gl from './gl.js?v=5f4c300c7a';
import ca from './ca.js?v=5f4c300c7a';
import en from './en.js?v=5f4c300c7a';
import eu from './eu.js?v=5f4c300c7a';

export const I18N = { es, gl, ca, en, eu };

export function traducir(lang, key, vars){
  const dict = I18N[lang] || I18N.es;
  let s = dict[key] != null ? dict[key] : (I18N.es[key] != null ? I18N.es[key] : key);
  if (vars) for (const k in vars) s = s.replace(new RegExp('\\{' + k + '\\}', 'g'), vars[k]);
  return s;
}
