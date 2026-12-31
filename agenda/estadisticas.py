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


def _mascara(dias, lunes):
    """Días de esa semana, un bit por día: el lunes es el 1 y el domingo, el 64."""
    return sum(1 << i for i in range(7) if _mas(lunes, i) in dias)


def _unir(tramos):
    """Tramos [primer día, último] ordenados y sin solapes."""
    unidos = []
    for a, b in sorted(tramos):
        if unidos and a <= _mas(unidos[-1][1], 1):
            unidos[-1][1] = max(unidos[-1][1], b)
        else:
            unidos.append([a, b])
    return unidos


def _valor(mascaras, lunes, cobertura):
    """[citas, [lunes..domingo]] de una semana; None si no se conocía ninguno de sus días.

    Un día sin citas solo es cero si alguna pasada tenía calendario para él.
    """
    dias = []
    for i in range(7):
        n = sum(m >> i & 1 for m in mascaras)
        dias.append(n if n or any(a <= _mas(lunes, i) <= b for a, b in cobertura) else None)
    return None if all(n is None for n in dias) else [len(mascaras), dias]


def contar(preparada):
    """Citas de la lectura: {id: {dias, codigos, fuentes}}, y qué trae de las que no cuentan.

    Solo cuenta lo que pertenece a una competición del catálogo: deja fuera los
    cursos y lo que lleva «deportes» sin más.
    """
    hoy = datetime.fromisoformat(preparada['generado']).astimezone(ZoneInfo(ZONA)).date().isoformat()
    facetas = defaultdict(lambda: defaultdict(set))
    for evento, tipo, valor in preparada['facetas']:
        if tipo in ('circuito', 'actividad', 'fuente'):
            facetas[evento][tipo].add(valor)
    dias, activas = defaultdict(set), set()
    for zona, desde, hasta, evento in preparada['activos']:
        activas.add(evento)
        # Un tramo sin fecha es una cita con la fecha pendiente.
        if desde and zona in ('*', ZONA) and facetas[evento]['circuito'] & COMPETICIONES.keys():
            # Los tramos llegan a meses enteros; la API, solo de `desde` a `hasta`.
            desde, hasta = max(desde, preparada['desde']), min(hasta, preparada['hasta'])
            while desde < hasta:
                dias[evento].add(desde)
                desde = _mas(desde, 1)
    presentes = {e[0] for e in preparada['eventos']}
    return {'hoy': hoy, 'desde': preparada['desde'], 'inactivas': presentes - activas,
            'codigos': {i: facetas[i]['circuito'] for i in presentes if i in facetas},
            'citas': {i: {'dias': d, 'codigos': facetas[i]['circuito'] & COMPETICIONES.keys(),
                          'fuentes': facetas[i]['fuente']}
                      for i, d in dias.items() if d and not facetas[i]['actividad'] & NO_COMPETICION}}


def _por_semana(recuento):
    """{lunes: {competición: {id: [máscara, fuentes]}}}; una prueba de dos federaciones va en las dos."""
    semanas = defaultdict(lambda: defaultdict(dict))
    for i, x in recuento['citas'].items():
        for s in {_lunes(d) for d in x['dias']}:
            for c in x['codigos']:
                semanas[s][c][i] = [_mascara(x['dias'], s), sorted(x['fuentes'])]
    return semanas


def _conservar(recuento, codigo, lunes, leidas, guardadas):
    """Las citas de una semana: las leídas o, si la fuente ya no la sirve, las guardadas.

    Una cita que sigue en la lectura, cancelada o en otra fecha, no falta: ha cambiado.
    """
    faltan = {}
    for i, (mascara, fuentes) in guardadas.items():
        if i in leidas or i in recuento['inactivas'] or codigo in recuento['codigos'].get(i, ()):
            continue
        if i in recuento['citas']:  # Sigue por otra federación: en la fecha que dé.
            mascara = _mascara(recuento['citas'][i]['dias'], lunes)
        if mascara:
            faltan[i] = [mascara, fuentes]
    # Al cambiar de proveedor los identificadores son otros: juntar las dos listas
    # contaría dos veces cada partido, así que se queda la más completa.
    de = {f for _, fuentes in leidas.values() for f in fuentes}
    otra_fuente = not any(de & set(fuentes) for _, fuentes in faltan.values())
    return faltan if len(faltan) > len(leidas) and otra_fuente else leidas


