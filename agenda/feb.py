"""Importación de una extracción FEB revisada, sin cliente HTTP ni publicación.

El HTML retenido está recortado: no se presenta como un parser del portal.
La muestra declara qué hechos se extrajeron y guarda sus fragmentos originales.
"""

from copy import deepcopy
from datetime import date, datetime

from . import nucleo, tiempos
from .competiciones import COMPETICIONES as CATALOGO


FUENTE = 'feb'
# Código de consulta por competición: el nombre de colección del control de temporadas.
CODIGOS = {x['feb']['id']: c for c, x in CATALOGO.items() if 'feb' in x}
FUENTES = {FUENTE: {'nombre': 'Federación Española de Baloncesto',
    'url': 'https://baloncestoenvivo.feb.es/', 'atribucion': 'FEB', 'licencia': None,
    'condiciones': 'Muestra de investigación; recogida sistemática y republicación pendientes',
    'capacidades': ['calendario', 'resultados', 'clasificaciones'],
    'modo': 'extraccion_revisada'}}


def importar(anterior, muestra, observado):
    if muestra.get('version_muestra') != 1 or muestra.get('proveedor') != FUENTE:
        raise ValueError('Se requiere una extracción FEB revisada v1')
    c = nucleo.Constructor(anterior)
    c.n['fuentes'].update(deepcopy(FUENTES))
    recogida = muestra.get('modo') == 'recogida_html'
    if recogida:
        c.n['fuentes'][FUENTE]['modo'] = 'recogida_manual'
        c.n['fuentes'][FUENTE]['condiciones'] = 'Recogida manual; republicación y automatización periódica pendientes'
    doc = c.documento(FUENTE, muestra, url=muestra.get('url'),
        clase='recogida_html' if recogida else 'extraccion_revisada_con_fragmentos')
    g, t, f = (muestra[k] for k in ('competicion', 'edicion', 'fase'))
    if any(not isinstance(x['id'], str) or not x['id'].isdigit() for x in (g, t, f)):
        raise ValueError('IDs FEB literales inválidos')
    if not muestra.get('fragmentos') or not muestra.get('fecha_captura_original'):
        raise ValueError('Extracción sin evidencia retenida ni fecha original')
    date.fromisoformat(muestra['fecha_captura_original'])

    def entidad(tipo_externo, datos, contexto, tipo, clase, ruta):
        return c.entidad(FUENTE, tipo_externo, datos['id'], contexto, tipo, clase,
                         {'es': datos['nombre']}, doc, ruta, observado)

    competicion, eg = entidad('competicion', g, {}, 'agrupacion', 'competicion', '/competicion')
    c.tema(competicion, 'baloncesto', eg, 'feb:competicion-baloncesto-v1')
    edicion, et = entidad('temporada', t, {'g': g['id']}, 'agrupacion', 'edicion', '/edicion')
    fase, ef = entidad('fase', f, {'g': g['id'], 't': t['id']}, 'agrupacion', 'fase', '/fase')
    c.relacion('es_edicion_de', edicion, competicion, et)
    c.relacion('es_parte_de', fase, edicion, ef)
    for indice, p in enumerate(muestra['partidos']):
        ruta = f'/partidos/{indice}'
        inicio = datetime.strptime(p['fecha_hora'], '%d/%m/%Y - %H:%M') if p.get('fecha_hora') else None
        # Los encuentros jugados del calendario general no declaran la hora.
        # La fecha de jornada tampoco demuestra el día concreto del encuentro.
        cuando = {'inicio': tiempos.extremo(inicio.date().isoformat(), inicio.time().isoformat())
                            if inicio else tiempos.extremo(),
                  'fin': tiempos.extremo(), 'fin_exclusivo': None, 'horario_textual': p['fecha_hora']}
        nombres = [p[lado]['nombre'] for lado in ('local', 'visitante')]
        evento, ep = c.entidad(FUENTE, 'partido', p['id'], {}, 'evento', 'encuentro',
            {'es': ' — '.join(nombres)}, doc, ruta, observado, bloques={
                'programacion': {'cuando': cuando, 'programacion': 'desconocido', 'ejecucion': 'desconocido'},
                'lugar': deepcopy(p.get('pista')),
                'url_evento': f'https://baloncestoenvivo.feb.es/partido/{p["id"]}'})
        c.relacion('pertenece_a', evento, fase, ep)
        c.tema(evento, 'baloncesto', ep, 'feb:flujo-baloncesto-revisado-v1')
        participaciones = []
        for lado in ('local', 'visitante'):
            datos, participante = p[lado], None
            if datos.get('id'):
                participante, _ = entidad('equipo', datos, {}, 'participante', 'equipo', ruta + '/' + lado)
            participaciones.append(c.participar(evento, 'feb:' + lado, participante,
                datos['nombre'], lado, ep))
        # Un 0-0 de ficha pendiente no basta. Solo se importa el marcador
        # contrastado en resultados; no se deduce la condición FINAL.
        marcador = p.get('marcador_resultados')
        if marcador is not None:
            if len(marcador) != 2:
                raise ValueError('Marcador FEB incompleto')
            rid = nucleo.identificador('resultado-feb', doc, p['id'])
            lineas = lambda valores: [{'participacion': i, 'metricas': {'baloncesto.puntos': v}}
                                       for i, v in zip(participaciones, valores)]
            parciales = []
            for orden, cuarto in enumerate(p.get('cuartos', []), 1):
                if len(cuarto) != 2:
                    raise ValueError('Cuarto FEB incompleto')
                parciales.append({'id': str(orden), 'tipo': 'cuarto', 'orden': orden,
                                  'padre': None, 'lineas': lineas(cuarto)})
            c.n['resultados'][rid] = {'id': rid, 'evento': evento, 'observacion': ep,
                'condicion': 'desconocido', 'condicion_original': 'marcador en vista de resultados',
                'lineas': lineas(marcador), 'parciales': parciales, 'ganador': None}
            c.n['observaciones'][ep]['bloques']['resultado'] = rid
    tabla = muestra.get('clasificacion')
    if tabla:
        _, ec = c.entidad(FUENTE, 'tabla_clasificacion', f['id'], {'g': g['id'], 't': t['id']},
            'agrupacion', 'fase', {'es': f['nombre']}, doc, '/clasificacion', observado,
            identidad=fase['id'])
        cid = nucleo.identificador('clasificacion-feb', doc, g['id'], t['id'], f['id'])
        filas = []
        for orden, fila in enumerate(tabla['filas'], 1):
            participante = None
            if fila.get('id'):
                participante, _ = entidad('equipo', fila, {}, 'participante', 'equipo',
                                           f'/clasificacion/filas/{orden - 1}')
            filas.append({'participante': participante, 'literal': fila['nombre'],
                'posicion': fila.get('posicion'), 'orden': orden, 'metricas': deepcopy(fila['metricas'])})
        c.n['clasificaciones'][cid] = {'id': cid, 'ambito': fase, 'observacion': ec,
            'corte': None, 'jornada': None,
            'alcance': 'tabla_observada' if recogida else 'muestra_parcial', 'filas': filas}
        c.n['observaciones'][ec]['bloques']['clasificacion'] = cid
    return c.terminar()


