"""Recogidas explícitas y acotadas; no programa ni publica datos."""

import gzip
import json
import os
import sys
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import date, timedelta
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request, urlopen


MAX_BYTES = 4_000_000
MAX_GRUPOS_FEB = 6
# Fuentes que bloquean la IP de Actions: van por el relay de Deno (la misma
# URL que cosecha/config.py), que las pide con el agente de Voceiro
# (workers/deno-relay/src/agenda.json). Sin RELAY_CLAVE, como en local, van directas.
RELAY = 'https://voceiro-relay.thendabs1.deno.net/rss?u='
POR_RELAY = ('fcatletisme.cat',)


class ErrorRelay(OSError):
    """El relay no trae respuesta de la fuente (clave, host o red): corta la pasada como un bloqueo."""
CHROME_UA = ('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 '
             '(KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36')
_CONTROL = ContextVar('agenda_control_descargas', default=None)


@contextmanager
def controlar(antes, despues):
    """Reserva cada GET antes de enviarlo y registra también los intentos fallidos."""
    token = _CONTROL.set((antes, despues))
    try:
        yield
    finally:
        _CONTROL.reset(token)


def por_relay(url):
    host = (urlsplit(url).hostname or '').lower()
    return any(host == h or host.endswith('.' + h) for h in POR_RELAY)


def descargar(url, cabeceras=None, *, binario=False, formulario=None, maximo=None):
    maximo = maximo or MAX_BYTES
    clave = os.environ.get('RELAY_CLAVE') if por_relay(url) else None
    if clave and (cabeceras or formulario):
        raise ValueError('El relay no reenvía cabeceras ni formularios')
    req = Request(RELAY + quote(url, safe='') if clave else url,
                  data=urlencode(formulario).encode() if formulario else None,
                  headers={'User-Agent': 'Voceiro/1.0 (+https://voceiro.eu)', **(cabeceras or {})})
    if clave:
        req.add_unredirected_header('X-Voceiro-Relay', clave)  # Nunca a otro host por una redirección.
    control = _CONTROL.get()
    if control:
        control[0](url)
    estado, headers, contenido = None, {}, b''
    try:
        with urlopen(req, timeout=25) as respuesta:
            estado = getattr(respuesta, 'status', 200)
            headers = dict(getattr(respuesta, 'headers', {}) or {})
            comprimida = {k.lower(): v for k, v in headers.items()}.get('content-encoding') == 'gzip'
            contenido = (gzip.GzipFile(fileobj=respuesta) if comprimida else respuesta).read(maximo + 1)
    except HTTPError as error:
        estado, headers = error.code, dict(error.headers or {})
        if por_relay(url) and error.code in (403, 429):
            print(f'[agenda] FCA: HTTP {error.code}; destino={url}; '
                  f'relay={bool(clave)}; estado_fuente={(error.headers or {}).get("x-relay-status", "sin cabecera")}',
                  file=sys.stderr, flush=True)
        if clave and not (error.headers or {}).get('x-relay-status'):
            # Lo rechaza el propio relay (clave, host o red): no es un 403 o 429 de la fuente.
            raise ErrorRelay(f'El relay no trae respuesta de la fuente (HTTP {error.code})') from error
        raise
    finally:
        if control:
            # Nunca registrar cabeceras de petición, claves ni cookies de respuesta.
            seleccion = {k.lower(): v for k, v in headers.items()
                         if k.lower() == 'retry-after' or 'ratelimit' in k.lower()}
            control[1](url, estado, seleccion, len(contenido))
    if len(contenido) > maximo:
        raise ValueError('Respuesta demasiado grande; no se importa truncada')
    return contenido if binario else contenido.decode('utf-8-sig')


def tenis(circuito):
    if circuito not in ('atp', 'wta'):
        raise ValueError('Circuito de tenis desconocido')
    url = f'https://site.api.espn.com/apis/site/v2/sports/tennis/{circuito}/scoreboard'
    pagina = json.loads(descargar(url))
    if not isinstance(pagina.get('events'), list) or not pagina.get('leagues'):
        raise ValueError('Respuesta de tenis sin eventos o circuito')
    return pagina, url


