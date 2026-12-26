"""Site API: colecciones explícitas y transporte compartido, sin recorrer Core."""

import json
import re
from datetime import date, timedelta
from urllib.parse import urlencode, urlparse
from zoneinfo import ZoneInfo

from . import deporte, recogida, tiempos
from .competiciones import COMPETICIONES


BASE = 'https://site.api.espn.com/apis/site/v2/sports/'
EN_ESPN = {c: x for c, x in COMPETICIONES.items() if 'espn' in x}
COLECCIONES = {'espn-' + c: tuple(x['espn'].split('/')) for c, x in EN_ESPN.items()}
# Un mes por petición. La NBA sigue por días: su mes pesa 3,1 MB y recogida.MAX_BYTES
# son 4. ESPN rechaza los rangos de fechas (400).
POR_MESES = {c for c, (d, _) in COLECCIONES.items() if d == 'soccer'} | {'espn-wnba'}
# El día de ESPN es el de Nueva York: así, repartir un mes da lo mismo que pedir cada día.
ZONA_DIA = ZoneInfo('America/New_York')
# Torneos por rondas: su código público no es el slug de ESPN. Sin previas de
# Champions: son otra liga (`uefa.champions_qual`) y quedan fuera del alcance.
TORNEOS = {x['espn'].split('/')[1]: c for c, x in EN_ESPN.items() if x.get('torneo')}
# Primera y Segunda (hoy, reserva de LaLiga) conservan su slug como código.
CODIGOS = {liga: c for c, x in EN_ESPN.items() for liga in [x['espn'].split('/')[1]]
           if c not in (liga, 'primera', 'segunda')}
# Días que se amplían los límites de temporada que declara ESPN, donde dejan fuera
# partidos suyos: la Supercopa «acaba» el 31/1/2027 y se juega del 2 al 6 de febrero;
# el Mundial femenino «empieza» el 1/7/2027 y abre el 24 de junio.
MARGEN_LIMITES = {'esp.super_cup': 45, 'fifa.wwc': 30}
# Con la hora sin confirmar, el día de ESPN sí es el oficial (cotejado con UEFA y RFEF).
# En las demás puede ser de relleno: sin hora, la cita queda sin fecha.
DIA_SIN_HORA = {'uefa.w.nations'}
# Selecciones: los países, en español. ESPN traduce con lang=es menos estos; el sufijo
# U21 sobra, lo dice la competición. La misma tabla está en shared/consultas/registro.js.
SELECCIONES = {x['espn'].split('/')[1] for x in EN_ESPN.values() if x.get('selecciones')}
PAISES = {'North Macedonia': 'Macedonia del Norte', 'Algeria': 'Argelia', 'Morocco': 'Marruecos',
          'Malawi': 'Malaui', 'Belgium': 'Bélgica', 'Croatia': 'Croacia', 'Czechia': 'Chequia',
          'England': 'Inglaterra', 'France': 'Francia', 'Germany': 'Alemania', 'Greece': 'Grecia',
          'Italy': 'Italia', 'Norway': 'Noruega', 'Poland': 'Polonia', 'Spain': 'España',
          'Türkiye': 'Turquía'}
# Por el slug de la fase, comprobados con las rondas de 2025/26 y 2026/27. Otro
# slug conserva su código sin nombre: nunca se deduce la ronda de la fecha.
RONDAS = {'qualifying-round': 'Previa', 'first-round': 'Primera eliminatoria',
          'second-round': 'Segunda eliminatoria', 'third-round': 'Tercera eliminatoria',
          'group-stage': 'Fase de grupos', 'league-phase': 'Fase liga',
          'knockout-round-playoffs': 'Eliminatoria de acceso', 'round-of-32': 'Dieciseisavos',
          'round-of-16': 'Octavos', 'quarterfinals': 'Cuartos', 'semifinals': 'Semifinales',
          'bronze-final': 'Tercer puesto', 'final': 'Final',
          'promotionrelegation-playoffs': 'Promoción'}