def importar_agenda(anterior, muestra, observado):
    """Extracción de citas: no persiste fragmentos HTML, tanteos ni tablas."""
    from . import deporte
    from .feb_html import COMPETICIONES
    if not isinstance(muestra, dict) or muestra.get('version_muestra') != 1 or muestra.get('proveedor') != FUENTE:
        raise ValueError('Se requiere una extracción FEB revisada v1')
    g, t, f = (muestra.get(k) or {} for k in ('competicion', 'edicion', 'fase'))
    if g.get('id') not in COMPETICIONES or any(not str(x.get('id', '')).isdigit() for x in (g, t, f)):
        raise ValueError('Competición, temporada o fase FEB fuera del alcance')
    deporte.temporada(t['id'])
    a = deporte.Agenda(anterior, FUENTE, FUENTES[FUENTE]['nombre'], FUENTES[FUENTE]['url'],
                       'baloncesto', observado, muestra.get('modo') in ('recogida_html', 'agenda_html'))
    competicion = a.grupo('competicion', g['id'], 'competicion', g.get('nombre'), codigo=CODIGOS[g['id']])
    edicion = a.grupo('temporada', t['id'], 'edicion', t.get('nombre'), contexto={'g': g['id']},
                     padre=competicion, relacion='es_edicion_de')
    partidos = []
    for seccion in (muestra, *muestra.get('otras_fases', ())):
        f = seccion.get('fase') or {}
        if not str(f.get('id', '')).isdigit():
            raise ValueError('Fase FEB sin identidad')
        fase = a.grupo('fase', f['id'], 'fase', f.get('nombre'),
                       contexto={'g': g['id'], 't': t['id']}, padre=edicion)
        partidos += [{**p, 'padre': fase} for p in deporte.filas(seccion, 'partidos', 1000)]
    for p in deporte.unicos(partidos, 'id'):
        if not str(p['id']).isdigit():
            raise ValueError('ID de partido FEB inválido')
        inicio = datetime.strptime(p['fecha_hora'], '%d/%m/%Y - %H:%M') if p.get('fecha_hora') else None
        cuando = {'inicio': tiempos.extremo(), 'fin': tiempos.extremo(), 'fin_exclusivo': None,
                  'horario_textual': None}
        if inicio:
            # FEB da la hora peninsular también en sedes canarias. Una hora
            # inexistente o repetida por el cambio de hora deja el día y el texto.
            dia = inicio.date().isoformat()
            cuando['inicio'] = tiempos.hora_local(dia, inicio.time().isoformat(), 'Europe/Madrid')
            if not cuando['inicio']:
                cuando['inicio'], cuando['horario_textual'] = tiempos.extremo(dia), p['fecha_hora']
        lados = [p.get(lado) or {} for lado in ('local', 'visitante')]
        nombres = [deporte.literal(e.get('nombre'), 'equipo FEB') for e in lados]
        equipos = [{'papel': lado, 'nombre': nombre, 'id': equipo.get('id')}
                   for lado, equipo, nombre in zip(('local', 'visitante'), lados, nombres)]
        a.evento('partido', p['id'], 'encuentro', ' — '.join(nombres), cuando,
            padre=p['padre'], sitio=p.get('pista'), url=f'https://baloncestoenvivo.feb.es/partido/{p["id"]}',
            # Un horario que desaparece se conserva; uno retirado («Por determinar»), no.
            conservar_fecha=not p.get('por_determinar'), equipos=equipos)
    return a.terminar()