def feb(temporada, competicion='4', *, solo_agenda=False):
    from .feb_html import COMPETICIONES, cambiar_grupo, catalogo, grupos, leer
    if not str(temporada).isdigit() or len(str(temporada)) != 4:
        raise ValueError('La temporada FEB necesita su año inicial explícito')
    if competicion not in COMPETICIONES:
        raise ValueError('Competición FEB aún no contrastada')
    base = 'https://baloncestoenvivo.feb.es'
    calendario_url = f'{base}/calendario/{competicion}/{temporada}'
    resultados_url = f'{base}/resultados/{competicion}/{temporada}'
    calendario = descargar(calendario_url)
    resultados = descargar(resultados_url)
    def lectura(c, r):
        return leer(c, r, str(temporada), calendario_url, resultados_url, competicion, solo_agenda=solo_agenda)
    muestra = lectura(calendario, resultados)
    # Segunda FEB y LF2 van en dos grupos y la página trae uno; los demás se piden como el selector.
    elegido = muestra['fase']['id']
    if solo_agenda:
        otros = [g for g in grupos(calendario) if g != elegido]
        if len(otros) >= MAX_GRUPOS_FEB:
            raise ValueError('Más grupos FEB de los contrastados')
        muestra['otras_fases'] = []
        for g in otros:
            fase = lectura(*(descargar(url, formulario=cambiar_grupo(html, g))
                             for url, html in ((calendario_url, calendario), (resultados_url, resultados))))
            if fase['fase']['id'] != g:
                raise ValueError('La FEB devolvió otro grupo')
            muestra['otras_fases'].append({k: fase[k] for k in ('fase', 'partidos')})
    muestra['catalogo_anunciado'] = catalogo(calendario)
    return muestra


def cultura(fuente, inicio=None, fin=None, conocidos=()):
    """Pasada completa paginada antes de importar; nunca guardar un prefijo.

    Devuelve las filas de la ventana, la URL y el inventario con su alcance.
    Las filas con alguna identidad de `conocidos` se devuelven aunque queden
    fuera: una cita aplazada lejos no puede conservar su fecha anterior. Si la
    fuente declara `obra`, basta con que la obra sea conocida (CyL).
    Un cambio de total, repetición o página vacía obliga a repetir la recogida;
    la respuesta anterior sigue disponible en Turso/R2.
    """
    from .familias import FAMILIAS, recorrer
    from .registro import CULTURA
    if fuente not in CULTURA:
        raise ValueError('Agenda cultural desconocida')
    m = CULTURA[fuente]
    desde = date.fromisoformat(inicio) if inicio else date.today()
    hasta = date.fromisoformat(fin) if fin else desde + timedelta(days=30)
    if not 0 <= (hasta - desde).days <= 90:
        raise ValueError('La ventana cultural debe cubrir entre 1 y 91 días')
    if hasattr(m, 'recoger_ventana'):
        filas, ids = m.recoger_ventana(desde.isoformat(), hasta.isoformat(), descargar, conocidos)
        print(f'[agenda] {fuente}: {len(filas)} registros en {desde} → {hasta}; sin inventario global')
        return filas, m.URL_RECOGIDA, ids
    filas, ids = recorrer(descargar, m.URL_RECOGIDA, m.CAMPO_ID, FAMILIAS[m.FAMILIA])
    if hasattr(m, 'inventario'):
        ids = m.inventario(filas)

    def en_ventana(f):
        primero, ultimo = f.get(m.FECHAS[0]), f.get(m.FECHAS[1]) or f.get(m.FECHAS[0])
        if not primero:
            return True  # Fecha pendiente, sin inventarla.
        return date.fromisoformat(primero[:10]) <= hasta and date.fromisoformat(ultimo[:10]) >= desde
    conocidos = set(conocidos)
    # Con identidad obra + fecha, una función aplazada cambia de clave: basta la obra conocida.
    obras = {m.obra(i) for i in conocidos} if hasattr(m, 'obra') else set()

    def conocida(f):
        propias = m.inventario([f]) if hasattr(m, 'inventario') else [str(f.get(m.CAMPO_ID))]
        return not conocidos.isdisjoint(propias) or any(m.obra(i) in obras for i in propias if obras)
    seleccion = [f for f in filas if en_ventana(f) or conocida(f)]
    print(f'[agenda] {fuente}: {len(filas)} registros comprobados; {len(seleccion)} en {desde} → {hasta} o ya conocidos')
    # El inventario completo acredita ausencias; la ventana solo decide
    # qué contenidos se actualizan. Nunca deducir ausencias de seleccion.
    return seleccion, m.URL_RECOGIDA, ids
