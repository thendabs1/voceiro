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
JSON_PUBLICO, JSON_HISTORIA = 'estadisticas-agenda.json', 'estadisticas-agenda-historia.json'


def _lunes(dia):
    d = date.fromisoformat(dia)
    return (d - timedelta(days=d.weekday())).isoformat()


def _mas(dia, n):
    return (date.fromisoformat(dia) + timedelta(days=n)).isoformat()


def _sumar(semanas, dias):
    """Una cita: una vez en cada semana que toca y una en cada día que ocupa."""
    for lunes in {_lunes(d) for d in dias}:
        semanas[lunes][0] += 1
    for d in dias:
        semanas[_lunes(d)][1][date.fromisoformat(d).weekday()] += 1


def contar(preparada):
    """Recuento de la lectura: semanas {lunes: [citas, [lunes..domingo]]}, extremos y fuentes.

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
        if desde and zona in ('*', ZONA) and facetas[evento]['circuito'] & COMPETICIONES.keys():
            while desde < hasta:
                dias[evento].add(desde)
                desde = _mas(desde, 1)

    def vacio():
        return {'semanas': defaultdict(lambda: [0, [0] * 7]), 'por_venir': 0,
                'primero': None, 'ultimo': None, 'fuentes': set()}
    salida = {'hoy': hoy, 'desde': preparada['desde'],
              'competiciones': defaultdict(vacio), 'deportes': defaultdict(vacio)}
    for evento, ocupados in dias.items():
        f = facetas[evento]
        if f['actividad'] & NO_COMPETICION:
            continue
        codigos = f['circuito'] & COMPETICIONES.keys()
        # Una prueba de dos federaciones cuenta en las dos y una sola vez en su deporte.
        for x in [*(salida['competiciones'][c] for c in codigos),
                  *(salida['deportes'][d] for d in {COMPETICIONES[c]['deporte'] for c in codigos})]:
            _sumar(x['semanas'], ocupados)
            x['por_venir'] += max(ocupados) >= hoy
            x['primero'] = min(ocupados | ({x['primero']} - {None}))
            x['ultimo'] = max(ocupados | ({x['ultimo']} - {None}))
            x['fuentes'] |= f['fuente']
    return salida


def actualizar(historia, recuento):
    """Historia con las semanas ya acabadas al día; no modifica la recibida.

    Se recalculan las que empiezan dentro de los 45 días que la lectura conserva
    enteros, para recoger cambios tardíos. Las anteriores no se tocan más.
    """
    hoy = recuento['hoy']
    if historia is None:
        historia = {'version': 1, 'desde': hoy, 'competiciones': {}, 'deportes': {}}
    if historia.get('version') != 1:
        raise ValueError('Historia de estadísticas incompatible')
    nueva = json.loads(json.dumps(historia))
    primera = _lunes(_mas(recuento['desde'], 6))
    acabadas = []
    while _mas(primera, 7) <= hoy:
        acabadas.append(primera)
        primera = _mas(primera, 7)
    conservadas = defaultdict(set)
    for c, x in recuento['competiciones'].items():
        ficha = nueva['competiciones'].setdefault(c, {'alta': hoy, 'desde': hoy, 'fuentes': {}, 'semanas': {}})
        # Desde que se sigue, una semana sin citas antes de la primera es un cero.
        ficha['desde'] = min(ficha['desde'], x['primero'])
        for f in sorted(x['fuentes']):
            ficha['fuentes'].setdefault(f, hoy)
        for s in acabadas:
            if _mas(s, 6) < ficha['desde'] or s > x['ultimo']:
                continue
            valor = x['semanas'].get(s, [0, [0] * 7])
            # Quedarse sin ninguna no es una corrección: la fuente ya no las sirve
            # (al cambiar de proveedor, solo se publican las del nuevo).
            if not valor[0] and ficha['semanas'].get(s, [0])[0]:
                continue
            ficha['semanas'][s] = valor
    for c, ficha in nueva['competiciones'].items():
        leida = recuento['competiciones'].get(c, {'semanas': {}})['semanas']
        for s in acabadas:
            if ficha['semanas'].get(s, [0])[0] and not leida.get(s, [0])[0]:
                conservadas[COMPETICIONES.get(c, {}).get('deporte')].add(s)
    for d in {COMPETICIONES[c]['deporte'] for c in nueva['competiciones'] if c in COMPETICIONES}:
        semanas = nueva['deportes'].setdefault(d, {'semanas': {}})['semanas']
        leidas = recuento['deportes'].get(d, {'semanas': {}})['semanas']
        propias = [x['semanas'] for c, x in nueva['competiciones'].items()
                   if COMPETICIONES.get(c, {}).get('deporte') == d]
        for s in acabadas:
            if not any(s in x for x in propias):
                continue
            valor = leidas.get(s, [0, [0] * 7])
            if s in conservadas[d] and s in semanas:
                # Falta alguna competición en la lectura: el total no baja por eso.
                valor = [max(valor[0], semanas[s][0]), [max(p) for p in zip(valor[1], semanas[s][1])]]
            semanas[s] = valor
    return nueva


def componer(historia, recuento, generado):
    """JSON de la pantalla «Agenda»: 28 semanas, con null donde no hay calendario."""
    hoy = recuento['hoy']
    inicio = _mas(_lunes(hoy), -7 * SEMANAS_ANTES)
    lunes = [_mas(inicio, 7 * i) for i in range(SEMANAS)]

    def serie(guardadas, leido, desde):
        ultimo = leido['ultimo'] if leido else None
        valores = []
        for s in lunes:
            if _mas(s, 7) <= hoy:
                valores.append(guardadas.get(s))
            elif ultimo and _mas(s, 6) >= desde and s <= ultimo:
                n, dias = leido['semanas'].get(s, [0, [0] * 7])
                # Los días posteriores a la última cita publicada tampoco son ceros.
                valores.append([n, [v if _mas(s, i) <= ultimo else None for i, v in enumerate(dias)]])
            else:
                valores.append(None)
        # Sin nada en la lectura, hasta la última semana guardada con citas.
        con = [_mas(s, i) for s, v in guardadas.items() for i, n in enumerate(v[1]) if n]
        return {'desde': desde, 'hasta': max([*con, *([ultimo] if ultimo else [])], default=None),
                'por_venir': leido['por_venir'] if leido else 0,
                'semanas': [v and v[0] for v in valores], 'dias': [v and v[1] for v in valores]}

    competiciones, deportes = {}, {}
    for c, meta in COMPETICIONES.items():
        ficha = historia['competiciones'].get(c)
        leido = recuento['competiciones'].get(c)
        if not ficha or not (leido or ficha['semanas']):
            continue
        x = serie(ficha['semanas'], leido, ficha['desde'])
        # Terminada hace tiempo y sin calendario nuevo: no aporta ninguna semana.
        if all(v is None for v in x['semanas']) and not x['por_venir']:
            continue
        competiciones[c] = {'nombre': meta.get('corto') or meta['nombre'], 'deporte': meta['deporte'],
                            'alta': ficha['alta'], 'fuentes': ficha['fuentes'], **x}
    for d, unidad in UNIDADES.items():
        propias = [c for c in competiciones if competiciones[c]['deporte'] == d]
        if propias:
            deportes[d] = {'unidad': unidad, 'competiciones': propias,
                           **serie(historia['deportes'][d]['semanas'], recuento['deportes'].get(d),
                                   min(competiciones[c]['desde'] for c in propias))}
    return {'version': 1, 'generado': generado, 'hoy': hoy, 'zona': ZONA, 'historia_desde': historia['desde'],
            'semanas': lunes, 'deportes': deportes, 'competiciones': competiciones}


def _json(v):
    return json.dumps(v, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()


def _publicar(preparada, cliente):
    from cosecha import r2
    try:
        historia = json.loads(cliente.get_object(Bucket=r2.R2_BUCKET, Key=JSON_HISTORIA)['Body'].read())
    except Exception as e:
        # Solo se empieza de cero si no existe: ante otro fallo se perdería lo guardado.
        if r2._codigo_r2(e) not in ('404', 'NoSuchKey'):
            raise
        historia = None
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
    la pasada siguiente rehace las semanas de los últimos 45 días."""
    try:
        from cosecha import r2
        cliente = cliente or r2._r2_client()
        if cliente is None:
            raise ValueError('faltan credenciales R2')
        _publicar(preparada, cliente)
    except Exception as e:
        print(f'::warning::[agenda] Estadísticas sin actualizar: {type(e).__name__}: {e}')
