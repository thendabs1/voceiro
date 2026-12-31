"""Extracción y selección de fuentes, con acceso directo o mediante el relay."""

import hashlib
import hmac
import os
import re
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlparse

from bs4 import BeautifulSoup
from curl_cffi import requests as curl_requests
from medios import HEADERS, fuentes_de, google_news_url
import feedparser

from . import config
from .descartes import es_descarte
from .fechas import (
    _dia_de_fecha,
    _dia_de_url,
    _dia_en_texto,
    _extract_item_date,
    _fecha_y_dia,
    _fechas_jsonld,
    _fechas_fusion,
    _parse_iso_flexible,
    _rss_date_to_iso,
    _solo_dia,
    _to_iso_madrid,
    leer_en_zona,
)
from .texto import (
    SLUG_RE,
    _clave_url,
    _dominio_de_url,
    _es_valido,
    _host_de,
    _limpiar_cdata,
    _limpiar_titular_gn,
    _normalizar_url,
)


def _crear_sesion():
    s = curl_requests.Session(impersonate="chrome")
    s.headers.update(HEADERS)
    return s


SESSION = _crear_sesion()

# El relay de Deno solo atiende con su clave (si la tiene puesta). Va en cada
# petición al relay, no en la sesión: así nunca llega a los medios.
_RELAY_CLAVE = os.environ.get('RELAY_CLAVE', '')
RELAY_HEADERS = {'X-Voceiro-Relay': _RELAY_CLAVE} if _RELAY_CLAVE else None

# Relay con salida por Madrid (workers/cf-relay-es). La dirección no va en el
# código: sin las dos variables, como en local, la fuente se salta.
RELAY_ES_URL = os.environ.get('RELAY_ES_URL', '')
RELAY_ES_CLAVE = os.environ.get('RELAY_ES_CLAVE', '')


def _peticion_relay_es(url):
    """(dirección, cabeceras) de la petición firmada; la firma caduca a los 120 s."""
    ts = str(int(time.time()))
    firma = hmac.new(RELAY_ES_CLAVE.encode(), f'{ts}\n{url}'.encode(), hashlib.sha256).hexdigest()
    return f"{RELAY_ES_URL.rstrip('/')}/?u={quote(url, safe='')}", {'x-ts': ts, 'x-firma': firma}


_ORDEN_FECHAS_LXML = ('pubdate', 'published', 'issued', 'date', 'updated')


def _parse_feed_lxml(content):
    """Fallback: parsea el feed con lxml (más permisivo que feedparser)."""
    try:
        from lxml import etree
    except ImportError:
        return []
    try:
        parser = etree.XMLParser(recover=True, huge_tree=True,
                                 resolve_entities=False, no_network=True)
        root = etree.fromstring(content, parser=parser)
    except Exception:
        return []
    if root is None:
        return []

    def local(tag):
        return tag.split('}', 1)[1].lower() if '}' in tag else tag.lower()

    tag = local(root.tag)
    if tag == 'rss' or tag == 'rdf':
        entries = root.findall('.//item')
    elif tag == 'feed':
        entries = [el for el in root.iter() if local(el.tag) == 'entry']
    else:
        return []

    out = []
    for e in entries[:config.N_FEED]:
        t = l = ''
        fechas = {}
        for el in e.iter():
            ln = local(el.tag)
            if ln == 'title' and not t:
                t = _limpiar_cdata(el.text or '')
            elif ln == 'link' and not l:
                l = (el.text or '').strip() or el.get('href', '').strip()
            elif ln in _ORDEN_FECHAS_LXML:
                fechas.setdefault(ln, (el.text or '').strip())
        if not t or not l:
            continue
        # La de publicación antes que la de actualización, venga donde venga.
        raw_date = next((fechas[k] for k in _ORDEN_FECHAS_LXML if fechas.get(k)), '')
        fecha_pub, dia = _fecha_y_dia(raw_date)
        out.append({'titular': t, 'enlace': l, 'fecha_pub': fecha_pub, 'dia_pub': dia})
    return out


