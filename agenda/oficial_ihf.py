"""Mundial de balonmano en la web de la IHF: partidos, sin marcadores ni jugadores.

La página de grupos trae toda la primera fase; las rondas siguientes, una página
por día. Cada edición se da de alta aquí: su ruta y su zona no se deducen del año.
"""

from datetime import date, datetime, timedelta
import re
import time
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup

from . import deporte, espn, recogida


WEB = 'https://www.ihf.info'
EDICIONES = {'2027': {'nombre': 'Mundial de balonmano 2027', 'pais': 'Alemania', 'zona': 'Europe/Berlin',
    'inicio': '2027-01-13', 'fin': '2027-01-31',
    'ruta': '/competitions/men/308/30th-ihf-mens-handball-world-championship-2027-germany/263667/'}}
PAUSA = 1  # Segundos entre páginas.
MAX_PARTIDOS = 200
PAISES = {**espn.PAISES, 'Bahrain': 'Baréin', 'Brazil': 'Brasil', 'Cape Verde': 'Cabo Verde',
    'Denmark': 'Dinamarca', 'Egypt': 'Egipto', 'Faroe Islands': 'Islas Feroe', 'Iceland': 'Islandia',
    'Japan': 'Japón', 'Qatar': 'Catar', 'Saudi Arabia': 'Arabia Saudí', 'Slovenia': 'Eslovenia',
    'Sweden': 'Suecia', 'Tunisia': 'Túnez', 'Turkiye': 'Turquía', 'United States of America': 'Estados Unidos'}
FASES = {'Preliminary round': 'Primera fase', 'Main round': 'Fase principal', "President's Cup": 'Copa Presidente',
    'Quarter-finals': 'Cuartos', 'Semi-finals': 'Semifinales', 'Bronze Medal Match': 'Tercer puesto', 'Final': 'Final'}


def _texto(nodo):
    return ' '.join(nodo.get_text(' ').split()) if nodo else ''


def _lado(nodo):
    """Nombre de origen e ID de equipo; un cruce por decidir (A1, W SF1) no lleva enlace."""
    enlace = nodo.select_one('a[href*="/team-matches/"]')
    m = re.search(r'/team-matches/(\d+)', enlace['href']) if enlace else None
    return {'nombre': deporte.literal(_texto(nodo), 'equipo IHF'), 'id': m[1] if m else None}


def _fase_origen(bloque):
    grupo = bloque.select_one('.groupName')
    if grupo is not None and not grupo.find('time'):
        return _texto(grupo)
    # En la página de grupos, ese hueco lleva la fecha y el grupo titula su sección.
    seccion = bloque.find_parent('div', class_='className-prelimRound')
    titulo = _texto(seccion.find('h2')) if seccion else ''
    return 'Preliminary round ' + titulo if titulo else ''


def leer(html):
    """Partidos de una página de grupos o de un día, con la hora tal como la publica."""
    salida = []
    for b in BeautifulSoup(html, 'html.parser').select('div.matchDetails'):
        lados = b.select('div.country')
        hora = b.select_one('.matchTime time[datetime]')
        if len(lados) != 2 or not hora:
            raise ValueError('Partido IHF sin dos lados o sin fecha')
        salida.append({'id': deporte.literal(b.get('data-ihf-competitions-match-id'), 'ID de partido IHF'),
            'fecha': hora['datetime'], 'sede': _texto(b.select_one('.arena')), 'fase': _fase_origen(b),
            'local': _lado(lados[0]), 'visitante': _lado(lados[1])})
    return salida


def _cuando(partido, zona):
    # Rotula como «Z» y «GMT» la hora local de la sede. 00:00 es «sin hora todavía».
    local = datetime.fromisoformat(partido['fecha']).replace(tzinfo=None)
    if (local.hour, local.minute) == (0, 0):
        return deporte.intervalo(local.date().isoformat())
    return deporte.intervalo(local.replace(tzinfo=ZoneInfo(zona)).isoformat(), zona=zona)


def _nombre(lado):
    if lado['id']:
        return PAISES.get(lado['nombre'], lado['nombre'])
    m = re.fullmatch(r'([A-H])([1-4])', lado['nombre'])
    return f'{m[2]}.º {m[1]}' if m else 'Por determinar'


