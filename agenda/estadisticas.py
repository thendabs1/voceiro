"""Citas por semana de cada deporte y competición, con su historia.

Parte de la lectura ya preparada (`lectura.preparar`), que decide qué días ocupa
cada cita y descarta canceladas y aplazadas: así cuenta lo mismo que la API.
Contrato de los dos JSON en README.md, «Estadísticas de citas».
"""

from collections import defaultdict
from datetime import date, datetime, timedelta
import json
from zoneinfo import ZoneInfo

from .competiciones import COMPETICIONES

ZONA = 'Europe/Madrid'
UNIDADES = {'futbol': 'partidos', 'baloncesto': 'partidos', 'balonmano': 'partidos',
            'atletismo': 'pruebas', 'tenis': 'torneos', 'motor': 'carreras'}
# Actos de atletismo que no son una prueba (atletismo_bloque.ACTIVIDADES).
NO_COMPETICION = {'tecnificacion', 'formacion', 'institucional'}
SEMANAS_ANTES, SEMANAS = 6, 28
# Una semana se cierra a los tres días de acabar. Si falta una fuente, se espera hasta 30:
# la lectura llega 45 días atrás, y quedan nueve de margen por si no hay pasada.
CIERRE, ESPERA = 3, 30
JSON_PUBLICO, JSON_HISTORIA = 'estadisticas-agenda.json', 'estadisticas-agenda-historia.json'


def _lunes(dia):
    d = date.fromisoformat(dia)
    return (d - timedelta(days=d.weekday())).isoformat()


def _mas(dia, n):
    return (date.fromisoformat(dia) + timedelta(days=n)).isoformat()


def _deporte(codigo):
    return COMPETICIONES.get(codigo, {}).get('deporte')


def contar(preparada):
    """Citas de la lectura, {competición: {id: días}}, y hasta qué día llega cada fuente en cada una.

    Solo cuenta lo que pertenece a una competición del catálogo: deja fuera los
    cursos y lo que lleva «deportes» sin más.
    """
    hoy = datetime.fromisoformat(preparada['generado']).astimezone(ZoneInfo(ZONA)).date().isoformat()
    facetas = defaultdict(lambda: defaultdict(set))
    for evento, tipo, valor in preparada['facetas']:
        if tipo in ('circuito', 'actividad', 'fuente'):
            facetas[evento][tipo].add(valor)
    dias = defaultdict(set)
    for zona, desde, hasta, evento in preparada['activos']:
        # Un tramo sin fecha es una cita con la fecha pendiente.
        if (desde and zona in ('*', ZONA) and facetas[evento]['circuito'] & COMPETICIONES.keys()
                and not facetas[evento]['actividad'] & NO_COMPETICION):
            # Los tramos llegan a meses enteros; la API, solo de `desde` a `hasta`.
            desde, hasta = max(desde, preparada['desde']), min(hasta, preparada['hasta'])
            while desde < hasta:
                dias[evento].add(desde)
                desde = _mas(desde, 1)
    citas, fuentes = defaultdict(dict), defaultdict(dict)
    for evento, x in facetas.items():
        for c in x['circuito'] & COMPETICIONES.keys():
            if dias[evento]:
                citas[c][evento] = dias[evento]
            # Una fuente que solo trae canceladas no falta: '' si no tiene ninguna cita viva.
            for f in x['fuente']:
                fuentes[c][f] = max(fuentes[c].get(f, ''), max(dias[evento], default=''))
    return {'hoy': hoy, 'desde': preparada['desde'], 'citas': dict(sorted(citas.items())), 'fuentes': dict(fuentes)}


def _cifras(citas, semana, conocidos):
    """[citas, [lunes..domingo]], con None en los días sin citas que no se conocen; None si son todos."""
    dias = [sum(d in x for x in citas.values()) or (0 if d in conocidos else None) for d in semana]
    return None if all(n is None for n in dias) else [len(citas), dias]


def _incompletas(historia, recuento, deporte, lunes):
    """Competiciones a las que les falta entera una fuente que tenía citas de esa semana en adelante."""
    return {c for c, ficha in historia['competiciones'].items() if _deporte(c) == deporte
            for f, (_, ultimo) in ficha['fuentes'].items()
            if ultimo >= lunes and f not in recuento['fuentes'].get(c, {})}


def _enlace(historia, recuento, deporte):
    """{competición: primer día sin cerrar}, si se conocía el domingo de la última semana cerrada.

    Con él, un parón más largo que la lectura sigue siendo de ceros mientras haya
    citas por delante. Si quedó un hueco sin leer en medio, no vale.
    """
    ultima = max((s for s, x in historia['semanas'].items() if deporte in x), default='')
    if not ultima or _mas(ultima, 7) < recuento['desde']:
        return {}
    cifras = historia['semanas'][ultima][deporte]['competiciones']
    return {c: _mas(ultima, 7) for c, (_, dias) in cifras.items() if dias[6] is not None}


