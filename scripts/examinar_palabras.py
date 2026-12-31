"""Repite el examen de los temas con ficheros `all` ya bajados, sin red.

    python scripts/examinar_palabras.py CARPETA SALIDA.json DÍA [DÍA…]

CARPETA tiene AAAA-MM-DD.json. Escribe los temas en SALIDA.json y, si ese
fichero ya existía, dice qué temas entran y salen respecto a él: así se ve
qué hace un cambio en cosecha/palabras_ajustes.py. Uno a uno con --procesos 1
(cada proceso ocupa memoria; la lectura es una sola).
"""

import argparse
import gc
import json
from multiprocessing import get_context
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from cosecha import palabras  # noqa: E402

DIAS, MEDIOS, VOC, PREVIOS = {}, {}, None, {}


def _dia(fecha):
    t0 = time.monotonic()
    antes = [d for d in sorted(DIAS) if d < fecha]
    dia = palabras.Dia(DIAS[fecha], [PREVIOS[d] for d in antes[-palabras.aj.DIAS_BASE:]], VOC)
    temas, _ = palabras.temas(dia, [PREVIOS[d] for d in antes], MEDIOS)
    return fecha, temas, time.monotonic() - t0


def main():
    global VOC
    p = argparse.ArgumentParser()
    p.add_argument('carpeta', type=Path)
    p.add_argument('salida', type=Path)
    p.add_argument('dias', nargs='+')
    p.add_argument('--primeros', type=int, default=10)
    p.add_argument('--procesos', type=int, default=3)
    a = p.parse_args()

    t0 = time.monotonic()
    nombres = palabras.cargar_nombres()
    for f in sorted(a.carpeta.glob('????-??-??.json')):
        payload = json.loads(f.read_text(encoding='utf-8'))
        MEDIOS.update(payload['medios'])
        DIAS[f.stem] = palabras.leer_titulares(payload, nombres=nombres)
    t1 = time.monotonic()
    VOC = palabras.Vocabulario(DIAS.values(), nombres)
    PREVIOS.update((d, palabras.preparar(x, VOC)) for d, x in DIAS.items())
    print(f'leer {t1 - t0:.0f} s · vocabulario {time.monotonic() - t1:.0f} s · {len(DIAS)} días', flush=True)

    antes = json.loads(a.salida.read_text(encoding='utf-8')) if a.salida.exists() else {}
    res = dict(antes)
    gc.freeze()     # los hijos comparten esta memoria sin copiarla
    with get_context('fork').Pool(a.procesos) as pool:
        for fecha, temas, seg in pool.imap(_dia, a.dias):
            res[fecha] = temas
            print(f'\n## {fecha} · {seg:.0f} s')
            for k in temas[:a.primeros]:
                print(f"{k['medios']} medios · {k['titulares']} tit. | "
                      f"{' · '.join(k['nombre'])} | {k['ejemplos'][0]['t'] if k['ejemplos'] else ''}")
            if fecha in antes:
                viejos, nuevos = ({' · '.join(k['nombre']) for k in x[:a.primeros]} for x in (antes[fecha], temas))
                print('  ENTRAN:', sorted(nuevos - viejos), '\n  SALEN:', sorted(viejos - nuevos), flush=True)
    a.salida.write_text(json.dumps(res, ensure_ascii=False), encoding='utf-8')


if __name__ == '__main__':
    main()