def _fecha_entrada(e):
    """(fecha, día) de una entrada de feedparser: published antes que
    updated. Con solo el día no hay instante, y su `*_parsed` lo completaría
    con 00:00 UTC: se devuelve el día aparte."""
    raw = e.get('published') or e.get('updated') or ''
    if _solo_dia(raw):
        return _fecha_y_dia(raw)
    fecha_pub = _rss_date_to_iso(raw)
    if not fecha_pub:
        st = e.get('published_parsed') or e.get('updated_parsed')
        if st:
            try:
                dt = datetime(*st[:6], tzinfo=timezone.utc)
                fecha_pub = _to_iso_madrid(dt)
            except Exception:
                pass
    return fecha_pub, ''


def _parse_feed(content):
    feed = feedparser.parse(content)
    out = []
    for e in feed.entries[:config.N_FEED]:
        t = _limpiar_cdata(e.get('title') or '')
        l = (e.get('link') or '').strip()
        if not t or not l:
            continue
        fecha_pub, dia = _fecha_entrada(e)
        out.append({'titular': t, 'enlace': l, 'fecha_pub': fecha_pub, 'dia_pub': dia})

    # Fallback: si feedparser no sacó nada, intentar lxml
    if not out:
        out = _parse_feed_lxml(content)
    return out


def _get_xml(medio, url, relay, tag):
    """GET de un feed o sitemap, directo o por un relay ('relay', 'relay-es').
    Devuelve (respuesta, None) o (None, estado)."""
    # El relay lee el destino con searchParams.get("u"), que decodifica:
    # sin codificar, una URL con &/? propios se cortaría.
    fetch_url, cabeceras = url, None
    if relay == 'relay-es':
        if not (RELAY_ES_URL and RELAY_ES_CLAVE):
            return None, 'sin relay-es'
        tag = 'RELAY-ES'
        fetch_url, cabeceras = _peticion_relay_es(url)
    elif relay:
        tag = 'RELAY'
        fetch_url, cabeceras = config.DENO_RELAY_BASE + quote(url, safe=''), RELAY_HEADERS
    try:
        r = SESSION.get(fetch_url, timeout=config.TIMEOUT, headers=cabeceras)
    except Exception as e:
        print(f"  [{tag}!] {medio['n']}: {type(e).__name__}: {e}")
        return None, type(e).__name__
    if r.status_code != 200:
        print(f"  [{tag} {r.status_code}] {medio['n']}: {fetch_url}")
        return None, f'HTTP {r.status_code}'
    return r, None


def _log_vacio(medio, tag, r):
    snippet = (r.content[:200] or b'').decode('utf-8', 'ignore')
    print(f"  [{tag} empty] {medio['n']}: {r.url}  "
          f"ctype={r.headers.get('content-type')!r}  "
          f"bytes={len(r.content)}  head={snippet[:80]!r}")


# Feeds que mandan solo el día, pero escrito como las 00:00.
_FEEDS_SOLO_DIA = {'carm.es', 'consellodacultura.gal'}


# Las publican una a una en el feed, mezcladas con las noticias.
_ESQUELAS_RE = re.compile(r'/llista-de-difunts/|/esquelas-')


def _rss(medio, url, relay=False):
    r, estado = _get_xml(medio, url, relay, 'RSS')
    if r is None:
        return None, estado
    try:
        items = _parse_feed(r.content)
        if medio['d'] == 'galiciadigital.com':
            # Este RSS tiene una entrada de 2205. Con solo el día no hay
            # una hora que permita justificar una publicación adelantada.
            hoy = datetime.now(config.TZ_MADRID).date().isoformat()
            items = [it for it in items if not it.get('dia_pub') or it['dia_pub'] <= hoy]
        elif medio['d'] in ('diaridesabadell.com', 'infobierzo.com'):
            items = [it for it in items if not _ESQUELAS_RE.search(it['enlace'])]
        elif medio['d'] in _FEEDS_SOLO_DIA:
            for it in items:
                if it['fecha_pub'][11:19] == '00:00:00':
                    it['dia_pub'], it['fecha_pub'] = it['fecha_pub'][:10], ''
        elif medio['d'] == 'culturagalega.gal':
            # Fecha todas las noticias en 1970: mejor la de su primera recogida.
            for it in items:
                if (it['fecha_pub'] or it['dia_pub']).startswith('1970-'):
                    it['fecha_pub'] = it['dia_pub'] = ''
    except Exception as e:
        print(f"  [RSS!] {medio['n']}: {type(e).__name__}: {e}")
        return None, type(e).__name__
    if items:
        if relay:
            print(f"  [RELAY ok] {medio['n']}: {len(items)} items")
        return items, 'ok'
    _log_vacio(medio, 'RELAY' if relay else 'RSS', r)
    return None, 'vacío'


