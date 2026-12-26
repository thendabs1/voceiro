"""Fuentes de agenda seleccionadas; el contraste nunca cambia la autoridad."""

from datetime import date

from . import blacktop, deporte, deportes, espn, motogp, temporadas, tiempos
from .competiciones import TEMPORADAS


# Cambiar de principal es una decisión de configuración, no una reacción a errores.
PRINCIPALES = {c: x['fuente'] for c, x in TEMPORADAS.items() if 'reserva' in x}
OFICIALES = {'formula1': 'oficial_f1', 'wta': 'oficial_wta',
             'laliga-primera': 'oficial_laliga', 'laliga-segunda': 'oficial_laliga',
             'formula2': 'oficial_fia', 'formula3': 'oficial_fia', 'ihf': 'oficial_ihf',
             'euroliga': 'oficial_baloncesto', 'eurocup': 'oficial_baloncesto', 'acb': 'oficial_baloncesto',
             'copa-acb': 'oficial_baloncesto',
             # No es oficial, pero se recoge igual: una temporada por petición.
             'fotmob-primera-federacion': 'fotmob', 'fotmob-segunda-federacion': 'fotmob',
             'fiba-bcl': 'oficial_fiba', 'fiba-euroliga-femenina': 'oficial_fiba',
             'fiba-clasificacion-mundial': 'oficial_fiba', 'fiba-eurobasket-femenino': 'oficial_fiba',
             'dakar': 'a_mano', 'supercopa-femenina': 'a_mano'}
POR_LIGA = ('oficial_fia', 'oficial_baloncesto', 'oficial_fiba', 'fotmob', 'a_mano')  # Un adaptador, varias ligas.


def principal(coleccion):
    return PRINCIPALES.get(coleccion, temporadas.CATALOGO[coleccion][1])


def modo(proveedor):
    return 'fecha' if proveedor in espn.COLECCIONES else 'temporada'


def por_meses(proveedor):
    """Si una petición trae el mes entero; la cobertura sigue siendo de cada día."""
    return proveedor in espn.POR_MESES


def repartir(proveedor, pagina, dias):
    """La página con solo las citas de esos días, y el día de cada una por su ID externo.

    Lo que cae fuera (ya jugado o de otra temporada) no se importa.
    """
    espn.validar(pagina, espn.COLECCIONES[proveedor][1])
    por_dia = {e['uid']: espn.dia(e) for e in pagina['events']}
    return ({**pagina, 'events': [e for e in pagina['events'] if por_dia[e['uid']] in dias]}, por_dia)


def fuente_nucleo(proveedor):
    if proveedor.startswith('laliga-'):
        return 'laliga'
    deporte_espn = espn.COLECCIONES.get(proveedor, (None,))[0]
    if deporte_espn == 'soccer':
        return 'espn-futbol'
    if deporte_espn == 'basketball':
        return 'espn-baloncesto'
    if proveedor.startswith('feb-'):
        return 'feb'
    if proveedor.startswith('fotmob-'):
        return 'fotmob'
    return proveedor


def _oficial(proveedor):
    from importlib import import_module
    return import_module('.' + OFICIALES[proveedor], __package__)


def _extra(proveedor):
    if proveedor.startswith('laliga-'):
        return {'competicion': proveedor.removeprefix('laliga-')}
    return {'proveedor': proveedor} if OFICIALES[proveedor] in POR_LIGA else {}


def recoger(proveedor, *, temporada=None, fecha=None, inicio=None, fin=None, jornadas=()):
    if proveedor in OFICIALES:
        modulo = _oficial(proveedor)
        if proveedor.startswith('laliga-'):
            return modulo.recoger(temporada, competicion=proveedor.removeprefix('laliga-'),
                                  inicio=inicio, fin=fin, jornadas=jornadas)
        if proveedor == 'formula1':
            return modulo.recoger(temporada, inicio=inicio, fin=fin)
        return modulo.recoger(temporada, **_extra(proveedor))
    return deportes.recoger(proveedor, temporada=temporada, fecha=fecha)


def ediciones(proveedor):
    """Años dados de alta a mano, o None si el proveedor los descubre solo."""
    if OFICIALES.get(proveedor) == 'a_mano':
        return _oficial(proveedor).ediciones(proveedor)
    if OFICIALES.get(proveedor) == 'oficial_fiba':
        return set(_oficial(proveedor).EDICIONES[proveedor]) if proveedor in _oficial(proveedor).EDICIONES else None
    return set(_oficial(proveedor).EDICIONES) if proveedor == 'ihf' else None


def primer_ano(proveedor, hoy):
    """La temporada más antigua que se busca: una liga de otoño sigue abierta hasta junio."""
    return hoy.year - (OFICIALES.get(proveedor) in ('oficial_baloncesto', 'oficial_fiba', 'fotmob') and hoy.month < 7)


def limitado_a_ventana(proveedor, recurso):
    """Si `recoger` pide ese recurso solo para la ventana (inicio..fin).

    LaLiga trae las jornadas de la ventana y F1 los programas de sus GP; el
    calendario de F1, F2, F3, MotoGP o WRC llega entero y cualquier ausencia cuenta.
    """
    return proveedor.startswith('laliga-') or (proveedor == 'formula1' and recurso.startswith('programa:'))


