"""
De qué hablan los titulares (tarea diaria, detrás de estadisticas.py).

  1. Lee los ficheros `all` de la ventana de R2 y, de los días que ya
     salieron de ella, su recuento guardado.
  2. Vuelve a hacer el índice entero: qué es una expresión o un plural lo dice
     el periodo completo. Los temas, solo de los días que aún cambian o faltan.
  3. Publica los `palabras*.json` (cosecha/README.md), con palabras.json el
     último y solo si lo demás subió.

Uso: python palabras.py
     python palabras.py --local CARPETA SALIDA   (AAAA-MM-DD.json ya bajados)
"""

import argparse
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime, timedelta
from functools import partial
import gc
import json
from multiprocessing import get_context
import os
from pathlib import Path
import re
import tempfile
import time

from cosecha import config, r2
from cosecha import estadisticas as est
from cosecha import palabras
from cosecha import palabras_ajustes as aj
from cosecha import palabras_buscador as pb

DIAS_SERIE = 90         # días de las series del buscador
TEMAS_NOCHE = 8         # días de temas por ejecución: al estrenarse faltan todos
RECUENTOS_SALEN = 3     # días a punto de dejar la ventana: su recuento, con lo último que se sabe
TEMAS_ANTES = 7         # días anteriores para poder decir qué es noticia
_RE_GUARDADO = re.compile(r'^palabras-(recuento|temas)-(\d{4}-\d{2}-\d{2})\.json$')
G = {}                  # lo que los procesos heredan sin copiar


def _escribir(nombre, payload):
    ruta = G['carpeta'] / nombre
    ruta.write_text(json.dumps({'generado': G['generado'], **payload}, ensure_ascii=False, separators=(',', ':')),
                    encoding='utf-8')
    return str(ruta)


def _temas(dia):
    antes = [d for d in sorted(G['previos']) if d < dia]
    lista = [x for x in G['dias'][dia] if aj.en_temas(G['medios'][x.d]['g'])]
    mirado = palabras.Dia(lista, [G['previos'][d] for d in antes[-aj.DIAS_BASE:]], G['voc'])
    temas, titulares = palabras.temas(mirado, [G['previos'][d] for d in antes], G['medios'])
    grupos = mirado.por_grupo(G['medios'])
    cabeza = {'fecha': dia, 'provisional': not est.cerrado(dia, G['hoy'])}
    _escribir(f'palabras-temas-{dia}.json', {
        **cabeza, **{que: sum(x[i] for x in grupos.values()) for i, que in enumerate(('titulares', 'medios'))},
        'grupos': grupos,
        'dias': [*antes, dia], 'temas': temas})
    _escribir(f'palabras-temas-titulares-{dia}.json', {**cabeza, 'temas': titulares})
    return temas


def _recuento(dia):
    _escribir(f'palabras-recuento-{dia}.json', palabras.recuento(G['dias'][dia], G['voc'], dia))


def _trozo(i):
    payload, partes = G['ind'].trozo(i)
    _escribir(f'palabras-b-{i:03}.json', payload)
    return partes


def _trozo_titulares(i):
    _escribir(f'palabras-t-{i:03}.json', G['ind'].trozo_titulares(i))


def dias_de_temas(dias, guardados, hoy):
    """Días cuyos temas hay que calcular, del más reciente al más antiguo: los
    que no están o se guardaron cuando el día aún podía cambiar.
    guardados: {día: fecha en que se guardó}."""
    orden = sorted(dias)
    faltan = [d for i, d in enumerate(orden) if i >= TEMAS_ANTES
              and (d not in guardados or not est.cerrado(d, guardados[d]))]
    return faltan[::-1][:TEMAS_NOCHE]


def dias_de_recuento(dias, guardados, salen=()):
    """Días cuyo recuento hay que guardar: los que aún cambian o faltan, y los
    que van a dejar la ventana. Los de en medio no los lee nadie."""
    return [d for d in sorted(dias) if d in salen or d not in guardados or not est.cerrado(d, guardados[d])]