def _validar(h):
    """Ante una historia que no se entiende, mejor fallar que escribir encima."""
    def semanas(x):
        return isinstance(x, dict) and all(isinstance(v, list) and len(v) == 2 and isinstance(v[1], list)
                                           and len(v[1]) == 7 for v in x.values())
    if (not isinstance(h, dict) or h.get('version') != 1 or not isinstance(h.get('desde'), str)
            or not all(isinstance(h.get(k), dict) for k in ('competiciones', 'deportes', 'citas'))
            or not all(isinstance(x, dict) and {'alta', 'desde', 'visto', 'fuentes', 'cobertura'} <= x.keys()
                       and semanas(x.get('semanas')) for x in h['competiciones'].values())
            or not all(isinstance(x, dict) and semanas(x.get('semanas')) for x in h['deportes'].values())):
        raise ValueError('Historia de estadísticas ilegible o de otra versión')


def _deporte(codigo):
    return COMPETICIONES.get(codigo, {}).get('deporte')


def actualizar(historia, recuento):
    """Historia al día hasta la semana actual; no modifica la recibida. None: la primera vez.

    Se recalculan las semanas que empiezan dentro de los 45 días que la lectura
    conserva enteros, para recoger cambios tardíos. Las anteriores no se tocan más.
    """
    hoy = recuento['hoy']
    if historia is None:
        historia = {'version': 1, 'desde': hoy, 'competiciones': {}, 'deportes': {}, 'citas': {}}
    _validar(historia)
    if historia['competiciones'] and not recuento['citas']:
        raise ValueError('La lectura no trae ninguna cita deportiva')
    nueva = json.loads(json.dumps(historia))
    fichas = nueva['competiciones']
    for c in sorted({c for x in recuento['citas'].values() for c in x['codigos']}):
        citas = [x for x in recuento['citas'].values() if c in x['codigos']]
        primero, ultimo = min(min(x['dias']) for x in citas), max(max(x['dias']) for x in citas)
        # La primera vez se conoce desde la primera cita; después, lo que hay de hoy en adelante.
        inicio = hoy if c in fichas else min(hoy, primero)
        ficha = fichas.setdefault(c, {'alta': hoy, 'desde': hoy, 'visto': hoy, 'fuentes': {},
                                      'cobertura': [], 'semanas': {}})
        ficha.update(desde=min(ficha['desde'], primero), visto=hoy)
        for f in sorted({f for x in citas for f in x['fuentes']}):
            ficha['fuentes'].setdefault(f, hoy)
        ayer = _mas(hoy, -1)
        ficha['cobertura'] = _unir([[a, min(b, ayer)] for a, b in ficha['cobertura'] if a <= ayer]
                                   + ([[inicio, ultimo]] if inicio <= ultimo else []))
    for ficha in fichas.values():
        if ficha['visto'] != hoy:
            # Ya no se sirve: lo que se sabía vale hasta el final de la última semana vista.
            tope = _mas(_lunes(ficha['visto']), 6)
            ficha['cobertura'] = [[a, min(b, tope)] for a, b in ficha['cobertura'] if a <= tope]
    leidas, nueva['citas'] = _por_semana(recuento), {}
    deportes = {_deporte(c) for c in fichas} - {None}
    s = _lunes(_mas(recuento['desde'], 6))
    while s <= hoy:
        guardadas = historia['citas'].get(s, {})
        citas = {c: x for c in fichas
                 if (x := _conservar(recuento, c, s, leidas[s][c], guardadas.get(c, {})))}
        nueva['citas'][s] = citas
        for c, ficha in fichas.items():
            _anotar(ficha['semanas'], s, [m for m, _ in citas.get(c, {}).values()], ficha['cobertura'])
        for d in deportes:
            _anotar(nueva['deportes'].setdefault(d, {'semanas': {}})['semanas'], s,
                    _distintas(citas, d), _cobertura(fichas, d))
        s = _mas(s, 7)
    return nueva