def _parse_news_sitemap(content):
    """Sitemap de Google News → items. Si es un índice, devuelve
    ('index', [urls hijas]) para que el llamante siga el de noticias."""
    try:
        from lxml import etree
        parser = etree.XMLParser(recover=True, huge_tree=True,
                                 resolve_entities=False, no_network=True)
        root = etree.fromstring(content, parser=parser)
    except Exception:
        return []
    if root is None:
        return []

    def local(tag):
        return tag.split('}', 1)[1] if isinstance(tag, str) and '}' in tag else tag

    tag = local(root.tag)
    if tag == 'sitemapindex':
        locs = [el.text.strip() for el in root.iter()
                if local(el.tag) == 'loc' and el.text]
        return ('index', locs)
    if tag != 'urlset':
        return []

    out = []
    for u in root:
        if local(u.tag) != 'url':
            continue
        loc = tit = fecha = dia = ''
        for el in u.iter():
            ln = local(el.tag)
            if ln == 'loc' and not loc:
                loc = (el.text or '').strip()
            elif ln == 'title' and not tit:
                tit = _limpiar_cdata(el.text or '')
            elif ln == 'publication_date' and not (fecha or dia):
                fecha, dia = _fecha_y_dia(el.text or '')
        if loc and tit:
            out.append({'titular': tit, 'enlace': loc, 'fecha_pub': fecha,
                        'dia_pub': dia})
    # Los sitemaps no garantizan orden: más recientes primero
    out.sort(key=lambda x: x['fecha_pub'] or '', reverse=True)
    return out[:config.N_FEED]


def _news_sitemap(medio, url, relay=False):
    r, estado = _get_xml(medio, url, relay, 'SITEMAP')
    if r is None:
        return None, estado
    items = _parse_news_sitemap(r.content)
    if isinstance(items, tuple):
        hijos = items[1]
        hijo = next((h for h in hijos if 'news' in h.lower()),
                    hijos[0] if hijos else None)
        if not hijo:
            return None, 'índice vacío'
        r, estado = _get_xml(medio, hijo, relay, 'SITEMAP')
        if r is None:
            return None, estado
        items = _parse_news_sitemap(r.content)
        if isinstance(items, tuple):
            return None, 'índice anidado'
    if items:
        return items, 'ok'
    _log_vacio(medio, 'SITEMAP', r)
    return None, 'vacío'


def _scrape(medio, url=None, relay=False, verify=True, fechadas=False):
    url = url or f"https://{medio['d']}"
    # Por el relay, `url` sigue siendo la base para resolver los enlaces
    fetch_url, cabeceras, tag = url, None, 'SCRAPE'
    if relay == 'relay-es':
        if not (RELAY_ES_URL and RELAY_ES_CLAVE):
            return None, 'sin relay-es'
        tag = 'SCRAPE RELAY-ES'
        fetch_url, cabeceras = _peticion_relay_es(url)
    elif relay:
        tag = 'SCRAPE RELAY'
        fetch_url, cabeceras = config.DENO_RELAY_BASE + quote(url, safe=''), RELAY_HEADERS
    try:
        r = SESSION.get(fetch_url, timeout=config.TIMEOUT, allow_redirects=True,
                        verify=verify, headers=cabeceras)
        if r.status_code != 200:
            print(f"  [{tag} {r.status_code}] {medio['n']}")
            return None, f'HTTP {r.status_code}'
        soup = BeautifulSoup(r.text, 'lxml')
        dominio = medio['d']

        especiales = (_scrape_fechadas(soup, url, dominio) if fechadas
                      else _scrape_tarjetas(soup, url, dominio))
        candidatos = (especiales if especiales is not None else
                      _scrape_headings(soup, url, dominio) + _scrape_slugs(soup, url, dominio))

        unicos = {}
        orden = 0
        for it in candidatos:
            # _extract_item_date da 'AAAA-MM-DD' si solo encontró el día
            if len(it.get('fecha_pub') or '') == 10:
                it['dia_pub'], it['fecha_pub'] = it['fecha_pub'], ''
            u = it['enlace']
            if u not in unicos:
                it['pos'] = orden
                orden += 1
                unicos[u] = it
            elif not unicos[u].get('fecha_pub') and it.get('fecha_pub'):
                unicos[u] = it

        out = list(unicos.values())
        fechas_ld = _fechas_jsonld(soup)
        if dominio == 'estadao.com.br':
            fechas_ld = {**_fechas_fusion(soup, url), **fechas_ld}
        for it in out:
            if not it.get('fecha_pub'):
                it['fecha_pub'] = fechas_ld.get(_clave_url(it['enlace']), '')
            # Solo el día: no es fecha real, pero acota la estimada
            it['dia_url'] = _dia_de_url(it['enlace'])
        out.sort(key=lambda x: (0 if x.get('fecha_pub') else 1, x.get('pos', 999)))
        if out:
            return out[:config.N_FEED], 'ok'
        return None, 'vacío'
    except Exception as e:
        print(f"  [{tag}!] {medio['n']}: {type(e).__name__}: {e}")
        return None, type(e).__name__