def _fase(literal):
    m = re.fullmatch(r'Placement (?:Match|matches) (\d+)-(\d+)', literal)
    if m:
        return f'Puestos {m[1]} a {m[2]}'
    base, _, grupo = literal.partition(' Group ')
    nombre = FASES.get(base)
    return f'{nombre}, grupo {grupo}' if nombre and grupo else nombre


def edicion(year):
    if year not in EDICIONES:
        raise ValueError('Edición del Mundial de balonmano sin dar de alta')
    return EDICIONES[year]


def validar(pagina, temporada=None):
    if not isinstance(pagina, dict):
        raise ValueError('Calendario IHF inválido')
    year = deporte.temporada(temporada or pagina.get('year'))
    datos = edicion(year)
    if str(pagina.get('year')) != year:
        raise ValueError('Calendario IHF de otra edición')
    partidos = list(deporte.unicos(deporte.filas(pagina, 'partidos', MAX_PARTIDOS), 'id'))
    for p in partidos:
        if not datos['inicio'] <= p['fecha'][:10] <= datos['fin']:
            raise ValueError('Partido IHF fuera de las fechas de la edición')
        _cuando(p, datos['zona'])
    return year, partidos


def recoger(temporada):
    year = deporte.temporada(temporada)
    datos = edicion(year)
    base = WEB + datos['ruta']
    url = base + 'groups-rankings'
    partidos = {p['id']: p for p in leer(recogida.descargar(url))}
    primera = [p['fecha'][:10] for p in partidos.values() if p['fase'].startswith('Preliminary round')]
    if not primera:
        raise ValueError('Mundial de balonmano sin partidos de grupos')
    dia = date.fromisoformat(max(primera)) + timedelta(days=1)
    while dia <= date.fromisoformat(datos['fin']):
        time.sleep(PAUSA)
        # La página del día manda: la de grupos puede sumar después la fase principal.
        partidos.update({p['id']: p for p in leer(recogida.descargar(base + 'matches/' + dia.isoformat()))})
        dia += timedelta(days=1)
    pagina = {'year': year, 'partidos': list(partidos.values())}
    validar(pagina, year)
    return pagina, url


def describir(pagina, url=None):
    year, partidos = validar(pagina)
    datos = edicion(year)
    dias = [p['fecha'][:10] for p in partidos]
    completo = any(p['fase'] == 'Final' for p in partidos)
    return {'referencia': year, 'seleccion': {'year': year}, 'etiqueta': year,
        'inicio': min(dias, default=None), 'fin': max(dias, default=None),
        'evidencia': {'url': url or WEB + datos['ruta'], 'campos': ['partidos.id', 'partidos.fecha', 'partidos.fase']},
        'fin_confirmado': completo, 'cobertura_completa': completo, 'fases_completas': completo,
        'programa_completo': completo and all(_cuando(p, datos['zona'])['inicio']['instante'] for p in partidos)}


def importar(anterior, pagina, observado, url=None, temporada=None):
    year, partidos = validar(pagina, temporada)
    datos = edicion(year)
    base = WEB + datos['ruta']
    a = deporte.Agenda(anterior, 'ihf', 'IHF', base, 'balonmano', observado, bool(url))
    campeonato = a.grupo('competicion', 'mundial-masculino', 'competicion', 'Mundial de balonmano',
                         codigo='mundial-balonmano')
    padre = a.grupo('temporada', year, 'edicion', datos['nombre'], padre=campeonato, relacion='es_edicion_de')
    for p in partidos:
        equipos = [{'papel': papel, 'nombre': _nombre(p[papel]), 'id': p[papel]['id']}
                   for papel in ('local', 'visitante')]
        ciudad, _, recinto = p['sede'].partition(' / ')
        fase = {'codigo': p['fase'], 'nombre': _fase(p['fase'])} if p['fase'] else None
        a.evento('match_id', p['id'], 'encuentro', ' — '.join(e['nombre'] for e in equipos),
            _cuando(p, datos['zona']), padre=padre, estado='programado',
            sitio={'name': recinto or ciudad, 'city': ciudad, 'country': datos['pais']},
            url=base + 'match-center/' + p['id'], equipos=equipos,
            bloques={'ronda_torneo': {k: v for k, v in fase.items() if v}} if fase else None)
    return a.terminar()
