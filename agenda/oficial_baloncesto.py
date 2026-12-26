"""Euroliga, Eurocup y ACB en sus API oficiales: citas, sin marcadores ni jugadores.

Euroliga y Eurocup sirven cada temporada por su código. La ACB solo sirve la que tiene
en curso e ignora cualquier otro parámetro: su año se comprueba en la respuesta.
"""

import json

from . import deporte, recogida


EUROLIGA = 'https://api-live.euroleague.net/v2/competitions/{0}/seasons/{0}{1}/games'
ACB = 'https://api2.acb.com/api/seasondata/Calendar/season-calendar?competitionId={0}'
# proveedor: nombre, web enlazada y código en la API de la Euroliga (texto) o de la ACB (número).
LIGAS = {
    'euroliga': ('Euroliga', 'https://www.euroleaguebasketball.net/euroleague/', 'E'),
    'eurocup': ('Eurocup', 'https://www.euroleaguebasketball.net/eurocup/', 'U'),
    'acb': ('ACB', 'https://acb.com/es/calendario', 1),
    'copa-acb': ('Copa del Rey de baloncesto', 'https://acb.com/es/copa-del-rey/partidos', 2),
}
FUENTES = {'euroliga': 'EuroLeague Basketball', 'eurocup': 'EuroLeague Basketball', 'acb': 'acb.com', 'copa-acb': 'acb.com'}
FASES = {'PI': 'Play-in', 'PO': 'Eliminatorias', 'FF': 'Final a cuatro',
         '8F': 'Octavos', '4F': 'Cuartos', '2F': 'Semifinales', 'Final': 'Final'}
# Las copas no traen `serieData`: la ronda va en su subfase.
SUBFASES_ACB = {293: '4F', 292: '2F', 291: 'Final'}
MAX_PARTIDOS = 600


def _equipo_euroliga(lado):
    club = lado['club']
    if club.get('isVirtual'):  # Plaza por decidir: no es un equipo.
        return {'nombre': 'Por determinar', 'id': None}
    return {'nombre': club['name'], 'id': club['code']}


def _euroliga(pagina, codigo):
    partidos, years = [], set()
    for j in deporte.filas(pagina, 'data', MAX_PARTIDOS):
        years.add(deporte.temporada(j['season']['year']))
        if j['season']['code'] != codigo + str(j['season']['year']) or not j['identifier'].startswith(j['season']['code'] + '_'):
            raise ValueError('Partido de otra competición de la Euroliga')
        fase = j['phaseType']['code']
        partidos.append({'id': j['identifier'], 'jugado': j['played'] is True,
            # Sin confirmar, la API rellena el hueco: no es una fecha ni una hora.
            'inicio': None if not j['confirmedDate'] else j['utcDate'] if j['confirmedHour'] else j['localDate'][:10],
            'estado': 'programado' if j['confirmedDate'] else 'desconocido',
            'local': _equipo_euroliga(j['local']), 'visitante': _equipo_euroliga(j['road']),
            'sede': {'name': (j.get('venue') or {}).get('name')},
            'fase': None if fase == 'RS' else {'codigo': fase, **({'nombre': FASES[fase]} if fase in FASES else {})}})
    return years, partidos


def _fase_acb(ronda, partido):
    fase = 'PO' if partido.get('serieData') else SUBFASES_ACB.get(ronda.get('subphaseId'))
    return {'codigo': fase, 'nombre': FASES[fase]} if fase else None


