"""Torneos de baloncesto en las webs de FIBA: citas, sin marcadores ni jugadores.

La página de partidos de cada torneo trae la edición entera. Las ligas de clubes se piden
por su año de inicio (la BCL solo sirve la que tiene en curso); los torneos de selecciones
se dan de alta aquí, porque su ruta no se deduce del año.
"""

from datetime import date
import json
import re
from zoneinfo import ZoneInfo

from . import deporte, oficial_ihf, recogida, tiempos


EVENTOS = 'https://www.fiba.basketball/en/events/{}/games'
# proveedor: código del catálogo, código en FIBA y nombre.
LIGAS = {
    'fiba-bcl': ('bcl', 'BCL', 'Basketball Champions League'),
    'fiba-euroliga-femenina': ('euroliga-femenina', 'ELW', 'Euroliga femenina'),
    'fiba-clasificacion-mundial': ('clasificacion-mundial-baloncesto', 'WCQ-EUR', 'Clasificación para el Mundial de baloncesto'),
    'fiba-eurobasket-femenino': ('eurobasket-femenino', 'EMSW', 'EuroBasket femenino'),
}
EDICIONES = {
    'fiba-clasificacion-mundial': {'2027': 'fiba-basketball-world-cup-2027-european-qualifiers'},
    'fiba-eurobasket-femenino': {'2027': 'fiba-womens-eurobasket-2027'},
}
FASES = {'1st Round': 'Primera fase', '2nd Round': 'Segunda fase', 'Group Phase': 'Primera fase',
    'Regular Season': 'Temporada regular', 'Regular Season - First Round': 'Primera fase',
    'Regular Season - Second Round': 'Segunda fase', 'Qualifiers': 'Previa', 'Play-ins': 'Play-in',
    'Quarter-Final Play-In': 'Play-in de cuartos', 'Semi-Final Play-In': 'Play-in de semifinales',
    'Round of 16': 'Octavos', 'Quarter-Finals': 'Cuartos', 'Semi-Finals': 'Semifinales',
    'Classification Games 5-8': 'Puestos 5 a 8', '3rd Place Game': 'Tercer puesto',
    'Third Place Game': 'Tercer puesto', 'Final': 'Final'}
PAISES = {**oficial_ihf.PAISES, 'Azerbaijan': 'Azerbaiyán', 'Bosnia and Herzegovina': 'Bosnia y Herzegovina',
    'Cyprus': 'Chipre', 'Finland': 'Finlandia', 'Great Britain': 'Gran Bretaña', 'Hungary': 'Hungría',
    'Ireland': 'Irlanda', 'Latvia': 'Letonia', 'Lithuania': 'Lituania', 'Luxembourg': 'Luxemburgo',
    'Netherlands': 'Países Bajos', 'Romania': 'Rumanía', 'Slovakia': 'Eslovaquia', 'Switzerland': 'Suiza',
    'Türkiye': 'Turquía', 'Ukraine': 'Ucrania', 'United Kingdom': 'Reino Unido'}
SIN_FECHA = '0001-01-01'
MAX_PARTIDOS = 600


def _url(proveedor, year):
    if proveedor == 'fiba-bcl':
        return 'https://www.championsleague.basketball/en/games'
    if proveedor == 'fiba-euroliga-femenina':
        return EVENTOS.format(f'euroleague-women-{int(year) % 100:02d}-{(int(year) + 1) % 100:02d}')
    if year not in EDICIONES[proveedor]:
        raise ValueError(f'Edición de {LIGAS[proveedor][2]} sin dar de alta')
    return EVENTOS.format(EDICIONES[proveedor][year])


def _partidos(html):
    """La lista de partidos, dentro de los trozos de JSON que la página pasa a su código."""
    texto = ''.join(json.loads(f'"{t}"') for t in
                    re.findall(r'self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)', html))
    listas = [json.JSONDecoder().raw_decode(texto, m.end() - 1)[0] for m in re.finditer(r'"games":\[(?=\{"gameId")', texto)]
    if not listas:
        raise ValueError('Página de FIBA sin partidos')
    return max(listas, key=len)