def _semana(historia, recuento, deporte, lunes):
    """Cifras de una semana en esta lectura: {total, competiciones}. None si no se conoce ningún día.

    Un día sin citas solo es cero si la competición tiene citas antes (o enlaza con lo
    cerrado) y después. El total se cuenta de una vez: una prueba de dos federaciones
    está en las dos. Si falta una fuente, no hay ceros ni en su competición ni en el total.
    """
    incompletas = _incompletas(historia, recuento, deporte, lunes)
    enlace = _enlace(historia, recuento, deporte)
    semana = [_mas(lunes, i) for i in range(7)]
    competiciones, todas, conocidos = {}, {}, set()
    for c, citas in recuento['citas'].items():
        if _deporte(c) != deporte:
            continue
        primero, ultimo = min(map(min, citas.values())), max(map(max, citas.values()))
        primero = min(primero, enlace.get(c, primero))
        sabidos = set() if c in incompletas else {d for d in semana if primero <= d <= ultimo}
        propias = {i: x for i, x in citas.items() if not x.isdisjoint(semana)}
        if cifras := _cifras(propias, semana, sabidos):
            competiciones[c] = cifras
            todas.update(propias)
            conocidos |= sabidos
    total = _cifras(todas, semana, set() if incompletas else conocidos)
    return {'total': total, 'competiciones': competiciones} if total else None


def _validar(h):
    """Ante una historia que no se entiende, mejor fallar que escribir encima."""
    try:
        fechas = [h['desde'], *h['semanas'], *(s for s, _ in h['pendientes'])]
        for x in h['competiciones'].values():
            fechas += [x['alta'], *(d for alta, ultimo in x['fuentes'].values() for d in (alta, ultimo or alta))]
        for d in fechas:
            date.fromisoformat(d)
        bien = h['version'] == 1
        for s, deportes in h['semanas'].items():
            for x in deportes.values():
                cifras = list(x['competiciones'].values())
                bien = (bien and s == _lunes(s) and x['competiciones'].keys() <= h['competiciones'].keys()
                        and all(len(dias) == 7 and max(d or 0 for d in dias) <= n <= sum(d or 0 for d in dias)
                                for n, dias in [x['total'], *cifras])
                        and max(n for n, _ in cifras) <= x['total'][0] <= sum(n for n, _ in cifras))
    except (AttributeError, KeyError, TypeError, ValueError):
        bien = False
    if not bien:
        raise ValueError('Historia de estadísticas ilegible o de otra versión')


def actualizar(historia, recuento):
    """Historia con las semanas que toca cerrar; no modifica la recibida. None: la primera vez.

    Cada semana de un deporte se cierra una vez, con las cifras de esta lectura, y no
    se vuelve a tocar. Lo que no está cerrado sale siempre de la lectura del día.
    """
    hoy = recuento['hoy']
    if not recuento['citas']:
        raise ValueError('La lectura no trae ninguna cita deportiva')
    nueva = json.loads(json.dumps(historia or {'version': 1, 'desde': hoy, 'competiciones': {}, 'semanas': {},
                                                 'pendientes': []}))
    fichas = nueva['competiciones']
    for c, fuentes in sorted(recuento['fuentes'].items()):
        if c in recuento['citas']:
            fichas.setdefault(c, {'alta': hoy, 'fuentes': {}})
        for f, ultimo in sorted(fuentes.items()):
            conocida = fichas.get(c, {'fuentes': {}})['fuentes'].get(f)
            if ultimo or conocida:  # Sin citas vivas ya no se espera nada de ella.
                fichas[c]['fuentes'][f] = [conocida[0] if conocida else hoy, ultimo]
    s = _lunes(_mas(recuento['desde'], 6))
    for lunes, d in nueva['pendientes']:
        if lunes < s:
            print(f'::warning::[agenda] Estadísticas: {d}, semana del {lunes}: la lectura ya no llega y queda sin cerrar')
    nueva['pendientes'] = []
    while (domingo := _mas(s, 6)) <= _mas(hoy, -CIERRE):
        for d in UNIDADES:
            if d in nueva['semanas'].get(s, {}):
                continue
            falta = _incompletas(nueva, recuento, d, s)
            cifras = None if falta and domingo > _mas(hoy, -ESPERA) else _semana(nueva, recuento, d, s)
            if cifras:
                nueva['semanas'].setdefault(s, {})[d] = cifras
            elif falta:
                nueva['pendientes'].append([s, d])
        s = _mas(s, 7)
    return nueva