def validar(pagina, liga):
    eventos = deporte.filas(pagina, 'events', 1000)
    ligas = deporte.filas(pagina, 'leagues', 10)
    if len(ligas) != 1 or ligas[0].get('slug') != liga:
        raise ValueError('Liga ESPN distinta de la solicitada')
    prefijo = deporte.literal(ligas[0].get('uid'), 'UID de liga ESPN') + '~e:'
    if any(not isinstance(e.get('uid'), str) or not e['uid'].startswith(prefijo) for e in eventos):
        raise ValueError('Evento ESPN fuera del espacio de la liga')
    if pagina.get('error') or pagina.get('errors') or pagina.get('next'):
        raise ValueError('Respuesta ESPN con error o paginación pendiente')
    # No tratar el límite de una página como calendario completo.
    if len(eventos) >= 1000:
        raise ValueError('Respuesta ESPN en el límite de eventos')
    list(deporte.unicos(eventos, 'uid'))
    return ligas[0], eventos


def limites(season, liga):
    """Inicio y fin declarados, con el margen de las competiciones que lo necesitan."""
    margen = timedelta(days=MARGEN_LIMITES.get(liga, 0))
    def mover(valor, signo):
        if not valor or not margen:
            return valor
        return (date.fromisoformat(valor[:10]) + signo * margen).isoformat()
    return {'startDate': mover(season.get('startDate'), -1), 'endDate': mover(season.get('endDate'), 1)}


def dia(evento):
    return tiempos.instante(evento.get('date')).astimezone(ZONA_DIA).date().isoformat()


def recoger(coleccion, fecha):
    """`fecha` es un día (AAAA-MM-DD) o un mes entero (AAAA-MM)."""
    if coleccion not in COLECCIONES:
        raise ValueError('Colección ESPN desconocida')
    mes = len(fecha) == 7
    dias = date.fromisoformat(fecha + '-01' if mes else fecha).strftime('%Y%m' if mes else '%Y%m%d')
    deporte_id, liga = COLECCIONES[coleccion]
    url = BASE + deporte_id + '/' + liga + '/scoreboard?' + urlencode(
        {'dates': dias, **({'limit': 1000} if mes else {}),
         **({'lang': 'es', 'region': 'es'} if liga in SELECCIONES else {})})
    pagina = json.loads(recogida.descargar(url, cabeceras={'User-Agent': recogida.CHROME_UA}))
    validar(pagina, liga)
    return pagina, url


def enlace(datos, defecto):
    for link in datos.get('links') or []:
        u = urlparse(link.get('href') or '')
        if (u.scheme == 'https' and u.hostname in ('www.espn.com', 'www.espn.es', 'espn.com')
                and not u.username and not u.password and 'summary' in (link.get('rel') or [])):
            return u.geturl()
    return defecto


def estado(datos):
    # Todos los estados deportivos ordinarios producen la misma agenda.
    nombre = (datos.get('status') or {}).get('type', {}).get('name')
    if nombre in ('STATUS_POSTPONED', 'STATUS_DELAYED'):
        return 'aplazado'
    if nombre in ('STATUS_CANCELED', 'STATUS_CANCELLED'):
        return 'cancelado'
    if nombre in ('STATUS_SCHEDULED', 'STATUS_IN_PROGRESS', 'STATUS_HALFTIME',
                  'STATUS_END_PERIOD', 'STATUS_FINAL', 'STATUS_FINAL_OT', 'STATUS_FULL_TIME',
                  'STATUS_FINAL_AET', 'STATUS_FINAL_PEN'):
        return 'programado'
    return 'desconocido'


def comienzo(evento, competicion, liga=None):
    valores = [competicion.get(k) for k in ('date', 'startDate') if competicion.get(k)]
    if evento.get('date'):
        valores.append(evento['date'])
    if valores and len({tiempos.instante(v) for v in valores}) != 1:
        raise ValueError('Fechas ESPN discrepantes')
    if valores and competicion.get('timeValid') is True:
        return deporte.intervalo(valores[0])
    if valores and competicion.get('timeValid') is False and liga in DIA_SIN_HORA:
        return deporte.intervalo(dia({'date': valores[0]}))
    return deporte.intervalo()


