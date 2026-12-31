"""Concilia o separa identidades revisadas en una copia local o en Turso; nunca publica.

La pasada lo aplica tras la recogida de atletismo: fusionar una entrada del registro
basta. Un registro sin nada pendiente no copia ni valida el núcleo. Con `--registro` une
además las identidades guardadas que coinciden sin ninguna duda (`automaticas`).
"""
import argparse
from copy import deepcopy
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path

from . import atletismo_coincidencias as coincidencias, nucleo


def contiene(valor, objetivos):
    if isinstance(valor, dict):
        return valor in objetivos or any(contiene(v, objetivos) for v in valor.values())
    return isinstance(valor, list) and any(contiene(v, objetivos) for v in valor)


def renumeradas(n, proveedor, identificador):
    """IDs que la fuente dio a la misma cita, según las ausencias registradas."""
    ids = ((n['fuentes'].get(proveedor) or {}).get('ausencias') or {}).get('ids') or {}
    pares = [(viejo, x['detalle']['renumerada_como']) for viejo, x in ids.items()
             if (x.get('detalle') or {}).get('renumerada_como')]
    cadena, antes = {identificador}, None
    while cadena != antes:
        antes = set(cadena)
        cadena.update(i for par in pares if cadena & set(par) for i in par)
    return cadena


def competiciones(n):
    """{(proveedor, ID): referencia} de las citas principales que el registro puede citar."""
    return {(r['proveedor'], r['id_externo']): r for r in n['referencias'].values()
            if r['tipo_externo'] == 'competicion' and r['contexto'] == {}}


def pendientes(n, separar=False):
    """Entradas del registro que cambiarían algo en el núcleo.

    Sin ellas, la pasada no paga la copia y las validaciones (unos 14 s por operación).
    Una entrada en un estado inesperado cuenta como pendiente: la operación la rechaza.
    """
    refs = competiciones(n)
    if separar:
        return [s['id'] for s in coincidencias.separaciones() if 'desde' in s
                and (r := refs.get((s['referencia']['fuente'], s['referencia']['id'])))
                and r['destino'] != {'tipo': 'evento', 'id': s['hasta']}]
    salida = []
    for revision in coincidencias.revisiones_identidad():
        citadas = [refs.get((f, str(i))) for f, i in revision['referencias'].items()]
        # Una contradicha también, aunque le falten referencias: `main` avisa en cada
        # pasada hasta que se corrija el registro.
        if contradicha(revision, n) or (all(citadas)
                                        and len({nucleo.clave(r['destino']) for r in citadas}) > 1):
            salida.append(revision['id'])
    return salida


def contradicha(revision, n=None):
    """Separación que aparta dos referencias de la conciliación: aplicarlas seguidas
    uniría y separaría la misma cita en cada pasada.

    Con el núcleo, también por otro ID de una cita renumerada (según sus ausencias).
    """
    def alias(f, i):
        return renumeradas(n, f, str(i)) if n else {str(i)}

    for (fa, ia), (fb, ib) in combinations(revision['referencias'].items(), 2):
        for xa in alias(fa, ia):
            for xb in alias(fb, ib):
                if s := coincidencias.relacion_revisada({'fuente': fa, 'id': xa, 'metadatos': {}},
                                                        {'fuente': fb, 'id': xb, 'metadatos': {}}):
                    return s
    return None


def _partes(n, revision):
    """(referencias, destino conservado, destinos absorbidos), o None si falta alguna."""
    claves = {(f, str(i)) for f, i in revision['referencias'].items()}
    refs = [r for r in n['referencias'].values()
            if r['tipo_externo'] == 'competicion' and r['contexto'] == {}
            and (r['proveedor'], r['id_externo']) in claves]
    if len(refs) != len(claves):
        return None
    conservar = next(r['destino'] for r in refs if r['proveedor'] == revision['conservar'])
    absorbidos = [dict(t) for t in {nucleo.clave(r['destino']): r['destino'] for r in refs
                                    if r['destino'] != conservar}.values()]
    return refs, conservar, absorbidos