def _ganador(j):
    a, b = j['teamAScore'], j['teamBScore']
    if type(a) is not int or type(b) is not int or a == b:
        raise ValueError(f'Partido de FIBA acabado sin ganador: {j["gameId"]}')
    return (j['teamA'] if a > b else j['teamB'])['organisationId']


def _asegurados(partidos):
    """Los que se jugarán seguro (el tercero de una serie, solo si va 1-1) y los que sobran.

    FIBA lo publica con fecha desde el principio y lo borra si no hace falta. Sobra con la
    serie resuelta; si falta un resultado, ni una cosa ni la otra.
    """
    seguros, sobran, series = [], [], {}
    for j in partidos:
        series.setdefault((j['round']['roundId'], j['groupPairingCode']), []).append(j)
    for j in partidos:
        m = re.fullmatch(r'BOF(\d)', j['round']['gameSystemCode'] or '')
        orden = 'ABCDEFG'.index(j['gameNumber']) if m else 0
        necesarias = int(m[1]) // 2 + 1 if m else 1
        if orden >= necesarias and j['statusCode'] != 'VALID':
            previos = [p for p in series[j['round']['roundId'], j['groupPairingCode']] if p['gameNumber'] < j['gameNumber']]
            ganadores = [_ganador(p) for p in previos if p['statusCode'] == 'VALID']
            if any(ganadores.count(g) >= necesarias for g in ganadores):
                sobran.append(str(j['gameId']))
                continue
            if len(ganadores) < orden:
                continue
        seguros.append(j)
    return seguros, sorted(sobran)


def _equipo(valor):
    nombre = deporte.literal(valor['shortName'] or valor['officialName'], 'equipo FIBA')
    # El `teamId` cambia cada temporada; el de la organización, no.
    return {'nombre': PAISES.get(nombre, nombre), 'id': deporte.literal(valor['organisationId'])}


def _inicio(j):
    if j['gameDateTime'].startswith(SIN_FECHA):
        return None
    if not j['hasTimeGameDateTime']:
        return j['gameDateTime'][:10]  # El día de la sede: en UTC puede ser el anterior.
    return j['gameDateTimeUTC'] + '+00:00'


def leer(html, proveedor):
    """Lo que se usa de la página: ni marcadores, ni estadísticas."""
    clubes = proveedor not in EDICIONES
    try:
        partidos = _partidos(html)
        competiciones = {j['competition']['competitionId']: j['competition'] for j in partidos}
        if [c['competitionCode'] for c in competiciones.values()] != [LIGAS[proveedor][1]]:
            raise ValueError('FIBA devolvió otra competición')
        c, = competiciones.values()
        asegurados, sobran = _asegurados(partidos)
        for equipo in (j[lado] for j in partidos for lado in ('teamA', 'teamB')):
            if equipo is not None:
                _equipo(equipo)  # Uno vacío es otro formato, aunque su cruce no se publique.
        return {'liga': c['competitionCode'], 'year': str(c['season'] - clubes), 'fin': date.fromisoformat(c['end'][:10]).isoformat(),
            'cerrada': c['status'] == 'Closed',
            # Terceros partidos que hoy no hacen falta: si se corrige un 1-1, se retiran.
            'sobran': sobran, 'partidos': [
            {'id': j['gameId'], 'inicio': _inicio(j), 'zona': j['ianaTimeZone'],
             'jugado': j['statusCode'] == 'VALID', 'aplazado': j['isPostponed'] is True and j['statusCode'] != 'VALID',
             'fase': j['round']['roundName'], 'grupo': j['groupPairingCode'] if j['round']['roundType'] == 'G' else None,
             'sede': {'name': j['venueName'], 'city': j['hostCity'], 'country': PAISES.get(j['hostCountry'], j['hostCountry'])},
             'local': _equipo(j['teamA']), 'visitante': _equipo(j['teamB'])}
            # Sin los dos equipos no hay cita: no consta que el cruce conserve su ID al decidirse.
            for j in asegurados if j['teamA'] is not None and j['teamB'] is not None]}
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError(f'Página de FIBA con otro formato: {error!r}') from error