def _scrape_tarjetas(soup, base_url, dominio):
    """Listados cuya noticia y día no están en un encabezado enlazado.
    None deja actuar las reglas generales; [] es un listado sin noticias.
    """
    if dominio == 'crtvg.gal':
        tarjetas = soup.select('.journal-content-article[data-analytics-asset-title]')
    elif dominio == 'elviejotopo.com':
        tarjetas = soup.select('header.article-header')
    elif dominio == 'praza.gal':
        tarjetas = soup.select('header.article-summary-header, header.article-opinion-summary-header')
    elif dominio == 'xinhuanet.com':
        # La edición inglesa usa /AAAAMMDD/id/c.html, no slugs.
        tarjetas = soup.select('a[href]')
    elif dominio == 'eitb.eus':
        # Orain: solo noticias con día propio en su URL, no portales
        # permanentes de elecciones ni programación del grupo.
        return [it for it in _scrape_headings(soup, base_url, dominio)
                + _scrape_slugs(soup, base_url, dominio) if _dia_de_url(it['enlace'])]
    elif dominio == 'infobae.com':
        # Su página de España enlaza también noticias de otras ediciones.
        return [it for it in _scrape_headings(soup, base_url, dominio)
                + _scrape_slugs(soup, base_url, dominio)
                if urlparse(it['enlace']).path.startswith('/espana/')]
    else:
        return None

    out = []
    for tarjeta in tarjetas:
        fecha = ''
        if dominio == 'crtvg.gal':
            a = tarjeta.select_one('a[href^="/-/"]')
            titulo = tarjeta.get('data-analytics-asset-title', '')
            dias = [_dia_de_fecha(p.get_text(' ', strip=True)) for p in tarjeta.select('p')]
            dia = next((d for d in dias if d), '')
        elif dominio == 'elviejotopo.com':
            a = tarjeta.select_one('h4 a[href]')
            titulo = a.get_text(' ', strip=True) if a else ''
            firma = tarjeta.select_one('.byline')
            # Solo el texto directo: categoría y autor tienen sus enlaces.
            raw = ' '.join(firma.find_all(string=True, recursive=False)) if firma else ''
            dia = _dia_de_fecha(raw)
        elif dominio == 'praza.gal':
            # Praza: las referencias de archivo de una tarjeta no son
            # noticias nuevas ni deben recibir la fecha de su cabecera.
            a = tarjeta.select_one('.article-summary-headline a, .article-opinion-summary-headline a')
            titulo = a.get_text(' ', strip=True) if a else ''
            time = tarjeta.find('time', recursive=False)
            raw = (time.get('datetime') or time.get_text(' ', strip=True)) if time else ''
            fecha, dia = _fecha_y_dia(raw)
        else:
            a = tarjeta
            titulo = a.get_text(' ', strip=True)
            dia = ''
        if not a:
            continue
        href = _normalizar_url(a['href'], base_url)
        if not _es_valido(titulo, href, dominio):
            continue
        ruta = urlparse(href).path
        if dominio == 'elviejotopo.com' and not ruta.startswith('/topoexpress/'):
            continue  # libros y números de la revista no son artículos del flujo
        if dominio == 'xinhuanet.com' and not re.fullmatch(r'/20\d{6}/[a-f0-9]+/c\.html', ruta):
            continue
        out.append({'titular': titulo, 'enlace': href,
                    'fecha_pub': fecha, 'dia_pub': dia})
    return out