def _dependencias(n):
    """{colección: destinos que se citan dentro}, en una sola vuelta al núcleo.

    Conciliar no cambia ninguno de estos datos: vale para todas las revisiones.
    """
    def citados(valor):
        pila = [valor]
        while pila:
            v = pila.pop()
            if isinstance(v, dict):
                if v.keys() == {'tipo', 'id'} and isinstance(v['tipo'], str) and isinstance(v['id'], str):
                    yield nucleo.clave(v)
                pila.extend(v.values())
            elif isinstance(v, list):
                pila.extend(v)

    return {'observaciones': {k for o in n['observaciones'].values() for k in citados(o['bloques'])},
            **{c: {k for d in n[c].values() for k in citados(d)}
               for c in ('participaciones', 'resultados', 'clasificaciones', 'politicas')}}


def _comprobar(n, revision, refs, conservar, absorbidos, dependencias):
    """Rechaza lo que exigiría mover algo más que referencias y pertenencias."""
    objetivos = [conservar, *absorbidos]
    todas = [r for r in n['referencias'].values() if r['destino'] in objetivos]
    # Los otros IDs de una renumerada ya están en la identidad conservada y no se
    # mueven. En una absorbida cambiarían de destino: eso exige otra revisión.
    propias = {(f, a) for f, i in revision['referencias'].items() for a in renumeradas(n, f, str(i))}
    ajenas = [r for r in todas if r['id'] not in {x['id'] for x in refs}]
    if any(r['destino'] != conservar or r['tipo_externo'] != 'competicion' or r['contexto'] != {}
           or (r['proveedor'], r['id_externo']) not in propias for r in ajenas):
        raise ValueError('Conciliación con otras referencias no revisadas: ' + revision['id'])
    if any(o['tipo'] != 'evento' or n['entidades'][nucleo.clave(o)]['clase'] != 'encuentro'
           for o in objetivos):
        raise ValueError('Conciliación limitada a citas principales de atletismo')
    ids = {r['id'] for r in todas}
    if any(o['referencia'] in ids and (o['bloques'].get('agenda') or {}).get('rol') != 'principal'
           for o in n['observaciones'].values()):
        raise ValueError('Conciliación de un evento sin papel principal')
    claves = {nucleo.clave(o) for o in objetivos}
    for coleccion, citadas in dependencias.items():
        if claves & citadas:
            raise ValueError('Conciliación con sesiones u observaciones dependientes' if coleccion == 'observaciones'
                             else 'Conciliación con dependencias en ' + coleccion)
    suspendidas = {}
    for r in n['relaciones'].values():
        if not contiene(r, objetivos):
            continue
        if not (r['origen'] in objetivos and r['tipo'] == 'pertenece_a' and r['ambito'] is None):
            raise ValueError('Conciliación con una relación fuera del alcance')
        if suspendidas.setdefault(nucleo.clave(r['destino']), r['suspendida']) != r['suspendida']:
            raise ValueError('Relaciones con estados contradictorios')


# A igualdad de lo demás, qué fuente conserva su ID: la de ámbito mayor que se publica.
ORDEN = ('rfea', 'fga', 'fca', 'wa')


def _referencias(grupo):
    """{fuente: ID} de todas las citas del grupo, o None si una fuente aporta dos."""
    citas = [c for identidad in grupo for c in identidad]
    referencias = {c['fuente']: c['id'] for c in citas}
    return referencias if len(referencias) == len(citas) else None


def automaticas(n):
    """Uniones sin duda entre identidades ya guardadas, con la forma de una entrada del registro.

    Lo que `conciliar` rechazaría (sesiones, políticas, dos IDs de una fuente) se queda
    en revisión: no debe hacer fallar las demás. Como no están en el registro versionado,
    el almacén las vuelve a calcular con lo que él tiene guardado: el resultado solo
    depende del núcleo.
    """
    salida, todas, dependencias = [], {}, None
    for r in n['referencias'].values():
        if r['destino'] is not None:
            todas[nucleo.clave(r['destino'])] = todas.get(nucleo.clave(r['destino']), 0) + 1
    for grupo in coincidencias.uniones(coincidencias.vigentes(n)):
        referencias = _referencias(grupo)
        if not referencias:
            continue
        # Se conserva la que ya absorbió otra (no se encadenan), una con sede publicada
        # (si las fuentes discrepan, la selección anterior es la suya) y, después, la que
        # reúne más referencias.
        previas = [bool(n['entidades'][nucleo.clave(citas[0]['destino'])].get('conciliaciones')) for citas in grupo]
        if sum(previas) > 1:
            continue
        elegida = min(grupo, key=lambda citas: (
            not previas[grupo.index(citas)], all(coincidencias.sede_sin_publicar(c) for c in citas),
            -todas[nucleo.clave(citas[0]['destino'])], min(ORDEN.index(c['fuente']) for c in citas)))
        citas = [c for identidad in grupo for c in identidad]
        ids = {c['referencia'] for c in citas}
        fecha = max(o['ultima_observacion'] for o in n['observaciones'].values() if o['referencia'] in ids)[:10]
        revision = {
            'id': 'auto-' + sha256(nucleo.json_canonico(sorted(referencias.items())).encode()).hexdigest()[:16],
            'referencias': dict(sorted(referencias.items())),
            'conservar': min((c['fuente'] for c in elegida), key=ORDEN.index),
            'automatica': {'version': coincidencias.VERSION},
            'revision': {'fecha': fecha,
                         'criterio': 'Todas las fuentes coinciden en fechas, nombre y sede, o falta por publicar '
                                     'la sede de una, y ninguna otra cita guardada se parece.',
                         'evidencias': sorted({c['url'] for c in citas if c.get('url')})}}
        partes = _partes(n, revision)
        try:
            if partes is None or contradicha(revision, n):
                continue
            dependencias = dependencias or _dependencias(n)
            _comprobar(n, revision, *partes, dependencias)
        except ValueError:
            continue
        salida.append(revision)
    return salida