def componer(historia, recuento, generado):
    """JSON de la pantalla «Agenda»: 28 semanas, con null donde no hay calendario."""
    hoy, cerradas = recuento['hoy'], historia['semanas']
    inicio = _mas(_lunes(hoy), -7 * SEMANAS_ANTES)
    lunes = [_mas(inicio, 7 * i) for i in range(SEMANAS)]
    # La lectura puede empezar a mitad de la primera semana: a medias no se enseña.
    semanas = {d: {**{s: _semana(historia, recuento, d, s) for s in lunes if s >= recuento['desde']},
                   **{s: x[d] for s, x in cerradas.items() if d in x}} for d in UNIDADES}

    def serie(cifras, citas):
        """`cifras`, {lunes: [citas, días]} de todo lo cerrado y lo que se enseña."""
        conocidos = {_mas(s, i) for s, v in cifras.items() if v for i, n in enumerate(v[1]) if n is not None}
        # Más allá de las 28 semanas solo se mira la última cita.
        conocidos |= {ultimo for x in citas.values() if (ultimo := max(x)) >= hoy}
        valores = [cifras.get(s) for s in lunes]
        return {'desde': min(conocidos, default=None), 'hasta': max(conocidos, default=None),
                'por_venir': sum(max(x) >= hoy for x in citas.values()),
                'semanas': [v and v[0] for v in valores], 'dias': [v and v[1] for v in valores]}

    competiciones, deportes = {}, {}
    for c, meta in COMPETICIONES.items():
        if c not in historia['competiciones']:
            continue
        ficha = historia['competiciones'][c]
        x = serie({s: v['competiciones'].get(c) for s, v in semanas[meta['deporte']].items() if v},
                  recuento['citas'].get(c, {}))
        # Terminada hace tiempo y sin calendario nuevo: no aporta ninguna semana.
        if all(v is None for v in x['semanas']) and not x['por_venir']:
            continue
        competiciones[c] = {'nombre': meta.get('corto') or meta['nombre'], 'deporte': meta['deporte'],
                            'alta': ficha['alta'], 'fuentes': {f: alta for f, (alta, _) in ficha['fuentes'].items()}, **x}
    for d, unidad in UNIDADES.items():
        propias = [c for c in competiciones if competiciones[c]['deporte'] == d]
        if propias:
            deportes[d] = {'unidad': unidad, 'competiciones': propias,
                           **serie({s: v['total'] for s, v in semanas[d].items() if v},
                                   {i: x for c in propias for i, x in recuento['citas'].get(c, {}).items()})}
    return {'version': 1, 'generado': generado, 'hoy': hoy, 'zona': ZONA, 'historia_desde': historia['desde'],
            'semanas': lunes, 'deportes': deportes, 'competiciones': competiciones}


def _json(v):
    return json.dumps(v, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()


def _leer(cliente, clave):
    """Bytes del objeto, o None solo si R2 dice que no existe."""
    from cosecha import r2
    try:
        return cliente.get_object(Bucket=r2.R2_BUCKET, Key=clave)['Body'].read()
    except Exception as e:
        if r2._codigo_r2(e) in ('404', 'NoSuchKey'):
            return None
        raise


def _publicar(preparada, cliente):
    from cosecha import r2
    cuerpo = _leer(cliente, JSON_HISTORIA)
    if cuerpo is not None:
        historia = json.loads(cuerpo)
        _validar(historia)
    elif _leer(cliente, JSON_PUBLICO) is None:
        historia = None
    else:
        # La historia se sube antes: si está el otro y ella no, se ha perdido.
        raise ValueError(f'falta {JSON_HISTORIA} y ya se había publicado')
    recuento = contar(preparada)
    historia = actualizar(historia, recuento)
    publico = componer(historia, recuento, preparada['generado'])
    for clave, dato in ((JSON_HISTORIA, historia), (JSON_PUBLICO, publico)):
        cliente.put_object(Bucket=r2.R2_BUCKET, Key=clave, Body=_json(dato),
                           ContentType='application/json; charset=utf-8', CacheControl='public, max-age=60')
    print(f'[agenda] Estadísticas: {len(publico["competiciones"])} competiciones, '
          f'historia desde {historia["desde"]}')


def publicar(preparada, cliente=None):
    """Sube los dos JSON. Un fallo avisa y no estropea la publicación de la Agenda:
    lo que no se cierre hoy se cierra en la pasada siguiente."""
    try:
        from cosecha import r2
        cliente = cliente or r2._r2_client()
        if cliente is None:
            raise ValueError('faltan credenciales R2')
        _publicar(preparada, cliente)
    except Exception as e:
        print(f'::warning::[agenda] Estadísticas sin actualizar: {type(e).__name__}: {e}')
