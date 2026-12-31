// Relay de Voceiro con salida por Madrid, para medios que rechazan las IP de
// GitHub Actions y responden desde España. No sirve si el medio está en
// Cloudflare y filtra por país: ve el de quien llama al Worker (loc=US desde
// Actions), no el del centro donde se ejecuta. Un cron del Worker, tampoco.
//
//   GET /?u=<url>   con cabeceras x-ts (segundos) y x-firma
//
// x-firma = HMAC-SHA256(RELAY_ES_CLAVE, ts + "\n" + url), en hexadecimal;
// caduca a los VENTANA_S segundos. Solo a los hosts de HOSTS, por https.

export const HOSTS = new Set([
  'actualidad.asturias.es',
  'concellodelugo.gal',
  'fedme.es',
  'rfep.es',
  'www.depo.gal',
  'www.elboletin.com',
  'elnoroestedigital.com',
  'www.cronicabalear.es',
  'www.gasteizhoy.com',
  'www.zamoranews.com',
  'www.faz.net',
  'www.flleida.cat',
  'www.navarra.es',
  'www.parlamentodegalicia.gal',
  'www.rfebm.com',
  'www.xunta.gal',
]);
const VENTANA_S = 120;
const ESPERA_MS = 20000;
const MAX_SALTOS = 3;
// Agente genérico: uno de Chrome no casa con la huella del Worker, y FAZ lo rechaza con un 302.
const CABECERAS = {
  'User-Agent': 'Mozilla/5.0',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
};

const texto = new TextEncoder();

function bytes(hex) {
  if (!/^[0-9a-f]{64}$/.test(hex)) return null;
  return Uint8Array.from(hex.match(/../g), (b) => parseInt(b, 16));
}

async function firmaValida(clave, ts, url, firma, ahora) {
  const recibida = bytes(firma);
  if (!clave || !recibida || !/^\d{1,12}$/.test(ts) || Math.abs(ahora / 1000 - Number(ts)) > VENTANA_S) return false;
  const k = await crypto.subtle.importKey('raw', texto.encode(clave), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', k, recibida, texto.encode(`${ts}\n${url}`));
}

export function permitido(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

export async function atender(req, env, pedir = fetch, ahora = Date.now()) {
  if (req.method !== 'GET') return new Response('solo GET', { status: 405 });
  const url = new URL(req.url).searchParams.get('u') || '';
  if (!await firmaValida(env.RELAY_ES_CLAVE, req.headers.get('x-ts') || '', url, req.headers.get('x-firma') || '', ahora)) {
    return new Response('no', { status: 403 });
  }
  if (!permitido(url)) return new Response('destino no permitido', { status: 400 });

  const signal = AbortSignal.timeout(ESPERA_MS);
  let destino = url;
  try {
    for (let salto = 0; salto <= MAX_SALTOS; salto++) {
      const r = await pedir(destino, { headers: CABECERAS, redirect: 'manual', signal });
      const location = [301, 302, 303, 307, 308].includes(r.status) && r.headers.get('location');
      if (!location) {
        // x-relay-status distingue la respuesta del medio de un rechazo del propio relay.
        return new Response(r.body, { status: r.status, headers: {
          'content-type': r.headers.get('content-type') || 'application/octet-stream',
          'x-relay-status': String(r.status),
        } });
      }
      destino = new URL(location, destino).href;
      if (!permitido(destino)) return new Response('redirección fuera de la lista', { status: 502 });
    }
    return new Response('demasiadas redirecciones', { status: 502 });
  } catch (e) {
    return new Response(`fallo de red: ${e.name}`, { status: 502 });
  }
}

export default { fetch: (req, env) => atender(req, env) };
