"""Citas de una vez al año revisadas a mano (a_mano.json), sin red.

Para lo que no tiene una fuente que podamos leer. Corregir una fecha o poner los
finalistas es editar el JSON sin cambiar el `id`; una edición que no está, no se busca.
Lo anulado no se quita: lleva `"estado": "cancelado"` (o `aplazado`).
"""

from datetime import date
import json
from pathlib import Path

from . import deporte, tiempos


FICHERO = Path(__file__).with_name('a_mano.json')
LIGAS = {'dakar': ('Dakar', 'automovilismo'),
         'supercopa-femenina': ('Supercopa de España femenina', 'futbol')}
PENDIENTE = 'Por determinar'
ESTADOS = ('programado', 'aplazado', 'cancelado')
CLAVES = {'id', 'inicio', 'estado', 'recinto', 'municipio', 'pais'}


def _texto(valor, campo):
    if not isinstance(valor, str) or not valor.strip():
        raise ValueError('Cita a mano sin ' + campo)


def cargar():
    return json.loads(FICHERO.read_text(encoding='utf-8'))


def ediciones(proveedor):
    """Las dadas de alta; con el fichero roto, None: el fallo lo cuenta `recoger`, solo aquí."""
    try:
        return set(cargar()[proveedor])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _comprobar(e):
    """Una errata al editar no llega a publicarse."""
    sobran = e.keys() - CLAVES - ({'equipos', 'ronda'} if 'equipos' in e else {'nombre'})
    if sobran:  # Un «estdao» publicaría como programado lo cancelado.
        raise ValueError(f'Cita a mano con claves desconocidas: {e["id"]}, {sorted(sobran)}')
    if e.get('estado', 'programado') not in ESTADOS or not isinstance(e.get('inicio'), str):
        raise ValueError('Cita a mano con estado o inicio inválido: ' + str(e['id']))
    if 'equipos' in e:
        if not isinstance(e['equipos'], list) or len(e['equipos']) != 2:
            raise ValueError('Partido a mano sin dos equipos: ' + str(e['id']))
        for nombre in (*e['equipos'], e.get('ronda')):
            _texto(nombre, 'equipo o ronda: ' + str(e['id']))
        tiempos.instante(e['inicio'])
    else:
        _texto(e.get('nombre'), 'nombre: ' + str(e['id']))
        if len(e['inicio']) != 10:
            raise ValueError('Cita a mano de un día con hora: ' + str(e['id']))
        date.fromisoformat(e['inicio'])


def validar(pagina, proveedor, temporada=None):
    year = deporte.temporada(temporada or pagina.get('year'))
    if pagina.get('competicion') != proveedor or str(pagina.get('year')) != year:
        raise ValueError('Citas a mano de otra competición o edición')
    eventos = list(deporte.unicos(deporte.filas(pagina, 'eventos', 100), 'id'))
    for e in eventos:
        _comprobar(e)
    if not eventos or any(not e['inicio'].startswith(year) for e in eventos):
        raise ValueError('Citas a mano vacías o fuera de su año')
    return year, eventos


def recoger(temporada, proveedor):
    year = deporte.temporada(temporada)
    altas = cargar()[proveedor]
    if year not in altas:
        raise ValueError('Edición sin dar de alta en a_mano.json')
    datos = altas[year]
    pagina = {**datos, 'competicion': proveedor, 'year': year}
    validar(pagina, proveedor, year)
    return pagina, datos['url']


def describir(pagina, url=None, *, proveedor):
    year, eventos = validar(pagina, proveedor)
    dias = [e['inicio'][:10] for e in eventos]
    completo = not any(PENDIENTE in e.get('equipos', ()) and e.get('estado') != 'cancelado' for e in eventos)
    return {'referencia': year, 'seleccion': {'year': year}, 'etiqueta': year,
        'inicio': min(dias), 'fin': max(dias),
        'evidencia': {'url': url or pagina['url'], 'campos': ['eventos.id', 'eventos.inicio'], 'revisado': pagina['revisado']},
        'fin_confirmado': True, 'cobertura_completa': True, 'fases_completas': True, 'programa_completo': completo}


def importar(anterior, pagina, observado, url=None, temporada=None, *, proveedor):
    year, eventos = validar(pagina, proveedor, temporada)
    nombre, tema = LIGAS[proveedor]
    a = deporte.Agenda(anterior, proveedor, nombre + ' (revisado a mano)', pagina['url'], tema, observado, bool(url))
    competicion = a.grupo('competicion', proveedor, 'competicion', nombre, codigo=proveedor)
    edicion = a.grupo('temporada', year, 'edicion', pagina['nombre'], padre=competicion, relacion='es_edicion_de')
    for e in eventos:
        sitio = {'name': e.get('recinto'), 'city': e.get('municipio'), 'country': e.get('pais')}
        zona = 'Europe/Madrid' if len(e['inicio']) > 10 else None
        comun = {'padre': edicion, 'estado': e.get('estado', 'programado'), 'sitio': sitio, 'url': pagina['url']}
        identidad = year + '/' + e['id']
        if 'equipos' in e:
            equipos = [{'papel': papel, 'nombre': n} for papel, n in zip(('local', 'visitante'), e['equipos'], strict=True)]
            a.evento('evento', identidad, 'encuentro', ' — '.join(e['equipos']),
                deporte.intervalo(e['inicio'], zona=zona), equipos=equipos,
                bloques={'ronda_torneo': {'codigo': e['ronda'], 'nombre': e['ronda']}}, **comun)
        else:
            a.evento('evento', identidad, 'actividad_continua', nombre + ' — ' + e['nombre'],
                deporte.dias(e['inicio'], e['inicio']), **comun)
    return a.terminar()
