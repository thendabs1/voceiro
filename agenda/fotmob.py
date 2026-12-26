"""Ligas de fútbol en la web de FotMob: citas, sin marcadores.

Una página trae la temporada entera. Pedir una que no existe devuelve la que está en
curso, así que el año se comprueba en la respuesta.
"""

from collections import Counter
from datetime import timedelta
import json
import re
from zoneinfo import ZoneInfo

from . import deporte, recogida, tiempos


WEB = 'https://www.fotmob.com'
MADRID = ZoneInfo('Europe/Madrid')
# proveedor: ID en FotMob, código del catálogo, nombre y si rellena con una hora verosímil
# los partidos sin horario (la Segunda Federación; la Primera pone 00:00Z).
LIGAS = {
    'fotmob-primera-federacion': ('8968', 'primera-federacion', 'Primera Federación', False),
    'fotmob-segunda-federacion': ('9138', 'segunda-federacion', 'Segunda Federación', True),
}
FASES = {'1/8': 'Octavos', '1/4': 'Cuartos', '1/2': 'Semifinales', 'final': 'Final'}
# Un cruce por decidir llega como un equipo con ID: «Winner SF 1», «1B», «Belgium/Germany».
POR_DECIDIR = re.compile(r'(?:Winner|Loser)\b.*|TB[CD]|\d[A-Z]|.*/.*')
MAX_PARTIDOS = 2500
MAX_BYTES = 12_000_000  # La Segunda Federación pesa 4,5 MB (0,6 comprimida).
DIAS_HORARIO = 10  # La RFEF fija los horarios con unos diez días de antelación.


def _url(proveedor, year):
    return f'{WEB}/es/leagues/{LIGAS[proveedor][0]}/fixtures?season={year}-{int(year) + 1}'


def _estado(valor):
    if not valor['cancelled']:
        return 'programado'
    return 'cancelado' if (valor.get('reason') or {}).get('longKey') == 'cancelled' else 'aplazado'


def _equipo(valor):
    nombre = deporte.literal(valor['name'], 'equipo FotMob')
    return {'nombre': nombre, 'id': None if POR_DECIDIR.fullmatch(nombre) else deporte.literal(valor['id'])}


def leer(html, proveedor):
    """Lo que se usa de la página: ni marcadores, ni tablas, ni estadísticas."""
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    if not m:
        raise ValueError('Página de FotMob sin datos')
    try:
        p = json.loads(m[1])['props']['pageProps']
        if str(p['details']['id']) != LIGAS[proveedor][0]:
            raise ValueError('FotMob devolvió otra competición')
        return {'liga': LIGAS[proveedor][0], 'year': p['details']['selectedSeason'][:4], 'partidos': [
            {'id': j['id'], 'ronda': str(j['round']), 'grupo': j.get('group'), 'utc': j['status']['utcTime'],
             'estado': _estado(j['status']), 'jugado': j['status']['finished'] is True,
             'local': _equipo(j['home']), 'visitante': _equipo(j['away']), 'ruta': j['pageUrl']}
            for j in deporte.filas(p['fixtures'], 'allMatches', MAX_PARTIDOS)]}
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError(f'Página de FotMob con otro formato: {error!r}') from error


def _local(partido):
    return tiempos.instante(partido['utc']).astimezone(MADRID)


def _dia(partido):
    # 00:00Z es «sin hora»: el día es el escrito, no el de Madrid de ese instante.
    return partido['utc'][:10] if 'T00:00' in partido['utc'] else _local(partido).date().isoformat()


def _relleno(partidos, proveedor):
    """La hora que comparten más de la mitad de los partidos sin jugar, si la liga rellena así."""
    if not LIGAS[proveedor][3]:
        return None
    horas = Counter(_local(p).time() for p in partidos if not p['jugado'] and p['estado'] == 'programado')
    hora, veces = horas.most_common(1)[0] if horas else (None, 0)
    return hora if veces * 2 > sum(horas.values()) else None


