"""Agenda de ligas, copas y selecciones: partidos y equipos mínimos, sin resultados."""

from . import espn


def importar(anterior, pagina, liga, observado, url=None):
    if ('soccer', liga) not in espn.COLECCIONES.values():
        raise ValueError('Liga de fútbol fuera del alcance')
    return espn.partidos(anterior, pagina, liga, observado,
                         deporte_id='soccer', tema='futbol', remoto=bool(url))