def conciliar(anterior, revisiones=None):
    """Solo principales sin sesiones, resultados ni políticas afectadas.

    Conserva documentos y observaciones byte a byte, grupos de cada fuente,
    pertenencias, ID elegido y todos los conflictos. Cada destino absorbido
    queda documentado en la entidad conservada y se mantiene, sin referencias,
    con `conciliada_en`: el almacén no retira entidades ni sus selecciones. Cualquier dependencia fuera
    de este alcance exige otra revisión; no se intenta una migración genérica.
    """
    nucleo.validar(anterior)
    n, informe, dependencias = deepcopy(anterior), [], None
    for revision in coincidencias.revisiones_identidad() if revisiones is None else revisiones:
        if s := contradicha(revision, n):
            # Se salta sin bloquear las demás; `main` falla al final para que se vea.
            informe.append({'revision': revision['id'], 'estado': 'contradicha', 'separacion': s['id']})
            continue
        partes = _partes(n, revision)
        if partes is None:
            informe.append({'revision': revision['id'], 'estado': 'faltan referencias'})
            continue
        refs, conservar, absorbidos = partes
        if not absorbidos:
            informe.append({'revision': revision['id'], 'estado': 'ya conciliada'})
            continue
        dependencias = dependencias or _dependencias(n)
        _comprobar(n, revision, refs, conservar, absorbidos, dependencias)
        todas = [r for r in n['referencias'].values() if r['destino'] in [conservar, *absorbidos]]

        elegida = n['entidades'][nucleo.clave(conservar)]
        for d in absorbidos:
            # El almacén nunca retira entidades: la absorbida queda sin
            # referencias, con su selección anterior, y apunta a la conservada.
            entidad = n['entidades'][nucleo.clave(d)]
            entidad['conciliada_en'] = deepcopy(conservar)
            elegida['evidencias'] = sorted(set(elegida['evidencias']) | set(entidad['evidencias']))
            for tema in entidad['temas']:
                if tema not in elegida['temas']:
                    elegida['temas'].append(tema)
            for idioma, nombre in entidad['nombres'].items():
                elegida['nombres'].setdefault(idioma, nombre)
        # Para no separar después a medias: las evidencias de la absorbida no bastan,
        # porque la compactación las poda.
        suyas = {nucleo.clave(d): sorted([r['proveedor'], r['id_externo']] for r in todas if r['destino'] == d)
                 for d in absorbidos}
        elegida.setdefault('conciliaciones', []).append({
            'revision': deepcopy(revision), 'anteriores': absorbidos, 'referencias': suyas})
        for r in refs:
            r['destino'] = deepcopy(conservar)
        for i, r in list(n['relaciones'].items()):
            if r['origen'] not in absorbidos:
                continue
            n['relaciones'].pop(i)
            r['origen'] = deepcopy(conservar)
            r['id'] = nucleo.identificador('relacion', r['tipo'], r['origen'], r['destino'], r['ambito'])
            if r['id'] in n['relaciones']:
                previa = n['relaciones'][r['id']]
                if previa['suspendida'] != r['suspendida']:
                    raise ValueError('Relaciones con estados contradictorios')
                previa['evidencias'] = sorted(set(previa['evidencias']) | set(r['evidencias']))
            else:
                n['relaciones'][r['id']] = r
        informe.append({'revision': revision['id'], 'estado': 'conciliada',
                        'conservada': conservar, 'absorbidas': absorbidos})
    nucleo.recalcular_selecciones(n)
    nucleo.validar(n)
    return n, informe