def equipo(datos, liga):
    """Nombre e ID de un lado; una plaza sin decidir (TBD, TBD Home) no es un equipo."""
    nombre = deporte.literal(datos.get('displayName') or datos.get('name'), 'equipo ESPN')
    if str(datos.get('id', '')).startswith('-') or re.fullmatch('TBD( Home| Away)?', nombre):
        return ('Por determinar' if nombre.startswith('TBD') else nombre), None
    if liga in SELECCIONES:
        nombre = re.sub(r'\s+(U-?21|sub-?21)$', '', nombre, flags=re.I)
        nombre = PAISES.get(nombre, nombre)
    return nombre, datos.get('uid')


def ronda(temporada, partido):
    codigo = temporada.get('slug')
    if not isinstance(codigo, str) or not codigo:
        return None
    dato = {'codigo': codigo, 'nombre': RONDAS.get(codigo),
            'ida_vuelta': {1: 'ida', 2: 'vuelta'}.get((partido.get('leg') or {}).get('value'))}
    return {k: v for k, v in dato.items() if v}


def partidos(anterior, pagina, liga, observado, *, deporte_id, tema, remoto=False):
    cabecera, eventos = validar(pagina, liga)
    fuente = 'espn-futbol' if deporte_id == 'soccer' else 'espn-baloncesto'
    base = 'https://www.espn.com/' + ('soccer/' if deporte_id == 'soccer' else 'nba/' if liga == 'nba' else 'wnba/')
    a = deporte.Agenda(anterior, fuente, 'ESPN', base, tema, observado, remoto)
    campeonato = a.grupo('liga_uid', cabecera['uid'], 'competicion', cabecera['name'],
                         codigo=CODIGOS.get(liga, liga))
    for e in eventos:
        competiciones = deporte.filas(e, 'competitions', 2)
        if len(competiciones) != 1:
            raise ValueError('Partido ESPN sin competición única')
        partido = competiciones[0]
        uid = deporte.literal(partido.get('uid'), 'UID de partido ESPN')
        if not uid.startswith(e['uid'] + '~c:'):
            raise ValueError('Partido ESPN fuera del espacio de su evento')
        temporada = e.get('season') or {}
        year = deporte.temporada(temporada.get('year'))
        liga_temporada = cabecera.get('season') or {}
        etiqueta = liga_temporada.get('displayName') if str(liga_temporada.get('year')) == year else year
        edicion = a.grupo('temporada', year, 'edicion', etiqueta or year,
            contexto={'liga': cabecera['uid']}, padre=campeonato, relacion='es_edicion_de')
        padre = edicion
        if temporada.get('type') is not None:
            padre = a.grupo('fase', str(temporada['type']), 'fase', temporada.get('slug') or str(temporada['type']),
                contexto={'liga': cabecera['uid'], 'temporada': year}, padre=edicion)
        lados = deporte.filas(partido, 'competitors', 2)
        if len(lados) != 2 or {p.get('homeAway') for p in lados} != {'home', 'away'}:
            raise ValueError('Partido ESPN sin dos lados acreditados')
        equipos = []
        for p in lados:
            nombre, uid = equipo(p.get('team') or {}, liga)
            equipos.append({'papel': 'local' if p['homeAway'] == 'home' else 'visitante',
                            'nombre': nombre, 'id': uid})
        url = enlace(e, base)
        bloques = {'neutral': partido['neutralSite']} if type(partido.get('neutralSite')) is bool else {}
        fase_torneo = ronda(temporada, partido) if liga in TORNEOS else None
        if fase_torneo:
            bloques['ronda_torneo'] = fase_torneo
        # «Local — Visitante», como FEB y LaLiga, no el «Visitante at Local» de ESPN.
        nombre = ' — '.join(q['nombre'] for q in sorted(equipos, key=lambda q: q['papel']))
        a.evento('event_uid', e['uid'], 'encuentro', nombre,
            comienzo(e, partido, liga), padre=padre, estado=estado(partido),
            sitio=partido.get('venue') or e.get('venue'), url=url, equipos=equipos, bloques=bloques or None)
    return a.terminar()