def _dia_de_tarjeta(nodo, titulo, hoy):
    """Día escrito en la tarjeta de una noticia, fuera de su titular. Los textos
    largos son el resumen, que puede citar otras fechas, y un día futuro es el
    de un acto: no cuentan."""
    limpio = lambda x: x.get_text(' ', strip=True).replace('\u200b', '').strip()
    titulares = {id(x) for x in [nodo, *nodo.find_all(['a', 'h1', 'h2', 'h3', 'h4', 'h5'])]
                 if limpio(x) == titulo}
    fuera = lambda x: not titulares & {id(p) for p in [x, *x.parents]}
    for t in filter(fuera, nodo.find_all('time')):
        dia = _dia_en_texto(t.get('datetime'), hoy) or _dia_en_texto(limpio(t), hoy)
        if dia:
            return dia
    return _dia_en_texto(' '.join(
        t.strip() for t in nodo.find_all(string=True) if len(t.strip()) <= 60 and fuera(t)), hoy)


def _scrape_fechadas(soup, base_url, dominio):
    """Listados que escriben el día junto a cada noticia. Solo entran los
    enlaces con día propio, lo que deja fuera menús y páginas fijas. El día se
    busca subiendo desde el enlace, sin llegar a un contenedor con más noticias:
    otro titular, o cualquier enlace a una página hermana (un titular corto)."""
    hoy = datetime.now(config.TZ_MADRID).date().isoformat()
    carpeta = lambda href: href.split('?')[0].rsplit('/', 1)[0]
    # La sección de la tarjeta puede ser tan larga como un titular (Extremadura).
    vale = lambda titulo, href: '/temas/' not in href and _es_valido(titulo, href, dominio)
    enlaces = []
    for a in soup.find_all('a', href=True):
        cabecera = a.find(['h1', 'h2', 'h3', 'h4', 'h5'])
        titulo = ((cabecera and cabecera.get_text(' ', strip=True))
                  or a.get_text(' ', strip=True)).replace('\u200b', '').strip()
        enlaces.append((a, _normalizar_url(a['href'], base_url), titulo))
    validos = {h for _, h, t in enlaces if vale(t, h)}

    out = {}
    for a, href, titulo in enlaces:
        if href in out or not vale(titulo, href):
            continue
        dia = ''
        nodo = a
        for _ in range(7):
            if dia or nodo is None or nodo.name in ('body', 'html', '[document]'):
                break
            # Sin el fragmento: «/n/a#comentarios» es la misma noticia.
            otros = {_normalizar_url(x['href'], base_url).split('#')[0]
                     for x in nodo.find_all('a', href=True)} - {href.split('#')[0]}
            if any(h in validos or carpeta(h) == carpeta(href) for h in otros):
                break
            dia = _dia_de_tarjeta(nodo, titulo, hoy)
            nodo = nodo.parent
        if dia:
            out[href] = {'titular': titulo, 'enlace': href, 'fecha_pub': '', 'dia_pub': dia}
    return list(out.values())


def _scrape_headings(soup, base_url, dominio):
    """E1: headings h1/h2/h3 con enlace dentro o alrededor del titular."""
    out = []
    for tag in soup.find_all(['h1', 'h2', 'h3'], limit=150):
        interior = tag.find('a', href=True)
        a = interior or tag.find_parent('a', href=True)
        if not a:
            continue
        texto = (interior or tag).get_text(' ', strip=True)
        href = _normalizar_url(a['href'], base_url)
        if not _es_valido(texto, href, dominio):
            continue
        out.append({
            'titular':   texto,
            'enlace':    href,
            'fecha_pub': _extract_item_date(tag),
        })
        if len(out) >= config.N_FEED:
            break
    return out


def _scrape_slugs(soup, base_url, dominio):
    """E7: cualquier <a> cuyo href apunte a un slug de noticia."""
    out = []
    for a in soup.find_all('a', href=True, limit=600):
        texto = a.get_text(' ', strip=True)
        href = _normalizar_url(a['href'], base_url)
        if not _es_valido(texto, href, dominio):
            continue
        path = urlparse(href).path.rstrip('/')
        if not path:
            continue
        slug = path.rsplit('/', 1)[-1]
        if not SLUG_RE.match(slug):
            continue
        if slug.count('-') < 2:
            continue
        if slug.replace('-', '').isdigit():
            continue
        out.append({
            'titular':   texto,
            'enlace':    href,
            'fecha_pub': _extract_item_date(a),
        })
        if len(out) >= config.N_FEED:
            break
    return out