def _acb(pagina, competicion):
    temporadas = {s['id']: s['seasonStartYear'] for s in pagina['availableFilters']['seasons']}
    if pagina['selectedFilters']['competition'] != competicion:
        raise ValueError('Calendario de otra competición de la ACB')
    # El `id` del equipo cambia cada temporada; el del club, no.
    equipos = {t['id']: {'nombre': t['fullName'], 'id': t['clubId']} for t in deporte.filas(pagina, 'teams', 40)}
    equipos[None] = {'nombre': 'Por determinar', 'id': None}
    partidos = []
    for ronda in deporte.filas(pagina, 'rounds', 80):
        for p in deporte.filas(ronda, 'matches', 40):
            # Una jornada sin horario lleva una fecha de relleno: la 34, todos a la misma hora.
            sin_fecha = p['matchStatus'] == 'NOT_SCHEDULED'
            partidos.append({'id': p['id'], 'jugado': p['matchStatus'] == 'FINALIZED',
                'inicio': None if sin_fecha else p['startDateTime'],
                'estado': 'aplazado' if p['matchStatus'] == 'POSTPONED' else 'desconocido' if sin_fecha else 'programado',
                'local': equipos[p['homeTeamId']], 'visitante': equipos[p['awayTeamId']],
                'sede': None, 'fase': _fase_acb(ronda, p)})
    return {deporte.temporada(temporadas[pagina['selectedFilters']['season']])}, partidos


def leer(pagina, proveedor, temporada=None):
    codigo = LIGAS[proveedor][2]
    try:
        years, partidos = _acb(pagina, codigo) if isinstance(codigo, int) else _euroliga(pagina, codigo)
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError(f'Calendario de {LIGAS[proveedor][0]} con otro formato: {error!r}') from error
    if not partidos and len(years) == 1:
        raise deporte.SinPublicar(f'{LIGAS[proveedor][0]} todavía sin partidos')
    if len(years) != 1 or not partidos:
        raise ValueError(f'{LIGAS[proveedor][0]} sin una temporada única con partidos')
    year = years.pop()
    if temporada is not None and year != str(temporada):
        raise ValueError(f'{LIGAS[proveedor][0]} devolvió otra temporada')
    return year, list(deporte.unicos(partidos, 'id'))


def recoger(temporada, proveedor):
    year = deporte.temporada(temporada)
    codigo = LIGAS[proveedor][2]
    url = ACB.format(codigo) if isinstance(codigo, int) else EUROLIGA.format(codigo, year)
    pagina = json.loads(recogida.descargar(url))
    leer(pagina, proveedor, year)
    return pagina, url


def _etiqueta(year):
    return f'{year}/{(int(year) + 1) % 100:02d}'


def describir(pagina, url=None, proveedor='euroliga'):
    year, partidos = leer(pagina, proveedor)
    # Las eliminatorias se añaden según se deciden y nada anuncia que falte una ronda:
    # con todo jugado, la temporada se da por acabada el 30 de junio y no antes.
    acabada = any(p['fase'] for p in partidos) and all(p['jugado'] for p in partidos)
    return {'referencia': year, 'seleccion': {'year': year}, 'etiqueta': _etiqueta(year),
        'inicio': min((p['inicio'][:10] for p in partidos if p['inicio']), default=None),
        'fin': f'{int(year) + 1}-06-30' if acabada else None,
        'evidencia': {'url': url or LIGAS[proveedor][1], 'campos': ['partidos.id', 'partidos.inicio', 'partidos.fase']},
        'seleccion_valida': True, 'fin_confirmado': acabada, 'cobertura_completa': acabada,
        'fases_completas': acabada, 'programa_completo': acabada}


def importar(anterior, pagina, observado, url=None, temporada=None, proveedor='euroliga'):
    year, partidos = leer(pagina, proveedor, temporada)
    nombre, web, _ = LIGAS[proveedor]
    a = deporte.Agenda(anterior, proveedor, FUENTES[proveedor], web, 'baloncesto', observado, bool(url))
    competicion = a.grupo('competicion', proveedor, 'competicion', nombre, codigo=proveedor)
    edicion = a.grupo('temporada', year, 'edicion', f'{nombre} {_etiqueta(year)}', padre=competicion,
                      relacion='es_edicion_de')
    for p in partidos:
        equipos = [{'papel': papel, **p[papel]} for papel in ('local', 'visitante')]
        a.evento('partido', p['id'], 'encuentro', ' — '.join(e['nombre'] for e in equipos),
            deporte.intervalo(p['inicio']), padre=edicion, estado=p['estado'], sitio=p['sede'], url=web,
            equipos=equipos, bloques={'ronda_torneo': p['fase']} if p['fase'] else None)
    return a.terminar()