def construir(carpeta, leidos, medios, nombres, hoy, antiguos=None, guardados=None, recuentos=None, salen=(),
              procesos=None):
    """Escribe en `carpeta` todos los ficheros. leidos: {día: [Titular]};
    antiguos: {día: función que lee su recuento}; guardados y recuentos:
    {día: cuándo se guardaron sus temas y su recuento}; salen: los días a
    punto de dejar la ventana."""
    t0 = time.monotonic()
    def paso(que):
        print(f'[palabras] {que}: {time.monotonic() - t0:.0f} s', flush=True)
    voc = palabras.Vocabulario(leidos.values(), nombres)
    paso('vocabulario')
    calcular = dias_de_temas(leidos, guardados or {}, hoy)
    sin_deporte = lambda xs: [x for x in xs if aj.en_temas(medios[x.d]['g'])]
    G.update(carpeta=Path(carpeta), dias=leidos, medios=medios, voc=voc, hoy=hoy,
             generado=datetime.now(config.TZ_MADRID).isoformat(timespec='seconds'),
             previos={d: palabras.preparar(sin_deporte(x), voc) for d, x in leidos.items()} if calcular else {})
    ind = G['ind'] = pb.Indice(leidos, medios, voc, antiguos)
    paso('índice')
    # `fork`: los procesos comparten esta memoria (1-2 GB) sin copiarla. Si el
    # sistema mata uno, esto falla; `multiprocessing.Pool` esperaría sin fin.
    gc.collect()
    gc.freeze()
    with ProcessPoolExecutor(procesos or min(4, os.cpu_count() or 1), get_context('fork')) as pool:
        temas = dict(zip(calcular, pool.map(_temas, calcular)))
        paso(f'temas de {len(calcular)} días')
        contar = dias_de_recuento(leidos, recuentos or {}, salen)
        list(pool.map(_recuento, contar))
        paso(f'recuentos de {len(contar)} días')
        lista, filas, propias_m, propias_c = pb.juntar(pool.map(_trozo, range(aj.TROZOS), chunksize=4))
        paso('trozos del índice')
        list(pool.map(_trozo_titulares, range(aj.TROZOS_TITULARES), chunksize=4))
        paso('titulares por palabra')
    extra = pb.por_medio(ind, leidos)
    for d in ind.medios:
        _escribir(f'palabras-medio-{d}.json', pb.medio(ind, d, extra[d], filas.get(d, ()), propias_m.get(d, ())))
    _escribir('palabras-comunidades.json', pb.comunidades(ind, propias_c))
    _escribir('palabras-lista.json', {'palabras': [[k, t, n] for n, k, t, _ in lista[:aj.LISTA]]})
    con_temas = set(guardados or ()) | set(calcular)
    ultimos = temas[calcular[0]][:aj.SUGERENCIAS_TEMAS] if calcular else []
    provisionales = [d for d in leidos if not est.cerrado(d, hoy)]
    _escribir('palabras.json', pb.general(
        ind, con_temas, [t['nombre'][0] for t in ultimos] + aj.SUGERENCIAS, min(provisionales, default=None)))
    paso('medios, comunidades y general')
    return sorted(str(p) for p in Path(carpeta).glob('palabras*.json'))


def leer_guardados(client):
    """{día: fecha en que se guardó} de los recuentos y de los temas."""
    recuentos, temas = {}, {}
    for page in client.get_paginator('list_objects_v2').paginate(Bucket=r2.R2_BUCKET, Prefix='palabras-'):
        for obj in page.get('Contents', []):
            if m := _RE_GUARDADO.match(obj['Key']):
                cual = recuentos if m[1] == 'recuento' else temas
                cual[m[2]] = obj['LastModified'].astimezone(config.TZ_MADRID).date()
    return recuentos, temas