def sustituye_sesiones(proveedor):
    """Si su importación retira citas: sesiones que un GP ya no trae, terceros partidos de FIBA."""
    return proveedor in motogp.CATEGORIAS or OFICIALES.get(proveedor) == 'oficial_fiba'


def importar(anterior, proveedor, pagina, observado, url=None, temporada=None):
    if proveedor in OFICIALES:
        return _oficial(proveedor).importar(anterior, pagina, observado, url=url, temporada=temporada,
                                            **_extra(proveedor))
    return deportes.importar(anterior, proveedor, pagina, observado, url=url, temporada=temporada)


def describir(proveedor, pagina, url=None):
    if proveedor in OFICIALES:
        alcance = _oficial(proveedor).describir(pagina, url=url, **_extra(proveedor))
        if proveedor.startswith('laliga-'):
            alcance['seleccion_valida'] = any(p.get('partidos') for p in pagina.get('paginas', []))
        return alcance
    base = {'fin_confirmado': False, 'cobertura_completa': False,
            'fases_completas': False, 'programa_completo': False,
            'evidencia': {'url': url, 'proveedor': proveedor}}
    if proveedor in espn.COLECCIONES:
        _, liga = espn.COLECCIONES[proveedor]
        cabecera, eventos = espn.validar(pagina, liga)
        season = cabecera.get('season') or {}
        years = {deporte.temporada(e['season']['year']) for e in eventos
                 if isinstance(e.get('season'), dict) and e['season'].get('year') is not None}
        year = deporte.temporada(season['year']) if season.get('year') is not None else (
            next(iter(years)) if len(years) == 1 else None)
        if year is None or years - {year}:
            raise ValueError('ESPN no acredita una temporada única para la selección')
        # Los límites amplios de ESPN organizan su API; no prueban que la lista
        # de días contenga todas las fases ni que ese día cierre el campeonato.
        base.update(referencia=year, seleccion={'year': year}, etiqueta=season.get('displayName') or year,
            inicio=None, fin=None,
            limites_proveedor=espn.limites(season, liga))
        return base
    if proveedor.startswith('feb-'):
        year = deporte.temporada((pagina.get('edicion') or {}).get('id'))
        base.update(referencia=year, seleccion={'year': year,
            'competicion': (pagina.get('competicion') or {}).get('id'),
            'fase': (pagina.get('fase') or {}).get('id')},
            etiqueta=(pagina.get('edicion') or {}).get('nombre') or year,
            seleccion_valida=bool(pagina.get('partidos')))
        # Las dos páginas actuales acreditan esa fase, no todos los playoffs.
        return base
    if proveedor in motogp.CATEGORIAS:
        # Moto2 y Moto3 solo cuentan los GP con sesiones suyas, como al importar.
        gps = [e for e in pagina if e.get('kind') == 'GP'
               and (proveedor == 'motogp' or motogp.sesiones(e, proveedor))]
        years = {deporte.temporada((e.get('season') or {}).get('year')) for e in gps}
        if len(years) != 1:
            raise ValueError(motogp.CATEGORIAS[proveedor] + ' no acredita una temporada única con GP')
        year = next(iter(years))
        dias = [deporte.dias(e.get('date_start'), e.get('date_end'),
                            zona=deporte.zona_iana(e.get('time_zone'))) for e in gps]
        completos = all(d['inicio']['fecha'] and d['fin']['fecha'] for d in dias)
        programa = all(motogp.PROGRAMAS[proveedor] <= motogp.tipos_programa(e, proveedor) for e in gps)
        base.update(referencia=year, seleccion={'year': year},
            inicio=min((d['inicio']['fecha'] for d in dias if d['inicio']['fecha']), default=None),
            fin=max((d['fin']['fecha'] for d in dias if d['fin']['fecha']), default=None),
            fin_confirmado=completos, cobertura_completa=True, fases_completas=True, programa_completo=programa)
        return base
    if proveedor == 'ocblacktop-wrc':
        year = deporte.temporada(pagina.get('year'))
        rallies = deporte.filas(pagina, 'rallies', 100)
        # Sin roundCount (OCBlacktop dejó de enviarlo), rondas 1..N seguidas
        # valen como selección, pero no acreditan que no falte una última.
        rondas = sorted(r.get('round') for r in rallies if type(r.get('round')) is int)
        seguidas = bool(rallies) and rondas == list(range(1, len(rallies) + 1))
        completos = seguidas and blacktop.total_cuadra(pagina, rallies)
        fechas = all(r.get('dateStart') and r.get('dateEnd') and
                     len(r['dateStart']) == len(r['dateEnd']) == 10 for r in rallies)
        base.update(referencia=year, seleccion={'year': year},
            inicio=min((r.get('dateStart') for r in rallies if r.get('dateStart')), default=None),
            fin=max((r.get('dateEnd') for r in rallies if r.get('dateEnd')), default=None),
            fin_confirmado=completos and fechas, cobertura_completa=completos,
            fases_completas=completos, programa_completo=completos and fechas, seleccion_valida=seguidas)
        return base
    raise ValueError('Proveedor de agenda desconocido')


def comprobar_temporada(t, alcance):
    if str(alcance['referencia']) != t['referencia']:
        raise ValueError('La respuesta corresponde a otra temporada; no se amplía la cobertura')
    seleccion = t['seleccion']
    if seleccion.get('competicion') and alcance['seleccion'].get('competicion') != seleccion['competicion']:
        raise ValueError('La respuesta corresponde a otra competición')