def _parse_gn_feed(content):
    feed = feedparser.parse(content)
    out = []
    for e in feed.entries[:config.GN_MAX_ITEMS * 2]:
        t = _limpiar_cdata(e.get('title') or '')
        l = (e.get('link') or '').strip()
        if not t or not l:
            continue

        source_name = ''
        source_url = ''
        src = e.get('source')
        if isinstance(src, dict):
            source_name = (src.get('title') or '').strip()
            source_url = (src.get('href') or '').strip()
        elif src:
            source_name = str(src).strip()

        fecha_pub, _ = _fecha_entrada(e)

        out.append({
            'titular':     _limpiar_titular_gn(t, source_name),
            'enlace':      l,
            'fecha_pub':   fecha_pub,
            'source_name': source_name,
            'source_url':  source_url,
        })
    return out


def _wp_api(medio):
    """Consulta la API REST de WordPress del medio."""
    url = f"https://{medio['d']}/wp-json/wp/v2/posts?per_page={config.N_FEED}"
    try:
        r = SESSION.get(url, timeout=config.TIMEOUT)
        if r.status_code != 200:
            print(f"  [WP-API {r.status_code}] {medio['n']}")
            return None, f'HTTP {r.status_code}'
        data = r.json()
        if not isinstance(data, list):
            print(f"  [WP-API bad-json] {medio['n']}")
            return None, 'JSON inesperado'
        out = []
        for post in data:
            title = (post.get('title') or {}).get('rendered', '')
            link = post.get('link', '')
            date = post.get('date', '')
            date_gmt = post.get('date_gmt', '')
            if not title or not link:
                continue
            fecha_pub = ''
            if date_gmt:
                # date_gmt viene en UTC sin zona; _rss_date_to_iso trata lo
                # naive como UTC, que es justo lo correcto aquí.
                fecha_pub = _rss_date_to_iso(date_gmt)
            elif date:
                # date viene en hora local (Europe/Madrid): offset real del
                # día (CEST o CET), no un '+02:00' fijo.
                if '+' not in date and 'Z' not in date:
                    try:
                        date = datetime.fromisoformat(date).replace(
                            tzinfo=config.TZ_MADRID).isoformat()
                    except ValueError:
                        pass
                fecha_pub = _rss_date_to_iso(date)
            out.append({
                'titular':   _limpiar_cdata(title),
                'enlace':    link,
                'fecha_pub': fecha_pub,
            })
            if len(out) >= config.N_FEED:
                break
        if out:
            print(f"  [WP-API ok] {medio['n']}: {len(out)} items")
            return out, 'ok'
        return None, 'vacío'
    except Exception as e:
        print(f"  [WP-API!] {medio['n']}: {type(e).__name__}: {e}")
        return None, type(e).__name__


def _google_news(medio, extra_q=None):
    domain = medio['d']
    lang = medio.get('lang', 'es')
    url = google_news_url(domain, lang, extra_q)

    try:
        r = SESSION.get(url, timeout=config.TIMEOUT)
        if r.status_code != 200:
            print(f"  [GN {r.status_code}] {medio['n']}")
            return None, f'HTTP {r.status_code}'
        items = _parse_gn_feed(r.content)
        if not items:
            print(f"  [GN empty] {medio['n']}")
            return None, 'vacío'

        corte = datetime.now(config.TZ_MADRID) - timedelta(days=config.GN_DIAS_MAX)
        filtrados = []
        for it in items:
            if not it.get('fecha_pub'):
                continue
            dt = _parse_iso_flexible(it['fecha_pub'])
            if dt is None or dt < corte:
                continue

            dom_src = _dominio_de_url(it.get('source_url', ''))
            if dom_src and not (
                dom_src == domain
                or dom_src.endswith('.' + domain)
                or domain.endswith('.' + dom_src)
            ):
                continue

            filtrados.append(it)
            if len(filtrados) >= config.GN_MAX_ITEMS:
                break

        if not filtrados:
            return None, 'sin recientes del dominio'
        return filtrados, 'ok'

    except Exception as e:
        print(f"  [GN!] {medio['n']}: {type(e).__name__}: {e}")
        return None, type(e).__name__