def _anotar(semanas, lunes, mascaras, cobertura):
    valor = _valor(mascaras, lunes, cobertura)
    if valor:
        semanas[lunes] = valor
    else:
        semanas.pop(lunes, None)


def _distintas(citas, deporte):
    """Máscaras de las citas de un deporte, sin repetir la que está en dos competiciones."""
    distintas = defaultdict(int)
    for c, x in citas.items():
        if _deporte(c) == deporte:
            for i, (mascara, _) in x.items():
                distintas[i] |= mascara
    return list(distintas.values())


def _cobertura(fichas, deporte):
    return _unir([t for c, x in fichas.items() if _deporte(c) == deporte for t in x['cobertura']])


def componer(historia, recuento, generado):
    """JSON de la pantalla «Agenda»: 28 semanas, con null donde no hay calendario."""
    hoy, fichas = recuento['hoy'], historia['competiciones']
    inicio = _mas(_lunes(hoy), -7 * SEMANAS_ANTES)
    lunes = [_mas(inicio, 7 * i) for i in range(SEMANAS)]
    leidas = _por_semana(recuento)

    def serie(guardadas, cobertura, citas, mascaras):
        valores = [guardadas.get(s) if s <= hoy else _valor(mascaras(s), s, cobertura) for s in lunes]
        con = [_mas(s, i) for s, v in guardadas.items() for i, n in enumerate(v[1]) if n]
        return {'hasta': max(con + [max(x['dias']) for x in citas], default=None),
                'por_venir': sum(max(x['dias']) >= hoy for x in citas),
                'semanas': [v and v[0] for v in valores], 'dias': [v and v[1] for v in valores]}

    competiciones, deportes = {}, {}
    for c, meta in COMPETICIONES.items():
        if c not in fichas:
            continue
        ficha = fichas[c]
        x = serie(ficha['semanas'], ficha['cobertura'],
                  [x for x in recuento['citas'].values() if c in x['codigos']],
                  lambda s: [m for m, _ in leidas[s][c].values()])
        # Terminada hace tiempo y sin calendario nuevo: no aporta ninguna semana.
        if all(v is None for v in x['semanas']) and not x['por_venir']:
            continue
        competiciones[c] = {'nombre': meta.get('corto') or meta['nombre'], 'deporte': meta['deporte'],
                            'alta': ficha['alta'], 'fuentes': ficha['fuentes'], 'desde': ficha['desde'], **x}
    for d, unidad in UNIDADES.items():
        propias = [c for c in competiciones if competiciones[c]['deporte'] == d]
        if propias:
            deportes[d] = {'unidad': unidad, 'competiciones': propias,
                           'desde': min(competiciones[c]['desde'] for c in propias),
                           **serie(historia['deportes'][d]['semanas'], _cobertura(fichas, d),
                                   [x for x in recuento['citas'].values() if d in map(_deporte, x['codigos'])],
                                   lambda s: _distintas(leidas[s], d))}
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
    la pasada siguiente rehace las semanas de los últimos 45 días."""
    try:
        from cosecha import r2
        cliente = cliente or r2._r2_client()
        if cliente is None:
            raise ValueError('faltan credenciales R2')
        _publicar(preparada, cliente)
    except Exception as e:
        print(f'::warning::[agenda] Estadísticas sin actualizar: {type(e).__name__}: {e}')
