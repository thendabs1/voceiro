"""Proyección de lectura del núcleo, sin originales ni historial en el navegador.

Sin --fuentes se genera una revisión de todas las fuentes. La subida pública
exige una selección explícita: las condiciones pendientes no se habilitan al
añadir un adaptador. Un único objeto R2 se sustituye después de validar todo.
"""

import argparse
from copy import deepcopy
from datetime import datetime, timezone
from functools import lru_cache
from itertools import combinations
import json
import os
from pathlib import Path
import re

from . import atletismo_agrupacion, atletismo_bloque, atletismo_modalidades, clasificador, estadisticas, nucleo, presencia
from .atletismo_coincidencias import misma_sede, sede_sin_publicar
from .clasificacion import cargar_catalogo
from .tiempos import instante
from shared.territorios import cargar as cargar_territorios
from shared.territorios.relacionador import cargar as cargar_relacionador

# Sesiones a la misma hora o sin ella (F2 y F3 en «TBC» solo dan el día): el
# orden de un fin de semana de motor por su código (shared/calendario/nombres.js),
# no el del id. Cada serie usa los suyos: F1 con sprint, «Sprint» antes de
# «Qualifying»; MotoGP, Q1, Q2 y SPR. Las variantes («Qualifying A», «Feature
# Race 2», «Group A - Qualifying» de F3) van tras su base; los demás códigos
# (atletismo), detrás.
ORDEN_SESIONES = {c: i for i, c in enumerate((
    'FP1', 'FP2', 'FP3', 'Practice', 'PR', 'Q1', 'Q2', 'SPR', 'Sprint Q', 'SS', 'Sprint', 'SR',
    'Sprint Race', 'Qualifying', 'Qual', 'WUP', 'Race', 'RAC', 'RAC2', 'Feature Race'))}


def orden_sesion(tipo):
    tipo = tipo if isinstance(tipo, str) else ''
    if tipo in ORDEN_SESIONES:
        return ORDEN_SESIONES[tipo], ''
    grupo = re.fullmatch(r'Group (\S+) - (.+)', tipo)
    base, variante = (grupo[2], grupo[1]) if grupo else tipo.rpartition(' ')[::2]
    if base in ORDEN_SESIONES:
        return ORDEN_SESIONES[base], variante
    return len(ORDEN_SESIONES), ''


@lru_cache(maxsize=1)
def puntos_revisados():
    """Coordenadas erróneas de una fuente, por referencia y punto exactos."""
    datos = json.loads(Path(__file__).with_name('puntos-revisados.json').read_text(encoding='utf-8'))
    if datos.get('version') != 1:
        raise ValueError('Versión de puntos revisados desconocida')
    salida = {}
    for p in datos['puntos']:
        r, c = p['referencia'], p['punto_descartado']
        clave = (r['proveedor'], r['tipo_externo'], r['id_externo'], c['latitud'], c['longitud'])
        if (clave in salida or not p['revision'].get('criterio') or not p['revision'].get('evidencias')
                or not cargar_territorios().territorio(p['territorio'])):
            raise ValueError('Punto revisado repetido, sin evidencia o fuera del catálogo')
        salida[clave] = p
    return salida


