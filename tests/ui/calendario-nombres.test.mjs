import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nombresSesion, nombresEvento, enMinusculas, LUGARES, clave } from '../../shared/calendario/nombres.js';

test('sesiones: los alias de cada fuente dan el mismo nombre en los cinco idiomas; lo desconocido, nada', () => {
  assert.deepEqual(nombresSesion('Sprint Q'), nombresSesion('SS'));
  assert.deepEqual(nombresSesion('Race'), nombresSesion('RAC2'));
  assert.equal(nombresSesion('SPR').es, 'Sprint');
  assert.equal(nombresSesion('FP1').ca, 'Lliures 1');
  // F2 y F3: las dos carreras; sus variantes numeradas («Feature Race 1») llegan tal cual.
  assert.equal(nombresSesion('Feature Race').es, 'Carrera principal');
  assert.equal(nombresSesion('Sprint Race').gl, 'Carreira sprint');
  assert.equal(nombresSesion('Feature Race 1'), null);
  for (const tipo of ['FP1', 'PR', 'Q1', 'WUP', 'Qualifying', 'Race', 'Practice', 'Sprint Race', 'Feature Race']) assert.deepEqual(Object.keys(nombresSesion(tipo)), ['es', 'gl', 'ca', 'eu', 'en']);
  for (const tipo of ['MEDIA', 'race', '', null, 'toString']) assert.equal(nombresSesion(tipo), null);
});

test('mayúsculas: solo se rebaja lo que llega todo en mayúsculas', () => {
  assert.equal(enMinusculas('RIO DE JANEIRO'), 'Rio de Janeiro');
  assert.equal(enMinusculas('BEIJING'), 'Beijing');
  assert.equal(enMinusculas('Basel, Switzerland'), 'Basel, Switzerland');
  assert.equal(enMinusculas('F1'), 'F1');
});

test('GP: sin patrocinio ni mayúsculas; con traducción si el lugar está en la tabla', () => {
  assert.deepEqual(nombresEvento({ und: 'ZZTEST GRAND PRIX OF THE ZZLAND ' }), { und: 'Grand Prix of Zzland' });
  assert.deepEqual(nombresEvento({ und: 'Zzcity Grand Prix' }), { und: 'Zzcity Grand Prix' });
  for (const [k, nombres] of Object.entries(LUGARES)){
    assert.equal(k, clave(k), `clave normalizada: ${k}`);
    assert.deepEqual(Object.keys(nombres).sort(), ['ca', 'en', 'es', 'eu', 'gl'], k);
  }
});

test('nombres reales: GP de MotoGP y F1 (también con patrocinio de ESPN) y rallies; un rally local no se toca', () => {
  const es = x => nombresEvento({ und: x })?.es;
  assert.equal(es('PETRONAS GRAND PRIX OF MALAYSIA '), 'GP de Malasia');
  assert.equal(es('ESTRELLA GALICIA 0,0 GRAND PRIX OF SPAIN '), 'GP de España');
  assert.equal(es('Mexico City Grand Prix'), 'GP de Ciudad de México');
  assert.equal(es('Heineken Dutch Grand Prix'), 'GP de los Países Bajos');
  assert.equal(es('FORUM8 Rally Japan'), 'Rally de Japón');
  assert.equal(es('Safari Rally Kenya'), 'Rally Safari de Kenia');
  assert.equal(nombresEvento({ und: 'MOTUL GRAND PRIX OF VALENCIA' }).ca, 'GP de València');
  assert.equal(nombresEvento({ es: 'Rally de Ourense' }), null);
});

test('resultados de MotoGP: «GRAND PRIX DE FRANCE» y San Marino abreviado dan el nombre del calendario', () => {
  assert.equal(nombresEvento({ und: 'GRAND PRIX DE FRANCE' })?.es, 'GP de Francia');
  assert.deepEqual(nombresEvento({ und: 'GRAND PRIX OF SAN MARINO' }),
    nombresEvento({ und: 'GRAND PRIX OF SAN MARINO AND THE RIMINI RIVIERA' }));
  // «DE» con un lugar desconocido o dentro de otro título no se toca.
  assert.equal(nombresEvento({ und: 'Grand Prix de Zzland' }), null);
  assert.equal(nombresEvento({ und: 'Exposición: Grand Prix de France' }), null);
  assert.equal(nombresEvento({ und: 'Cartel del Grand Prix de Barcelona' }), null);
});

test('tenis: se quita la ciudad repetida solo si coincide con el lugar', () => {
  assert.deepEqual(nombresEvento({ und: 'Toray Pan Pacific Open Tennis - Tokyo, JPN' }, ['TOKYO']), { und: 'Toray Pan Pacific Open Tennis' });
  assert.deepEqual(nombresEvento({ und: 'Río Ladies Open by MundoTênis Tours  - Rio De Janeiro, BRA' }, ['RIO DE JANEIRO']),
    { und: 'Río Ladies Open by MundoTênis Tours' });
  assert.equal(nombresEvento({ und: 'Copa Coca-Cola - Fase final' }, ['Madrid']), null);
  assert.equal(nombresEvento({ es: 'Concierto de otoño' }, ['Vigo']), null);
  assert.equal(nombresEvento(null), null);
});
