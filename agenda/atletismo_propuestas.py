"""Propuestas de grupo para revisar a mano. No une nada ni cambia identidades.

El comparador mira parejas y deja escapar un campeonato cuyo título escribe cada
federación a su manera. Aquí se busca al revés: la cita de la autoridad y sus reflejos.
La unicidad depende de que las tres recogidas estén completas (con una sola de las
fichas de Castro u Ourense, la regla se equivoca), así que solo propone.
"""
from collections import defaultdict
from itertools import combinations

from . import atletismo_coincidencias as coincidencias

TRIO = ('rfea', 'fca', 'fga')
# Lo que distingue dos títulos si los dos lo dicen y no tienen nada en común.
DESTINATARIOS = {'master', 'promocion'}
FORMATOS = {'individual', 'clubes', 'ffaa'}


def enlaces_ficha(cita):
    """{ficha enlazada: rótulo}: web del organizador (FCA, FGA) y enlaces de la ficha de RFEA («Sitio oficial»)."""
    m = cita.get('metadatos') or {}
    salida = {coincidencias.url_competicion(m.get('web_organizador')): 'web del organizador'}
    for e in m.get('enlaces_ficha') or ():
        salida.setdefault(coincidencias.url_competicion(e.get('url')), e.get('nombre') or 'enlace de la ficha')
    return {u: rotulo for u, rotulo in salida.items()
            if u and u != coincidencias.url_competicion(cita.get('url'))}


def enlaces_directos(citas):
    """(de, a, rótulo) de las citas que enlazan a la ficha de otra. Apoya; no acredita
    que sean la misma: las dos fichas de FCA de Castro enlazan a la única de RFEA."""
    fichas = {coincidencias.url_competicion(c.get('url')): c for c in citas}
    return [(c, fichas[u], rotulo) for c in citas for u, rotulo in enlaces_ficha(c).items()
            if u in fichas and fichas[u]['fuente'] != c['fuente']]


def campeonato_de_espana(cita):
    return {'campeonato', 'espana'} <= set(coincidencias.nombre_comparable(cita['nombre']).split())


def contradice(a, b):
    """Algo que las dos dicen y no puede ser verdad de la misma cita, o None. Callarlo no contradice."""
    (ca, _, pa), (cb, _, pb) = coincidencias.sede(a), coincidencias.sede(b)
    if not {ca, cb} & coincidencias.SEDES_SIN_PUBLICAR and ca != cb:
        return 'ciudad'
    if pa and pb and pa != pb:
        return 'país'
    if coincidencias.dias(a) and coincidencias.dias(b) and coincidencias.dias(a) != coincidencias.dias(b):
        return 'días'
    ma, mb = coincidencias.modalidades(a), coincidencias.modalidades(b)
    if ma and mb and ma != mb:
        return 'modalidad'
    # Una ficha que reúne varios títulos solo casa con otra que también lo acredite.
    aa, ab = coincidencias.alcance(a), coincidencias.alcance(b)
    if (aa and ab and aa != ab) or (aa != ab and 'titulos' in (aa, ab)):
        return 'alcance'
    ea, eb = coincidencias.edades(a['nombre']), coincidencias.edades(b['nombre'])
    if ea and eb and ea.isdisjoint(eb):
        return 'edades'
    # El comparador no traduce «promoció»; aquí basta con reconocerla.
    ta, tb = ({'promocion' if t == 'promocio' else t for t in coincidencias.palabras(e)} for e in (a, b))
    for grupo in (DESTINATARIOS, FORMATOS):
        if ta & grupo and tb & grupo and not ta & tb & grupo:
            return 'categoría o formato'
    return None


def _separadas(citas, identidades):
    """Una separación aparta las identidades enteras, no solo las dos fichas citadas."""
    grupos = [identidades[i] for i in {c['destino']['id'] for c in citas}]
    return any(coincidencias.relacion_revisada(a, b)
               for ga, gb in combinations(grupos, 2) for a in ga for b in gb)


def proponer(citas, retiradas=()):
    """Grupos de citas de federaciones distintas que quizá sean la misma competición.

    - `autoridad`: en unas fechas exactas, un solo Campeonato de España de RFEA, uno de
      FCA y uno de FGA, los dos reflejo de RFEA, de la misma modalidad conocida.
    - `enlace`: una ficha enlaza a la de otra federación con las mismas fechas y el
      comparador no lo ve, porque no lee los enlaces de la ficha de RFEA.

    `retiradas`, en (fuente, ID): no se proponen, pero sus separaciones cuentan, como las
    de WA, Nivel II o una ficha sin fechas.
    """
    identidades, fechas = defaultdict(list), defaultdict(lambda: defaultdict(list))
    for c in citas:
        identidades[c['destino']['id']].append(c)
    citas = [c for c in citas if c['fuente'] in TRIO and c.get('inicio') and c.get('fin')
             and not coincidencias.distribucion(c['fuente'], c['id'])[1] and (c['fuente'], c['id']) not in retiradas]
    for c in citas:
        if campeonato_de_espana(c):
            fechas[c['inicio'], c['fin']][c['fuente']].append(c)

    def vale(grupo):
        return (len({c['destino']['id'] for c in grupo}) > 1
                and not any(c.get('lectura_ambigua') for c in grupo)
                and not any(contradice(a, b) for a, b in combinations(grupo, 2))
                and not _separadas(grupo, identidades))

    salida, vistas = [], set()
    for _, por_fuente in sorted(fechas.items()):
        if any(len(por_fuente[f]) != 1 for f in TRIO):
            continue
        grupo = [por_fuente[f][0] for f in TRIO]
        origen = [(c.get('metadatos') or {}).get('fuente') or {} for c in grupo]
        if (origen[0].get('relacion') != 'propio'
                or any(o.get('relacion') != 'reflejo' or o.get('de') != 'rfea' for o in origen[1:])
                or not all(coincidencias.modalidades(c) for c in grupo) or not vale(grupo)):
            continue
        salida.append({'regla': 'autoridad', 'citas': grupo})
        vistas |= {frozenset((id(a), id(b))) for a, b in combinations(grupo, 2)}
    for a, b, _ in enlaces_directos(citas):
        par = frozenset((id(a), id(b)))
        if par in vistas or (a['inicio'], a['fin']) != (b['inicio'], b['fin']) or not vale([a, b]):
            continue
        vistas.add(par)
        salida.append({'regla': 'enlace', 'citas': sorted((a, b), key=lambda c: TRIO.index(c['fuente']))})
    return salida