def _cuando(partido, relleno, fiable_hasta):
    local, dia = _local(partido), _dia(partido)
    if 'T00:00' in partido['utc'] or not partido['jugado'] and local.time() == relleno and dia > fiable_hasta:
        return deporte.intervalo(dia)  # El día sí es el de la jornada en el calendario de la RFEF.
    return deporte.intervalo(local.isoformat(), zona=MADRID.key)


def validar(pagina, proveedor, temporada=None):
    if not isinstance(pagina, dict) or pagina.get('liga') != LIGAS[proveedor][0]:
        raise ValueError('Calendario de FotMob de otra competición')
    year = deporte.temporada(pagina.get('year'))
    if temporada is not None and year != str(temporada):
        raise ValueError('FotMob devolvió otra temporada')
    partidos = list(deporte.unicos(deporte.filas(pagina, 'partidos', MAX_PARTIDOS), 'id'))
    if not partidos:
        raise ValueError('Temporada de FotMob sin partidos')
    if any(not f'{year}-07-01' <= _dia(p) <= f'{int(year) + 1}-07-31' for p in partidos):
        raise ValueError('Partido de FotMob fuera de su temporada')
    return year, partidos


def recoger(temporada, proveedor):
    year = deporte.temporada(temporada)
    url = _url(proveedor, year)
    pagina = leer(recogida.descargar(url, {'Accept-Encoding': 'gzip'}, maximo=MAX_BYTES), proveedor)
    validar(pagina, proveedor, year)
    return pagina, url


def _etiqueta(year):
    return f'{year}/{(int(year) + 1) % 100:02d}'


def describir(pagina, url=None, *, proveedor):
    year, partidos = validar(pagina, proveedor)
    # El ascenso se añade al decidirse: hasta su final, haberlo jugado todo no es haber acabado.
    acabada = any(p['ronda'] == 'final' for p in partidos) and all(
        p['jugado'] or p['estado'] == 'cancelado' for p in partidos)
    return {'referencia': year, 'seleccion': {'year': year}, 'etiqueta': _etiqueta(year),
        'inicio': min(map(_dia, partidos)), 'fin': f'{int(year) + 1}-06-30' if acabada else None,
        'evidencia': {'url': url or _url(proveedor, year), 'campos': ['allMatches.id', 'allMatches.status', 'allMatches.round']},
        'seleccion_valida': True, 'fin_confirmado': acabada, 'cobertura_completa': acabada,
        'fases_completas': acabada, 'programa_completo': acabada}


def importar(anterior, pagina, observado, url=None, temporada=None, *, proveedor):
    year, partidos = validar(pagina, proveedor, temporada)
    _, codigo, nombre, _ = LIGAS[proveedor]
    relleno = _relleno(partidos, proveedor)
    fiable_hasta = (tiempos.instante(observado).astimezone(MADRID).date() + timedelta(days=DIAS_HORARIO)).isoformat()
    a = deporte.Agenda(anterior, 'fotmob', 'FotMob', WEB, 'futbol', observado, bool(url))
    competicion = a.grupo('competicion', codigo, 'competicion', nombre, codigo=codigo)
    edicion = a.grupo('temporada', year, 'edicion', f'{nombre} {_etiqueta(year)}', padre=competicion,
                      relacion='es_edicion_de', contexto={'competicion': codigo})
    for p in partidos:
        equipos = [{'papel': papel, **p[papel]} for papel in ('local', 'visitante')]
        if any(e['id'] is None for e in equipos):
            continue  # Sin los dos equipos no hay cita: no consta que el cruce conserve su ID.
        fase = FASES.get(p['ronda']) or p['grupo'] and f'Grupo {p["grupo"]}'
        a.evento('partido', p['id'], 'encuentro', ' — '.join(e['nombre'] for e in equipos),
            _cuando(p, relleno, fiable_hasta), padre=edicion, estado=p['estado'], url=f'{WEB}/es{p["ruta"]}', equipos=equipos,
            bloques={'ronda_torneo': {'codigo': p['ronda'] if p['ronda'] in FASES else 'grupo-' + p['grupo'],
                                      'nombre': fase}} if fase else None)
    return a.terminar()
