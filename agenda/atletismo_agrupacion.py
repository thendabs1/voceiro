"""Qué fichas de atletismo son la misma cita, calculado al publicar y sin escribir nada.

Cada federación guarda su ficha con identidad propia. Aquí se decide cuáles salen juntas:
`agrupar` calcula los grupos con las citas y las decisiones registradas, y `aplicar` prepara
una vista del núcleo en la que cada grupo comparte identidad. Quitar una decisión del
registro separa el grupo en la siguiente publicación: no hay datos que migrar.
"""
from collections import defaultdict
from itertools import combinations

from . import atletismo, atletismo_coincidencias as coincidencias, nucleo

# A igualdad de lo demás, qué fuente da el ID y los textos: la de ámbito mayor que se publica.
ORDEN = ('rfea', 'fga', 'fca', 'wa')


def registradas():
    """Decisiones de «es la misma cita»: equivalencias y conciliaciones, en el orden del registro.

    Las equivalencias van antes porque la importación ya las aplicaba al crear la cita.
    """
    equivalencias = {e['id']: e for e in atletismo.equivalencias().values()}
    return [*equivalencias.values(), *coincidencias.revisiones_identidad()]


def agrupar(citas, decisiones=None):
    """(grupos, avisos). Cada grupo lista sus identidades; la primera es la preferida.

    `citas` son las de `coincidencias.vigentes`; las que ya comparten identidad no se
    separan. Una separación registrada manda siempre (`relacion_revisada`). Después, las
    decisiones y, por último, `uniones`. Con cualquier duda la decisión no se aplica entera
    y queda en `avisos`. El orden de `citas` no cambia el resultado.
    """
    fichas = defaultdict(list)
    for c in sorted(citas, key=lambda c: (c['fuente'], c['id'])):
        fichas[c['destino']['id']].append(c)
    grupo_de = {i: frozenset([i]) for i in fichas}
    conservadas, avisos = set(), []

    def unir(identidades):
        for i in identidades:
            grupo_de[i] = identidades

    for d in registradas() if decisiones is None else decisiones:
        refs = {(f, str(i)) for f, i in d['referencias'].items()}
        citadas = [c for f in fichas.values() for c in f if coincidencias.claves(c) & refs]
        partes = {grupo_de[c['destino']['id']] for c in citadas}
        conservar = {c['destino']['id'] for c in citadas if c['fuente'] == d.get('conservar')}
        if len(partes) < 2:
            continue  # Ya comparten identidad, o aún falta la otra ficha.
        juntas = frozenset().union(*partes)
        todas = [c for i in sorted(juntas) for c in fichas[i]]
        if any(coincidencias.relacion_revisada(a, b) for a, b in combinations(todas, 2)):
            motivo = 'la contradice una separación'
        elif any(not coincidencias.claves(c) & refs for c in todas):
            motivo = 'arrastraría otra ficha que la decisión no cita'
        else:
            unir(juntas)
            conservadas |= conservar
            continue
        avisos.append({'decision': d['id'], 'motivo': motivo})

    # `uniones` ve cada grupo como una sola identidad, igual que si estuviera guardado así.
    agrupadas = [{**c, 'destino': {**c['destino'], 'id': min(grupo_de[i])}} for i, f in fichas.items() for c in f]
    for union in coincidencias.uniones(agrupadas):
        unir(frozenset().union(*(grupo_de[f[0]['destino']['id']] for f in union)))

    def preferencia(i):
        fuentes = {c['fuente'] for c in fichas[i]}
        return i not in conservadas, -len(fuentes), min(map(ORDEN.index, fuentes)), i

    return sorted(sorted(g, key=preferencia) for g in set(grupo_de.values()) if len(g) > 1), avisos