def proyectar(n, fuentes=None, generado=None, control=None, limites_municipales=None, informe=None,
             agrupar_atletismo=False, avisos=None):
    """`informe`, si se pasa un dict, recibe la clasificación de cada evento por fuente.

    Con `agrupar_atletismo`, las fichas de una misma cita salen juntas (atletismo_agrupacion) y
    `alias` lleva de los demás IDs al publicado; `avisos`, si se pasa una lista, recibe las
    decisiones que no se pudieron aplicar.
    """
    nucleo.validar(n)
    permitidas = set(n['fuentes']) if fuentes is None else set(fuentes)
    if permitidas - n['fuentes'].keys():
        raise ValueError('Fuentes desconocidas: ' + ', '.join(sorted(permitidas - n['fuentes'].keys())))
    activas = nucleo.ultimas(n)
    ausentes = presencia.referencias_ausentes(n)
    observaciones = {i: o for i, o in n['observaciones'].items()
        if n['referencias'][o['referencia']]['proveedor'] in permitidas
        and o['referencia'] not in ausentes
        and (not (idiomas := n['fuentes'][n['referencias'][o['referencia']]['proveedor']].get('idiomas_recogida'))
             or set(idiomas) & o['bloques']['nombres'].keys())
        and (n['fuentes'][n['referencias'][o['referencia']]['proveedor']].get('alcance') != 'agenda_deportiva'
             or n['documentos'][o['documento']]['clase'] == 'extraccion_agenda')}
    alias, puestos = {}, {}
    if agrupar_atletismo:
        n, alias, puestos, dudas = atletismo_agrupacion.aplicar(n, permitidas, observaciones, activas)
        if avisos is not None:
            avisos.extend(dudas)
    agrupadas = set(alias.values())

    def vigente(dato):
        return nucleo.vigente(n, dato, activas & observaciones.keys())

    def procedencia(oid):
        o = observaciones[oid]
        r = n['referencias'][o['referencia']]
        return {'fuente': r['proveedor'], 'referencia': r['id'],
                'url': n['documentos'][o['documento']].get('url'),
                'observado': o['observado'], 'comprobado': o['ultima_observacion']}

    entidades = {}
    for k, e in n['entidades'].items():
        evidencias = [observaciones[i] for i in e['evidencias'] if i in observaciones]
        # Una identidad conciliada se publica solo a través de la conservada.
        if not evidencias or e.get('conciliada_en'):
            continue
        nombres, codigos = {}, set()
        for o in sorted(evidencias, key=lambda o: (-puestos.get(o['id'], 0), instante(o['ultima_observacion']), o['id'])):
            nombres.update(o['bloques']['nombres'])
            if o['id'] in activas and o['bloques'].get('codigo_consulta'):
                codigos.add(o['bloques']['codigo_consulta'])
        # Sin historial, una traducción que la última respuesta omite sigue en la entidad;
        # salvo en un idioma que la fuente ya no recoge (Galicia: el castellano del piloto).
        recogidos = [n['fuentes'][n['referencias'][o['referencia']]['proveedor']].get('idiomas_recogida')
                     for o in evidencias]
        admitidos = set().union(*recogidos) if all(recogidos) else None
        for idioma, nombre in e['nombres'].items():
            if admitidos is None or idioma in admitidos:
                nombres.setdefault(idioma, nombre)
        entidades[k] = {c: deepcopy(e[c]) for c in ('tipo', 'id', 'clase')}
        entidades[k].update(nombres=nombres, codigos=sorted(codigos),
            temas=sorted({t['tema'] for t in e['temas'] if vigente(t)}))
    # Fuentes con tabla: tema, formato, precio y público se deciden al publicar,
    # desde los campos en bruto de las observaciones vigentes (clasificador.py).
    tablas_fuente, clasificados = clasificador.cargar(), {}
    for k, e in entidades.items():
        if e['tipo'] != 'evento':
            continue
        propias = [observaciones[i] for i in sorted(n['entidades'][k]['evidencias'])
                   if i in observaciones and i in activas]
        fuente = next((n['referencias'][o['referencia']]['proveedor'] for o in propias), None)
        if fuente in tablas_fuente:
            clasificados[k] = clasificador.clasificar(fuente, [o['bloques'] for o in propias])
            e['temas'] = clasificados[k]['temas']
            if informe is not None:
                informe.setdefault(fuente, []).append(clasificados[k])
    # Correspondencia editorial del flujo ya integrado, no de los títulos.
    ref_f1 = next((r for r in n['referencias'].values()
        if r['proveedor'] == 'vidmar-f1' and r['tipo_externo'] == 'grupo_piloto'
        and r['id_externo'] == 'vidmar-f1:calendario'), None)
    if ref_f1 and nucleo.clave(ref_f1['destino']) in entidades:
        entidades[nucleo.clave(ref_f1['destino'])]['codigos'] = ['f1']

    # Por ID: la lectura guarda huellas y el orden de carga no debe reescribirla.
    relaciones = [{c: deepcopy(r[c]) for c in ('tipo', 'origen', 'destino', 'ambito')}
                  for _, r in sorted(n['relaciones'].items()) if vigente(r)
                  and nucleo.clave(r['origen']) in entidades and nucleo.clave(r['destino']) in entidades
                  and (r['ambito'] is None or nucleo.clave(r['ambito']) in entidades)]
    padres = {}
    for r in relaciones:
        if r['tipo'] in ('pertenece_a', 'celebracion_de', 'es_parte_de', 'es_edicion_de'):
            padres.setdefault(nucleo.clave(r['origen']), set()).add(nucleo.clave(r['destino']))

    def ascendientes(k):
        vistos, pendientes = set(), [k]
        while pendientes:
            i = pendientes.pop()
            if i not in vistos:
                vistos.add(i)
                pendientes.extend(padres.get(i, ()))
        return sorted(vistos)

    selecciones = {(nucleo.clave(s['objetivo']), s['bloque']): s['seleccion']
                   for s in n['selecciones'].values()}

    def seleccion(k, bloque):
        s = selecciones.get((k, bloque))
        # Una cita federativa compartida puede publicarse solo con una parte
        # de sus fuentes. Resolver con las permitidas, sin reutilizar una
        # preferencia implícita causada por el orden de importación.
        atletismo = 'atletismo' in entidades[k].get('temas', [])
        politica = nucleo.identificador('seleccion', nucleo.objetivo(entidades[k]['tipo'], entidades[k]['id']), bloque)
        if ((atletismo and politica not in n['politicas'])
                or s is None and bloque in ('identificadores', 'agenda', 'atletismo', 'ronda_torneo')):
            e = entidades[k]
            candidatas = [i for i in n['entidades'][k]['evidencias'] if i in activas and i in observaciones]
            if atletismo and bloque == 'lugar':
                # «A Designar» no contradice a la fuente que ya publica la sede.
                con_sede = [i for i in candidatas if not sede_sin_publicar(observaciones[i]['bloques'])]
                candidatas = con_sede or candidatas
            s = nucleo.seleccionar(n, nucleo.objetivo(e['tipo'], e['id']), bloque, activas, candidatas)
            if (atletismo and bloque == 'lugar' and con_sede and s['conflicto']
                    and (s['valor'] and sede_sin_publicar({'lugar': s['valor']})
                         or e['id'] in agrupadas
                         and (not s['valor'] or s['observacion'] not in observaciones))):
                # La elegida era «A Designar» o, en una cita agrupada, su ficha no aporta ninguna
                # que se publique. Si las publicadas son la misma, escrita de otra forma, vale la
                # primera, con su conflicto; si se contradicen, no se elige.
                if not all(misma_sede(observaciones[a]['bloques'], observaciones[b]['bloques'])
                           for a, b in combinations(con_sede, 2)):
                    return {'valor': None, 'conflicto': True}
                primera = min(con_sede, key=lambda i: (puestos.get(i, 0), instante(observaciones[i]['observado']), i))
                s = {**s, 'valor': observaciones[primera]['bloques']['lugar'],
                     'referencia': observaciones[primera]['referencia'], 'observacion': primera}
        if s is None:
            return None
        # Tampoco publicar un valor anterior que proceda de una fuente excluida.
        if (s.get('observacion') not in observaciones
                or s.get('observacion') not in activas and not s.get('conflicto')):
            return {'valor': None, 'conflicto': s.get('conflicto', False)}
        return {'valor': deepcopy(s['valor']), 'conflicto': s['conflicto'],
                'procedencia': procedencia(s['observacion'])}

    territorios = cargar_territorios()
    relacionador = cargar_relacionador()

    def pruebas_origen(k, bloque=None):
        return [{**procedencia(i), 'observacion': i, 'documento': observaciones[i]['documento'],
                 'sha256': n['documentos'][observaciones[i]['documento']]['huella'],
                 'ruta': observaciones[i]['ruta']}
                for i in sorted(n['entidades'][k]['evidencias']) if i in observaciones and i in activas
                and (bloque is None or bloque in observaciones[i]['bloques'])]

    def resolver_entidad(e, referencias, operacion, origen, conflicto=False, adicionales=()):
        resultados = [getattr(relacionador, operacion)(r) for r in referencias]
        for resultado in resultados:
            resultado['origen'] = deepcopy(origen)
        resultados.extend(adicionales)
        # Un recinto sin correspondencia no contradice la ubicación que acredita su punto.
        decisivos = [r for r in resultados if not (adicionales and r['estado'] == 'pendiente'
                     and r['motivo'] == 'sin_correspondencia')] or resultados
        ids = {r['territorio'] for r in decisivos if r['estado'] == 'resuelto'}
        estado = ('conflicto' if conflicto or len(ids) > 1 or any(r['estado'] == 'conflicto' for r in decisivos)
                  else 'resuelto' if decisivos and all(r['estado'] == 'resuelto' for r in decisivos)
                  else 'pendiente')
        prefijo = 'territorio' if operacion == 'resolver_referencia' else 'ubicacion'
        e[prefijo + '_resoluciones'] = resultados
        e[prefijo + '_estado'] = estado
        e[prefijo + '_motivo'] = ('identificadores_en_conflicto' if conflicto else
            'referencias_incompatibles' if len(ids) > 1 else 'sin_referencia' if not resultados else
            next((r['motivo'] for r in decisivos if r['estado'] != 'resuelto'), 'correspondencia_acreditada'))
        e[prefijo + '_comun'] = territorios.territorio(next(iter(ids))) if estado == 'resuelto' else None

    for k, e in entidades.items():
        if e['tipo'] == 'lugar':
            # El recinto mantiene su identidad; se resuelve su ubicación, no su equivalencia.
            referencias = {r['id']: r for o in pruebas_origen(k)
                           if (r := n['referencias'][o['referencia']])['proveedor'] == 'madrid'
                           and r['tipo_externo'] == 'instalacion_vgnextoid'}
            puntos = []
            if limites_municipales is not None:
                origen = pruebas_origen(k, 'coordenadas')
                for lat, lon in sorted({(c['latitud'], c['longitud']) for o in origen
                                        if (c := observaciones[o['observacion']]['bloques']['coordenadas'])}):
                    propias = [o for o in origen if observaciones[o['observacion']]['bloques']['coordenadas']
                               == {'latitud': lat, 'longitud': lon}]
                    punto = limites_municipales.resolver(lon, lat)
                    refs = [n['referencias'][o['referencia']] for o in propias]
                    revisados = [puntos_revisados().get((r['proveedor'], r['tipo_externo'], r['id_externo'], lat, lon))
                                 for r in refs]
                    # Solo si cada lectura de ese punto está revisada; otra fuente que lo acredite, no.
                    if revisados and all(revisados) and len({p['territorio'] for p in revisados}) == 1:
                        p = revisados[0]
                        punto = {**punto, 'estado': 'resuelto', 'territorio': p['territorio'],
                                 'motivo': 'punto_descartado_revisado', 'correccion': p['id'],
                                 'candidatos': [{'territorio': p['territorio'],
                                                 'evidencias': deepcopy(p['revision']['evidencias'])}],
                                 'evidencias': deepcopy(p['revision']['evidencias'])}
                        punto.pop('provincias', None)
                    puntos.append({**punto, 'origen': propias})
            if referencias or puntos:
                resolver_entidad(e, [{'sistema': 'madrid:instalacion_vgnextoid',
                                      'codigo': r['id_externo'], 'contexto': {}}
                                     for r in referencias.values()], 'resolver_ubicacion', pruebas_origen(k),
                                 adicionales=puntos)
            continue
        if e['tipo'] != 'territorio':
            continue
        identificadores = seleccion(k, 'identificadores')
        origen = pruebas_origen(k, 'identificadores')
        valores = [((identificadores or {}).get('valor') or {},
                    (identificadores or {}).get('procedencia', {}).get('fuente'))]
        if (identificadores or {}).get('conflicto'):
            valores = [(observaciones[o['observacion']]['bloques']['identificadores'], o['fuente']) for o in origen]
        referencias = []
        for valor, proveedor in valores:
            referencias.extend({'sistema': sistema, 'codigo': valor[campo], 'contexto': {}}
                               for campo, sistema in (('ine_cpro_cmun_dc', 'ine:municipio:dc'), ('ine', 'ine:municipio'))
                               if campo in valor)
            if 'nora' in valor:
                kulturklik = proveedor == 'kulturklik'
                referencias.append({'sistema': 'kulturklik:municipio_nora' if kulturklik else 'nora:municipio',
                    'codigo': valor['nora'],
                    'contexto': {('provincia_nora' if kulturklik else 'provincia'): valor['provincia_nora']}
                                if 'provincia_nora' in valor else {}})
        resolver_entidad(e, referencias, 'resolver_referencia', origen,
                         conflicto=(identificadores or {}).get('conflicto', False))

    participaciones = {i: {c: deepcopy(p[c]) for c in
        ('id', 'evento', 'participante', 'literal', 'papel', 'orden')}
        for i, p in sorted(n['participaciones'].items()) if vigente(p)
        and nucleo.clave(p['evento']) in entidades
        and (p['participante'] is None or nucleo.clave(p['participante']) in entidades)}
    por_evento = {}
    for p in participaciones.values():
        por_evento.setdefault(nucleo.clave(p['evento']), []).append(p)
    composiciones = {}
    for r in relaciones:
        if r['tipo'] == 'compuesta_por':
            composiciones.setdefault(nucleo.clave(r['origen']), []).append(r)
    lugares = {}
    for r in relaciones:
        if r['tipo'] in ('se_celebra_en', 'ubicado_en'):
            lugares.setdefault(nucleo.clave(r['origen']), set()).add(nucleo.clave(r['destino']))

    def objetivos_evento(k):
        objetivos = set(ascendientes(k))
        for p in por_evento.get(k, []):
            if p['participante'] is None:
                continue
            participante = nucleo.clave(p['participante'])
            objetivos.add(participante)
            for r in composiciones.get(participante, []):
                if nucleo.clave(r['ambito']) in ascendientes(k):
                    objetivos.add(nucleo.clave(r['destino']))
        pendientes = [l for o in objetivos for l in lugares.get(o, ())]
        while pendientes:
            lugar = pendientes.pop()
            if lugar not in objetivos:
                objetivos.add(lugar)
                pendientes.extend(lugares.get(lugar, ()))
        return sorted(objetivos)

    eventos, tablas = [], []
    for k, e in entidades.items():
        e['objetivos'] = objetivos_evento(k) if e['tipo'] == 'evento' else ascendientes(k)
        if e['tipo'] != 'evento':
            continue
        propias = [i for i in n['entidades'][k]['evidencias'] if i in observaciones and i in activas]
        if not propias:
            continue
        resultado = seleccion(k, 'resultado')
        rid = resultado.get('valor') if resultado else None
        resultado = ({**deepcopy(n['resultados'][rid]), 'seleccion': resultado}
                     if rid in n['resultados'] and n['resultados'][rid]['observacion'] in observaciones else None)
        # Solo ubicación del evento o de su recinto; no el ámbito de una agrupación.
        pendientes, ubicaciones, vistos = list(lugares.get(k, ())), {}, set()
        declarados = {l['municipio_literal'] for i in propias
                      if isinstance(l := observaciones[i]['bloques'].get('lugar'), dict) and l.get('municipio_literal')}
        contradicha = False
        while pendientes:
            lugar = pendientes.pop()
            if lugar in vistos:
                continue
            vistos.add(lugar)
            comun = entidades[lugar].get('territorio_comun') or entidades[lugar].get('ubicacion_comun')
            # Por cita: una fila errónea no oculta las demás del mismo recinto.
            if (comun and not entidades[lugar].get('territorio_comun')
                    and any(territorios.contradice(comun['id'], m) for m in declarados)):
                contradicha = True
            elif comun:
                ubicaciones[comun['id']] = {'territorio': comun['id'], 'papel': 'celebracion',
                                           'ancestros': comun['ancestros']}
            pendientes.extend(lugares.get(lugar, ()))
        eventos.append({**deepcopy(e), 'programacion': seleccion(k, 'programacion'),
            'territorios': [ubicaciones[i] for i in sorted(ubicaciones)],
            'lugar': seleccion(k, 'lugar'), 'resultado': resultado,
            'enlaces': sorted({observaciones[i]['bloques']['url_evento'] for i in propias
                              if observaciones[i]['bloques'].get('url_evento')}),
            'participaciones': por_evento.get(k, []),
            'fuentes': [procedencia(i) for i in sorted(propias)]})
        if contradicha:
            eventos[-1].update(ubicacion_estado='conflicto', ubicacion_motivo='municipio_declarado_distinto')
        agenda = seleccion(k, 'agenda')
        if agenda and agenda.get('valor'):
            eventos[-1]['agenda'] = agenda['valor']
        elif e['id'] in agrupadas:
            # Cada ficha pertenece al programa de su federación: vale el de la preferida.
            eventos[-1]['agenda'] = deepcopy(observaciones[min(propias, key=lambda i: (puestos[i], i))]['bloques']['agenda'])
        ronda = seleccion(k, 'ronda_torneo')
        if ronda and ronda.get('valor'):
            eventos[-1]['ronda_torneo'] = ronda['valor']
        atletismo = seleccion(k, 'atletismo')
        variantes = [{'valor': deepcopy(observaciones[i]['bloques']['atletismo']),
                      'nombres': deepcopy(observaciones[i]['bloques']['nombres']),
                      'programacion': deepcopy(observaciones[i]['bloques'].get('programacion')),
                      'lugar': deepcopy(observaciones[i]['bloques'].get('lugar')),
                      'procedencia': procedencia(i)}
                     for i in sorted(propias) if 'atletismo' in observaciones[i]['bloques']]
        if atletismo and (atletismo.get('valor') or variantes):
            eventos[-1]['atletismo'] = atletismo
            eventos[-1]['atletismo']['variantes'] = variantes
            # Modalidad común: alguna fuente publicada la acredita (faceta del filtro).
            modalidades = atletismo_modalidades.de_variantes([v['valor'] for v in variantes])
            if modalidades:
                eventos[-1]['atletismo']['modalidades'] = modalidades
            eventos[-1]['atletismo']['titulares'] = atletismo_bloque.titulares(variantes)
            actividades = atletismo_bloque.actividades(variantes)
            if actividades:
                eventos[-1]['atletismo']['actividades'] = actividades
            if atletismo_bloque.resultados_enlazados(variantes, (generado or datetime.now(timezone.utc).isoformat())[:10]):
                eventos[-1]['atletismo']['resultados_enlazados'] = True
        # Unión por clave: las traducciones de una misma etiqueta suman nombres.
        etiquetas = {}
        for i in propias:
            for t in observaciones[i]['bloques'].get('etiquetas', ()):
                etiquetas.setdefault(t['id'], {'id': t['id'], 'nombres': {}})['nombres'].update(t['nombres'])
        if etiquetas:
            eventos[-1]['etiquetas'] = [etiquetas[i] for i in sorted(etiquetas)]
        # Sin clave cuando no hay: las citas sin tabla no se reescriben.
        eventos[-1].update({c: v for c, v in clasificados.get(k, {}).items()
                            if c in ('formatos', 'precio', 'publico', 'acceso') and v})
    por_id = {e['id']: e for e in eventos}
    sesiones = set()
    for e in eventos:
        agenda = e.get('agenda') or {}
        if agenda.get('rol') != 'sesion':
            continue
        agenda['principal']['id'] = alias.get(agenda['principal']['id'], agenda['principal']['id'])
        principal = por_id.get(agenda['principal']['id'])
        if not principal or (principal.get('agenda') or {}).get('rol') != 'principal':
            raise ValueError('Sesión publicada sin su cita principal')
        # En una cita agrupada, la sesión está en el programa de una de sus fichas.
        grupos = ({nucleo.clave(observaciones[i]['bloques']['agenda']['grupo'])
                   for i in n['entidades'][nucleo.clave(agenda['principal'])]['evidencias']
                   if i in observaciones and i in activas}
                  if principal['id'] in agrupadas else {nucleo.clave(principal['agenda']['grupo'])})
        if not grupos & set(e['objetivos']):
            raise ValueError('Sesión publicada fuera de la agrupación de su principal')
        principal.setdefault('programa', []).append(deepcopy(e))
        principal['objetivos'] = sorted(set(principal['objetivos']) | set(e['objetivos']))
        sesiones.add(e['id'])
    for e in eventos:
        if 'programa' in e:
            e['programa'].sort(key=lambda s: (s['programacion']['valor']['cuando']['inicio']['fecha'] or '',
                s['programacion']['valor']['cuando']['inicio']['hora_local'] or '',
                *orden_sesion((s.get('agenda') or {}).get('tipo_sesion')), s['id']))
    eventos = [e for e in eventos if e['id'] not in sesiones]
    for (k, bloque), _ in selecciones.items():
        if bloque != 'clasificacion' or k not in entidades:
            continue
        s = seleccion(k, bloque)
        cid = s.get('valor') if s else None
        if cid in n['clasificaciones'] and n['clasificaciones'][cid]['observacion'] in observaciones:
            participantes_tabla = {nucleo.clave(f['participante']) for f in n['clasificaciones'][cid]['filas']
                                   if f['participante'] and nucleo.clave(f['participante']) in entidades}
            tablas.append({**deepcopy(n['clasificaciones'][cid]), 'seleccion': s,
                           'objetivos': sorted(set(ascendientes(k)) | participantes_tabla)})
    # Los temas de las tablas pueden ser más nuevos que el catálogo del núcleo.
    catalogo = max(n['catalogo'], cargar_catalogo(), key=lambda c: c['version'])
    campos_fuente = ('nombre', 'url', 'atribucion', 'licencia', 'licencia_url', 'condiciones', 'capacidades', 'modo',
                     'ventana')
    salida = {'version': 1, 'nucleo_version': 2,
        'generado': generado or datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'revision': fuentes is None,
        'catalogo': {'version': catalogo['version'], 'conceptos': deepcopy(catalogo['conceptos'])},
        'territorios_catalogo': {'version': list(territorios.version),
                                'fecha_referencia': territorios.fecha_referencia,
                                'relacionador': deepcopy(relacionador.revision)},
        'fuentes': {f: {c: deepcopy(n['fuentes'][f][c]) for c in campos_fuente if c in n['fuentes'][f]}
                    for f in sorted(permitidas)},
        'entidades': entidades, 'relaciones': relaciones,
        'eventos': sorted(eventos, key=lambda e: e['id']), 'clasificaciones': tablas}
    if agrupar_atletismo:
        salida['alias'] = dict(sorted(alias.items()))
    # Condiciones de Zaragoza: citar la última actualización del origen; una fecha por fuente, no por cita.
    for o in observaciones.values():
        if fecha := o['bloques'].get('actualizado_origen'):
            f = salida['fuentes'][n['referencias'][o['referencia']]['proveedor']]
            f['actualizado_origen'] = max(f.get('actualizado_origen', ''), fecha)
    if control:
        # Al cambiar de principal no se fusionan IDs por título ni se publican
        # simultáneamente las dos versiones de una cita deportiva.
        limites = {f: set(ids) for f, ids in control['eventos'].items() if f in permitidas}
        salida['eventos'] = [e for e in salida['eventos'] if any(
            p['fuente'] not in limites or e['id'] in limites[p['fuente']] for p in e['fuentes'])]
        usados = {k for e in salida['eventos'] for k in e['objetivos']}
        for e in salida['eventos']:
            for sesion in e.get('programa', []):
                usados.update(sesion['objetivos'])
        usados.update(k for tabla in tablas for k in tabla['objetivos'])
        salida['entidades'] = {k: v for k, v in entidades.items() if k in usados}
        salida['relaciones'] = [r for r in relaciones if nucleo.clave(r['origen']) in usados
            and nucleo.clave(r['destino']) in usados and (not r['ambito'] or nucleo.clave(r['ambito']) in usados)]
        salida['cobertura_colecciones'] = [deepcopy(c) for c in control['colecciones'] if c['fuente'] in permitidas]
    return salida