ETIQUETA_FUENTE = {
    'rss': 'RSS', 'sitemap': 'Sitemap', 'wp': 'WP-API',
    'scrape': 'Scraping', 'gn': 'Google News',
}


def _probar_fuente(medio, f):
    """Ejecuta una fuente leyendo sus horas en la zona que diga el catálogo."""
    with leer_en_zona((medio.get('zonas') or {}).get(f[0])):
        return _ejecutar_fuente(medio, f)


def _ejecutar_fuente(medio, f):
    """Ejecuta una fuente ('rss', url[, 'relay' | 'relay-es']),
    ('scrape'[, url[, 'relay' | 'relay-es' | 'noverify' | 'fechadas'…])…"""
    tipo, args = f[0], f[1:]
    relay = next((a for a in args[1:] if a in ('relay', 'relay-es')), None)
    if tipo == 'rss':
        return _rss(medio, args[0], relay)
    if tipo == 'sitemap':
        return _news_sitemap(medio, args[0], relay)
    if tipo == 'wp':
        return _wp_api(medio)
    if tipo == 'scrape':
        return _scrape(medio, args[0] if args else None, relay,
                       verify='noverify' not in args[1:],
                       fechadas='fechadas' in args[1:])
    if tipo == 'gn':
        return _google_news(medio, args[0] if args else None)
    return None, f'tipo desconocido {tipo!r}'


def obtener_titulares(medio):
    """Prueba las fuentes del medio en orden. Devuelve
    (medio, noticias, fuente, intentos), con `intentos` del tipo
    'RSS:HTTP 403 > Scraping:3 > Google News:ok'."""
    intentos = []
    items, fuente = None, None
    for f in fuentes_de(medio):
        etiqueta = ETIQUETA_FUENTE.get(f[0], f[0])
        got, estado = _probar_fuente(medio, f)
        if got and len(got) >= config.MIN_ITEMS_FUENTE:
            intentos.append(f'{etiqueta}:ok')
            items, fuente = got, etiqueta
            break
        if got:
            # Pocos titulares: nos lo guardamos por si nada lo mejora
            intentos.append(f'{etiqueta}:{len(got)}')
            if not items or len(got) > len(items):
                items, fuente = got, etiqueta
        else:
            intentos.append(f'{etiqueta}:{estado}')
    intentos = ' > '.join(intentos)

    if not items:
        return (medio, [], None, intentos)

    ahora = datetime.now(config.TZ_MADRID).isoformat(timespec='seconds')
    noticias = []
    for it in items:
        if es_descarte(medio['d'], it['enlace']):
            continue
        noticias.append({
            'medio':          medio['n'],
            'dominio':        medio['d'],
            'grupo':          medio['grupo'],
            'tipo':           medio.get('type', ''),
            'lang':           medio.get('lang', ''),
            'tags':           medio.get('tags', []),
            'titular':        it['titular'],
            'enlace':         it['enlace'],
            'fecha_pub':      it.get('fecha_pub', ''),
            'fecha_estimada': '',
            'fuente':         fuente,
            'fecha':          ahora,
            '_pos':           it.get('pos'),
            'dia_pub':        it.get('dia_pub', ''),
            '_dia_url':       it.get('dia_url', ''),
            '_host':          _host_de(it['enlace']),
        })

    return (medio, noticias, fuente, intentos)


def _timed_obtener(medio):
    """Envuelve obtener_titulares midiendo duración y capturando excepciones.
    Devuelve (medio, noticias, fuente, con_fecha, ms, error, intentos)."""
    import time as _time
    t0 = _time.monotonic()
    try:
        m, noticias, fuente, intentos = obtener_titulares(medio)
        ms = int((_time.monotonic() - t0) * 1000)
        con_fecha = sum(1 for n in noticias if n.get('fecha_pub')) if noticias else 0
        return (m, noticias or [], fuente or '', con_fecha, ms, '', intentos)
    except Exception as e:
        ms = int((_time.monotonic() - t0) * 1000)
        return (medio, [], '', 0, ms, f'{type(e).__name__}: {e}', '')