def aplicar(n, permitidas, observaciones, decisiones=None):
    """(vista, alias, puestos, avisos) para publicar `n` con las fichas agrupadas.

    `vista` comparte con `n` todo lo que no cambia: no se guarda ni se modifica. `alias` lleva
    de cada identidad agrupada a la que se publica. `puestos` ordena las observaciones de un
    grupo por la preferencia de su ficha, para que los textos no dependan de quién llegó antes.
    """
    citas = coincidencias.vigentes(n)
    grupos, avisos = agrupar(citas, decisiones)
    # Una fuente que no se publica cuenta para decidir, pero ni aporta datos ni da su ID.
    publicables = {c['destino']['id'] for c in citas if c['fuente'] in permitidas}
    propias = defaultdict(list)
    for i, o in observaciones.items():
        propias[n['referencias'][o['referencia']]['destino']['id']].append(i)
    alias, puestos = {}, {}
    for grupo in grupos:
        # Una ficha retirada no da el ID, pero su enlace sigue llevando a la cita.
        grupo = sorted((i for i in grupo if i in publicables), key=lambda i: i not in propias)
        for puesto, i in enumerate(grupo):
            puestos.update(dict.fromkeys(propias[i], puesto))
        alias.update({i: grupo[0] for i in grupo[1:] if grupo[0] in propias})
    return _vista(n, alias), alias, puestos, avisos


def _vista(n, alias):
    if not alias:
        return n

    def destino(d):
        return {**d, 'id': alias[d['id']]} if d['tipo'] == 'evento' and d['id'] in alias else d

    entidades = dict(n['entidades'])
    for viejo, nuevo in alias.items():
        k, absorbida = nucleo.clave(nucleo.objetivo('evento', nuevo)), n['entidades'][nucleo.clave(nucleo.objetivo('evento', viejo))]
        e = entidades[k]
        entidades[k] = {**e, 'evidencias': sorted({*e['evidencias'], *absorbida['evidencias']}),
                        'temas': e['temas'] + [t for t in absorbida['temas'] if t not in e['temas']],
                        'nombres': {**absorbida['nombres'], **e['nombres']}}
        entidades[nucleo.clave(nucleo.objetivo('evento', viejo))] = {
            **absorbida, 'conciliada_en': nucleo.objetivo('evento', nuevo)}
    referencias = {i: {**r, 'destino': d} if (d := destino(r['destino'])) is not r['destino'] else r
                   for i, r in n['referencias'].items()}
    relaciones = {}
    for i, r in n['relaciones'].items():
        origen, fin = destino(r['origen']), destino(r['destino'])
        if origen is not r['origen'] or fin is not r['destino']:
            i = nucleo.identificador('relacion', r['tipo'], origen, fin, r['ambito'])
            r = {**r, 'id': i, 'origen': origen, 'destino': fin}
        previa = relaciones.get(i)
        if previa and previa['suspendida'] == r['suspendida']:
            r = {**r, 'evidencias': sorted({*previa['evidencias'], *r['evidencias']})}
        elif previa and r['suspendida']:
            r = previa
        relaciones[i] = r
    de_evento = {c: {i: {**x, 'evento': d} if (d := destino(x['evento'])) is not x['evento'] else x
                     for i, x in n[c].items()} for c in ('participaciones', 'resultados')}
    # Una preferencia editorial sobre una ficha vale para la cita, salvo que la preferida tenga la suya.
    politicas, selecciones = dict(n['politicas']), dict(n['selecciones'])
    for viejo, nuevo in alias.items():
        antes, ahora = nucleo.objetivo('evento', viejo), nucleo.objetivo('evento', nuevo)
        for i, p in n['politicas'].items():
            k = nucleo.identificador('seleccion', ahora, p['bloque'])
            if p['objetivo'] == antes and k not in politicas:
                politicas[k] = {**p, 'id': k, 'objetivo': ahora}
                selecciones[k] = {**n['selecciones'][i], 'id': k, 'objetivo': ahora}
    return {**n, 'entidades': entidades, 'referencias': referencias, 'relaciones': relaciones,
            'politicas': politicas, 'selecciones': selecciones, **de_evento}