def subir(datos):
    if datos['revision']:
        raise ValueError('Una revisión completa no se publica: selecciona las fuentes')
    import boto3
    from botocore.config import Config
    obligatorias = ('R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET')
    if any(not os.environ.get(k) for k in obligatorias):
        raise ValueError('Faltan credenciales R2 para publicar el calendario')
    cliente = boto3.client('s3',
        endpoint_url=f'https://{os.environ["R2_ACCOUNT_ID"]}.r2.cloudflarestorage.com',
        aws_access_key_id=os.environ['R2_ACCESS_KEY_ID'],
        aws_secret_access_key=os.environ['R2_SECRET_ACCESS_KEY'], region_name='auto',
        config=Config(retries={'max_attempts': 3, 'mode': 'standard'}))
    cliente.put_object(Bucket=os.environ['R2_BUCKET'], Key='calendario.json',
        Body=json.dumps(datos, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode(),
        ContentType='application/json; charset=utf-8', CacheControl='public, max-age=60')


def main(argv=None):
    from calendario import guardar
    ap = argparse.ArgumentParser(description=__doc__)
    origen = ap.add_mutually_exclusive_group(required=True)
    origen.add_argument('--entrada', help='Exportación v2 para revisión local')
    origen.add_argument('--turso', action='store_true', help='Leer directamente la base del calendario')
    ap.add_argument('--salida', help='Exportación opcional para revisión local')
    ap.add_argument('--fuentes', help='Fuentes seleccionadas para publicación, separadas por comas')
    ap.add_argument('--fuentes-control', action='store_true',
                    help='Añadir los principales deportivos con recogida validada y su cobertura')
    ap.add_argument('--publicar', action='store_true')
    ap.add_argument('--revisar', action='store_true',
                    help='Imprimir antes el informe de agenda.revision de todas las fuentes, con la misma carga')
    ap.add_argument('--lectura-sql', action='store_true',
                    help='Preparar y publicar la proyección indexada en el mismo Turso (requiere --fuentes)')
    ap.add_argument('--agrupar-atletismo', action='store_true',
                    help='Publicar juntas las fichas de atletismo que son la misma cita, sin tocar el núcleo')
    args = ap.parse_args(argv)
    if args.fuentes_control and (not args.turso or args.fuentes is None):
        ap.error('--fuentes-control requiere --turso y una selección --fuentes explícita')
    if args.lectura_sql and (not args.turso or args.fuentes is None):
        ap.error('--lectura-sql requiere --turso y --fuentes explícitas')
    if args.turso:
        from .turso import abrir
        remoto = abrir()
        # En una pasada el cliente es compartido: las métricas de este paso son la diferencia.
        leidas, escritas = remoto.cliente.leidas, remoto.cliente.escritas
        calendario = remoto.cargar()
        if calendario is None or 'nucleo' not in calendario:
            raise ValueError('Preparar el núcleo de Turso antes de publicar')
        n = calendario['nucleo']
    else:
        with open(args.entrada, encoding='utf-8') as archivo:
            n = json.load(archivo)
    from shared.territorios.limites import cargar as cargar_limites
    limites = cargar_limites()
    if args.revisar:
        # Proyección propia de todas las fuentes: filtrar la publicable no la sustituye.
        from .revision import revisar
        print(json.dumps(revisar(n, None, limites), ensure_ascii=False, indent=2))
    control = None
    fuentes = None if args.fuentes is None else [f for f in args.fuentes.split(',') if f]
    if args.fuentes_control:
        from .control import Repositorio
        repo = Repositorio(remoto=remoto)
        repo.inicializar()
        control = repo.publico()
        fuentes = sorted(set(fuentes) | (control['eventos'].keys() & n['fuentes'].keys()))
    cobertura, avisos = {}, []
    datos = proyectar(n, fuentes, control=control, limites_municipales=limites, informe=cobertura,
                      agrupar_atletismo=args.agrupar_atletismo, avisos=avisos)
    if args.agrupar_atletismo:
        print(f'[agenda] Atletismo agrupado: {len(set(datos["alias"].values()))} citas reúnen '
              f'{len(datos["alias"])} fichas más')
        for a in avisos:
            print(f'[agenda] Decisión sin aplicar, {a["decision"]}: {a["motivo"]}')
    for linea in clasificador.informe(cobertura):
        print(linea)
    sin_limites = sorted({p for e in datos['entidades'].values() for r in e.get('ubicacion_resoluciones', ())
                          if r['motivo'] == 'limites_no_disponibles' for p in r['provincias']})
    if sin_limites and (args.publicar or args.lectura_sql):
        raise ValueError('Límites municipales no disponibles para publicar: ' + ', '.join(sin_limites))
    if args.salida:
        guardar(args.salida, datos)
    if args.lectura_sql:
        from turso_http import filas
        from .lectura import COMPONENTES, cambios, estado, huellas, preparar, planificar
        preparada = preparar(datos)
        previo = estado(lambda s: [filas(r) for r in remoto.cliente.transaccion(s, escritura=False)])
        remoto.cliente.transaccion(planificar(preparada, remoto.revision, previo))
        # Cuántos eventos y entidades se reescriben, y qué parte: separa cambios reales de amplificación.
        nuevas, viejas = huellas(preparada)[0], (previo or {}).get('huellas', {})
        cambiadas = cambios(preparada, previo)
        partes = ', '.join(f'{c} {sum(c in v for (t, _), v in cambiadas.items() if t == "evento")}'
                           for c in COMPONENTES)
        print(f'[agenda] Lectura SQL {"diferencial" if previo else "completa"}: {len(preparada["tramos"])} tramos; '
              f'{sum(t == "evento" for t, _ in cambiadas)} eventos ({partes}) y '
              f'{sum(t == "entidad" for t, _ in cambiadas)} entidades reescritos, '
              f'{len(viejas.keys() - nuevas.keys())} retirados; '
              f'{remoto.cliente.leidas - leidas} filas leídas, {remoto.cliente.escritas - escritas} escritas')
    if args.publicar:
        subir(datos)
        if args.lectura_sql:
            estadisticas.publicar(preparada)
    print(f'[agenda] Lectura: {len(datos["eventos"])} eventos, {len(datos["clasificaciones"])} tablas')


if __name__ == '__main__':
    main()