def bajar_ventana(client, hoy, nombres):
    """({día: [Titular]}, medios, días que saldrán en las próximas noches) de
    los que siguen en R2, sin hoy. Cada fichero se suelta al leerlo: juntos
    ocuparían varios GB."""
    inventario = json.loads(r2._bajar_inventario(client) or b'{}')
    claves = {d['fecha']: d['all']['file'] for d in inventario.get('dias', [])
              if d.get('fecha', '') < hoy.isoformat() and (d.get('all') or {}).get('file')}
    # Por su puesto en el inventario, que también cuenta hoy y los días vacíos.
    fechas = sorted(d['fecha'] for d in inventario.get('dias', []) if d.get('fecha'))
    salen = fechas[:max(0, len(fechas) - config.DIAS_VENTANA + RECUENTOS_SALEN)]
    leidos, medios = {}, {}
    for dia in sorted(claves)[-config.DIAS_VENTANA:]:
        payload = json.loads(client.get_object(Bucket=r2.R2_BUCKET, Key=claves[dia])['Body'].read())
        medios.update(payload['medios'])
        leidos[dia] = palabras.leer_titulares(payload, nombres=nombres)
    return {d: x for d, x in leidos.items() if x}, medios, salen


def leer_recuento(client, clave):
    """Un recuento guardado, o None si está estropeado. Si lo que falla es la
    red, que falle todo: publicarlo como «sin dato» sería peor que esperar."""
    cuerpo = client.get_object(Bucket=r2.R2_BUCKET, Key=clave)['Body'].read()
    try:
        return json.loads(cuerpo)
    except ValueError:
        return None


def main():
    t0 = time.monotonic()
    client = r2._r2_client()
    if not client:
        raise SystemExit('[palabras!] faltan credenciales de R2')
    hoy = datetime.now(config.TZ_MADRID).date()
    nombres = palabras.cargar_nombres()
    leidos, medios, salen = bajar_ventana(client, hoy, nombres)
    if not leidos:
        raise SystemExit('[palabras!] no hay días en R2')
    print(f'[palabras] {len(leidos)} días, {sum(map(len, leidos.values()))} titulares: '
          f'{time.monotonic() - t0:.0f} s', flush=True)
    recuentos, guardados = leer_guardados(client)
    desde = (hoy - timedelta(days=DIAS_SERIE)).isoformat()
    # También los huecos de dentro de la ventana: un día sin `all` pudo contarse.
    # Pero no si se contó cuando aún cambiaba: sus titulares pueden estar ya en otro.
    antiguos = {d: partial(leer_recuento, client, f'palabras-recuento-{d}.json')
                for d, cuando in recuentos.items()
                if desde <= d < hoy.isoformat() and d not in leidos and est.cerrado(d, cuando)}
    with tempfile.TemporaryDirectory() as carpeta:
        rutas = construir(carpeta, leidos, medios, nombres, hoy, antiguos, guardados, recuentos, salen)
        indice = [p for p in rutas if os.path.basename(p) == 'palabras.json']
        _, _, errores = r2.subir_a_r2([p for p in rutas if p not in indice])
        if not errores:
            _, _, errores = r2.subir_a_r2(indice)
    if errores:
        raise SystemExit(f'[palabras!] {errores} ficheros sin subir')


def local(carpeta, salida):
    t0 = time.monotonic()
    nombres, leidos, medios = palabras.cargar_nombres(), {}, {}
    for f in sorted(carpeta.glob('????-??-??.json')):
        payload = json.loads(f.read_text(encoding='utf-8'))
        medios.update(payload['medios'])
        leidos[f.stem] = palabras.leer_titulares(payload, nombres=nombres)
    print(f'[palabras] leer {len(leidos)} días: {time.monotonic() - t0:.0f} s', flush=True)
    salida.mkdir(parents=True, exist_ok=True)
    construir(salida, leidos, medios, nombres, date.fromisoformat(max(leidos)) + timedelta(days=1))


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--local', nargs=2, type=Path, metavar=('CARPETA', 'SALIDA'))
    a = p.parse_args()
    local(*a.local) if a.local else main()
