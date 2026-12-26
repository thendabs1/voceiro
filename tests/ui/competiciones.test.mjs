// Lo que enseña Voceiro (bloques y orden, en 14-calendario.js) sale del catálogo único.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPETICIONES } from '../../shared/consultas/competiciones.js';

test('los bloques y las marcas llevan las mismas competiciones, todas del catálogo', () => {
  const fuente = readFileSync(new URL('../../front/app/14-calendario.js', import.meta.url), 'utf8');
  const leer = n => runInNewContext(fuente.match(new RegExp(`const ${n} = ([\\s\\S]*?);\\n`))[1].replace(/^/, '(') + ')');
  const bloques = Object.values(leer('CAL_DEPORTES')).flat(), marcas = [...leer('CAL_PRIORIDAD')];
  assert.deepEqual([...bloques].sort(), [...marcas].sort());
  assert.deepEqual(marcas.filter(c => !Object.hasOwn(COMPETICIONES, c)), []);
});
