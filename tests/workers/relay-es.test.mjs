import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { HOSTS, atender, permitido } from '../../workers/cf-relay-es/src/index.js';

const CLAVE = 'clave-de-prueba';
const TS = 1800000000;
const FEED = 'https://www.elprogreso.es/rss/';

function peticion(url, { clave = CLAVE, ts = TS } = {}) {
  const firma = createHmac('sha256', clave).update(`${ts}\n${url}`).digest('hex');
  return new Request(`https://relay.test/?u=${encodeURIComponent(url)}`, { headers: { 'x-ts': String(ts), 'x-firma': firma } });
}
const llamar = (req, pedir, env = { RELAY_ES_CLAVE: CLAVE }) => atender(req, env, pedir, TS * 1000);
const nunca = () => assert.fail('no debía pedir nada');

test('sin firma válida, vigente y con clave puesta no atiende', async () => {
  assert.equal((await llamar(peticion(FEED, { clave: 'otra' }), nunca)).status, 403);
  assert.equal((await llamar(peticion(FEED, { ts: TS - 121 }), nunca)).status, 403);
  assert.equal((await llamar(peticion(FEED), nunca, {})).status, 403);
  assert.equal((await llamar(new Request('https://relay.test/'), nunca)).status, 403);
  // La misma firma que genera la cosecha (tests/fuentes/test_recolector.py): válida, pero el host no está.
  const url = 'https://ejemplo.test/feed?a=1&b=2';
  const req = new Request(`https://relay.test/?u=${encodeURIComponent(url)}`, { headers: { 'x-ts': String(TS), 'x-firma': 'cfc5b5f79a97dd3a2c3ae035272d3a6fe79c57acdee966452d85e6c38a5663f9' } });
  assert.equal((await llamar(req, nunca)).status, 400);
});

test('solo hosts de la lista, por https y sin credenciales ni puerto', () => {
  assert.ok(permitido(FEED));
  for (const url of ['http://www.elprogreso.es/rss/', 'https://u:p@www.elprogreso.es/', 'https://www.elprogreso.es:8443/',
    'https://elprogreso.es.ejemplo.test/', 'no es una url']) assert.ok(!permitido(url), url);
});

test('devuelve la respuesta del medio con su estado y no sigue redirecciones fuera de la lista', async () => {
  const r = await llamar(peticion(FEED), async () => new Response('<rss/>', { status: 200, headers: { 'content-type': 'text/xml' } }));
  assert.deepEqual([r.status, r.headers.get('x-relay-status'), await r.text()], [200, '200', '<rss/>']);
  const vistas = [];
  const fuera = await llamar(peticion(FEED), async (url) => {
    vistas.push(url);
    return new Response(null, { status: 302, headers: { location: 'https://ejemplo.test/' } });
  });
  assert.equal(fuera.status, 502);
  assert.deepEqual(vistas, [FEED]);
});

test('los hosts del Worker son los que piden relay-es en medios.py', () => {
  const medios = readFileSync(new URL('../../medios.py', import.meta.url), 'utf8');
  const usados = [...medios.matchAll(/'(https:[^']+)', 'relay-es'\)/g)].map((m) => new URL(m[1]).hostname);
  assert.deepEqual([...new Set(usados)].sort(), [...HOSTS].sort());
});