def validar(pagina, proveedor, temporada=None):
    if not isinstance(pagina, dict) or pagina.get('liga') != LIGAS[proveedor][1]:
        raise ValueError('Calendario de FIBA de otra competición')
    year = deporte.temporada(pagina.get('year'))
    if temporada is not None and year != str(temporada):
        raise ValueError('FIBA devolvió otra temporada')
    partidos = list(deporte.unicos(deporte.filas(pagina, 'partidos', MAX_PARTIDOS), 'id'))
    if not partidos:
        raise deporte.SinPublicar(f'{LIGAS[proveedor][2]} todavía sin equipos')
    return year, partidos


def recoger(temporada, proveedor):
    year = deporte.temporada(temporada)
    url = _url(proveedor, year)
    pagina = leer(recogida.descargar(url, {'Accept-Encoding': 'gzip'}), proveedor)
    validar(pagina, proveedor, year)
    return pagina, url


def _etiqueta(proveedor, year):
    return year if proveedor in EDICIONES else f'{year}/{(int(year) + 1) % 100:02d}'


def _cuando(partido):
    inicio, zona = partido['inicio'], partido['zona']
    if not inicio or len(inicio) == 10:
        return deporte.intervalo(inicio)
    zona = deporte.zona_iana(zona)
    return deporte.intervalo(tiempos.instante(inicio).astimezone(ZoneInfo(zona or 'UTC')).isoformat(), zona=zona)


def _fase(partido):
    nombre = 'Previa' if re.search(r' Path \d+$', partido['fase']) else FASES.get(partido['fase'])
    if nombre and partido['grupo']:
        nombre += f', grupo {partido["grupo"]}'
    return {'codigo': partido['fase'], **({'nombre': nombre} if nombre else {})}


def describir(pagina, url=None, *, proveedor):
    year, partidos = validar(pagina, proveedor)
    # Las rondas se añaden según se deciden: acaba cuando FIBA cierra el torneo.
    acabada = pagina['cerrada'] and all(p['jugado'] for p in partidos)
    return {'referencia': year, 'seleccion': {'year': year}, 'etiqueta': _etiqueta(proveedor, year),
        'inicio': min((dia for p in partidos if (dia := _cuando(p)['inicio']['fecha'])), default=None),
        'fin': pagina['fin'] if acabada else None,
        'evidencia': {'url': url or _url(proveedor, year), 'campos': ['games.gameId', 'games.gameDateTimeUTC', 'competition.status']},
        'seleccion_valida': True, 'fin_confirmado': acabada, 'cobertura_completa': acabada,
        'fases_completas': acabada, 'programa_completo': acabada}


def importar(anterior, pagina, observado, url=None, temporada=None, *, proveedor):
    year, partidos = validar(pagina, proveedor, temporada)
    codigo, _, nombre = LIGAS[proveedor]
    web = _url(proveedor, year)
    a = deporte.Agenda(anterior, proveedor, 'FIBA', web, 'baloncesto', observado, bool(url))
    competicion = a.grupo('competicion', codigo, 'competicion', nombre, codigo=codigo)
    edicion = a.grupo('temporada', year, 'edicion', f'{nombre} {_etiqueta(proveedor, year)}', padre=competicion,
                      relacion='es_edicion_de')
    for p in partidos:
        equipos = [{'papel': papel, **p[papel]} for papel in ('local', 'visitante')]
        a.evento('partido', p['id'], 'encuentro', ' — '.join(e['nombre'] for e in equipos), _cuando(p),
            padre=edicion, estado='aplazado' if p['aplazado'] else 'programado' if p['inicio'] else 'desconocido',
            sitio=p['sede'], url=web, equipos=equipos, bloques={'ronda_torneo': _fase(p)})
    # Un tercer partido ya publicado que deja de hacer falta se retira (presencia.py) y vuelve
    # si vuelve a hacerla. Solo si FIBA lo dice: cualquier otra ausencia sigue siendo un fallo.
    previas = set(((anterior or {}).get('fuentes', {}).get(proveedor) or {}).get('sesiones_ausentes', []))
    retiradas = {i for i in previas | set(pagina['sobran']) if a.anterior('partido', i)} - {str(p['id']) for p in partidos}
    if retiradas:
        a.c.n['fuentes'][proveedor]['sesiones_ausentes'] = sorted(retiradas)
    return a.terminar()