def separar(anterior, revisiones=None):
    """Devuelve una referencia a la entidad que absorbió una conciliación.

    Es la operación inversa solo para una cita principal sin dependencias: mueve
    la referencia, sus evidencias y su pertenencia, y reactiva la entidad. Las
    observaciones no cambian. La relación entre conjunto y parte queda en el
    registro y no en el grafo: un `es_parte_de` entre grupos haría heredar a la
    parte la capa del conjunto, y aparecería en el chip de otra federación.
    """
    nucleo.validar(anterior)
    n, informe = deepcopy(anterior), []
    for s in coincidencias.separaciones() if revisiones is None else revisiones:
        if 'desde' not in s:
            # Solo relación entre identidades que nunca se unieron: nada que mover.
            informe.append({'separacion': s['id'], 'estado': 'solo relación'})
            continue
        clave = (s['referencia']['fuente'], s['referencia']['id'])
        refs = [r for r in n['referencias'].values() if r['tipo_externo'] == 'competicion'
                and r['contexto'] == {} and (r['proveedor'], r['id_externo']) == clave]
        if len(refs) != 1:
            informe.append({'separacion': s['id'], 'estado': 'falta la referencia'})
            continue
        r = refs[0]
        desde, hasta = {'tipo': 'evento', 'id': s['desde']}, {'tipo': 'evento', 'id': s['hasta']}
        if r['destino'] == hasta:
            informe.append({'separacion': s['id'], 'estado': 'ya separada'})
            continue
        if r['destino'] != desde:
            raise ValueError('Separación con un destino inesperado: ' + s['id'])
        origen, destino = n['entidades'].get(nucleo.clave(desde)), n['entidades'].get(nucleo.clave(hasta))
        if not origen or not destino or destino.get('conciliada_en') != desde:
            raise ValueError('Separación sin la entidad absorbida revisada: ' + s['id'])
        # Solo vuelve una referencia, y `conciliada_en` desaparece con ella. Si la entidad
        # absorbida tenía otra al conciliarse, o la citada se renumeró, esa quedaría unida
        # a la cita equivocada sin que otra entrada pudiera moverla: se resuelve a mano.
        # Las conciliaciones anteriores no guardaron sus referencias: ante la duda, todas
        # las citadas salvo la conservada.
        previas = [x for x in origen.get('conciliaciones', []) if hasta in x.get('anteriores', [])]
        if not previas:
            raise ValueError('Separación sin la entidad absorbida revisada: ' + s['id'])
        if 'referencias' in previas[-1]:
            suyas = {tuple(x) for x in previas[-1]['referencias'].get(nucleo.clave(hasta), [])}
        else:
            revision = previas[-1]['revision']
            suyas = {(f, str(i)) for f, i in revision['referencias'].items() if f != revision['conservar']}
        suyas = {(f, a) for f, i in suyas | {clave} for a in renumeradas(n, f, i)}
        if any(x['destino'] == desde and x['id'] != r['id'] and (x['proveedor'], x['id_externo']) in suyas
               for x in n['referencias'].values()):
            raise ValueError('Separación parcial: la cita absorbida tiene más referencias: ' + s['id'])
        if not any(x['destino'] == desde and x['id'] != r['id'] for x in n['referencias'].values()):
            raise ValueError('Separación que dejaría la cita sin referencias: ' + s['id'])
        propias = {i for i, o in n['observaciones'].items() if o['referencia'] == r['id']}
        for o in n['observaciones'].values():
            if contiene(o['bloques'], [desde]):
                raise ValueError('Separación con sesiones u observaciones dependientes')
        for coleccion in ('participaciones', 'resultados', 'clasificaciones', 'politicas'):
            if any(contiene(d, [desde]) for d in n[coleccion].values()):
                raise ValueError('Separación con dependencias en ' + coleccion)
        for i, rel in list(n['relaciones'].items()):
            if not contiene(rel, [desde]):
                continue
            if rel['origen'] != desde or rel['tipo'] != 'pertenece_a' or rel['ambito'] is not None:
                raise ValueError('Separación con una relación fuera del alcance')
            if not set(rel['evidencias']) <= propias:
                continue
            n['relaciones'].pop(i)
            rel['origen'] = deepcopy(hasta)
            rel['id'] = nucleo.identificador('relacion', rel['tipo'], rel['origen'], rel['destino'], rel['ambito'])
            n['relaciones'][rel['id']] = rel
        destino.pop('conciliada_en')
        destino['evidencias'] = sorted(set(destino['evidencias']) | (set(origen['evidencias']) & propias))
        origen['evidencias'] = sorted(set(origen['evidencias']) - propias)
        origen.setdefault('separaciones', []).append({'revision': deepcopy(s)})
        r['destino'] = deepcopy(hasta)
        informe.append({'separacion': s['id'], 'estado': 'separada', 'desde': desde, 'hasta': hasta})
    nucleo.recalcular_selecciones(n)
    nucleo.validar(n)
    return n, informe


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    origen = ap.add_mutually_exclusive_group(required=True)
    origen.add_argument('--nucleo', help='Snapshot v2 local')
    origen.add_argument('--turso', action='store_true',
                        help='Carga nueva del remoto; guarda con la guardia de revisión')
    ap.add_argument('--salida', help='Otra ruta para la copia conciliada (solo --nucleo)')
    ap.add_argument('--informe', help='Informe JSON (obligatorio con --nucleo)')
    ap.add_argument('--simular', action='store_true', help='Con --turso: informar sin escribir')
    ap.add_argument('--separar', action='store_true', help='Aplicar las separaciones revisadas')
    ap.add_argument('--registro', action='store_true',
                    help='Con --turso: separaciones, conciliaciones pendientes y uniones sin duda, como la pasada')
    args = ap.parse_args(argv)
    if args.registro and (args.separar or not args.turso):
        ap.error('--registro solo se usa con --turso y sin --separar')
    operaciones = [separar, conciliar] if args.registro else [separar if args.separar else conciliar]
    if args.turso:
        if args.salida:
            ap.error('--salida solo se usa con --nucleo')
        from .turso import abrir
        remoto = abrir()
        calendario = remoto.cargar()
        if not calendario or 'nucleo' not in calendario:
            raise ValueError('Turso sin núcleo que conciliar')
        n, informe = calendario['nucleo'], []
        for operacion in operaciones:
            # Sin nada pendiente no se copia ni valida el núcleo.
            if pendientes(n, operacion is separar):
                n, parte = operacion(n)
                informe += parte
        guardar = not args.simular
        if guardar and any(r['estado'] in ('conciliada', 'separada') for r in informe):
            # Otro escritor entre la carga y el guardado hace fallar la guardia.
            remoto.guardar({**calendario, 'nucleo': n}, solo_nucleo=True)
        # Después del registro, porque lo revisado manda, y en otro guardado: el almacén
        # calcula las uniones sobre lo que ya tiene.
        if args.registro and (nuevas := automaticas(n)):
            n, parte = conciliar(n, nuevas)
            informe += parte
            if guardar:
                remoto.guardar({**calendario, 'nucleo': n}, solo_nucleo=True)
        if not informe:
            print(json.dumps({'simulado': args.simular, 'pendientes': []}, ensure_ascii=False))
            return
        if args.informe:
            Path(args.informe).write_text(json.dumps(informe, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(json.dumps({'simulado': args.simular, 'conciliaciones': informe}, ensure_ascii=False))
        avisar(informe)
        return
    if args.simular or not args.salida or not args.informe:
        ap.error('--nucleo requiere --salida e --informe, sin --simular')
    rutas = [Path(p).resolve() for p in (args.nucleo, args.salida, args.informe)]
    if len(set(rutas)) != 3:
        ap.error('Entrada, salida e informe deben ser archivos distintos')
    n, informe = operaciones[0](json.loads(rutas[0].read_text(encoding='utf-8')))
    for ruta, datos in ((rutas[1], n), (rutas[2], informe)):
        ruta.write_text(json.dumps(datos, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(informe, ensure_ascii=False))
    avisar(informe)


def avisar(informe):
    """Lo independiente ya se aplicó; el fallo hace visible la contradicción a la vigilancia."""
    if contradichas := [r['revision'] for r in informe if r['estado'] == 'contradicha']:
        raise ValueError('Conciliaciones contradichas por una separación: ' + ', '.join(contradichas))


if __name__ == '__main__':
    main()
