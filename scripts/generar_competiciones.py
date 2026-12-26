"""Copia del catálogo de competiciones para el navegador y los workers.

Sin el calendario ni los ID de la FEB: de dónde se recoge solo lo usa la agenda.
Uso: python scripts/generar_competiciones.py [--check]
"""

import argparse
import json
from pathlib import Path


RAIZ = Path(__file__).resolve().parents[1]
DESTINO = RAIZ / 'shared/consultas/competiciones.js'
SOLO_AGENDA = ('calendario', 'feb')


def javascript(competiciones):
    filas = (f'  {json.dumps(c)}: ' + json.dumps({k: v for k, v in x.items() if k not in SOLO_AGENDA}, ensure_ascii=False)
             for c, x in competiciones.items())
    return ('// Generado desde agenda/competiciones.json por scripts/generar_competiciones.py. No editar.\n'
            'export const COMPETICIONES = {\n' + ',\n'.join(filas) + ',\n};\n')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--check', action='store_true')
    args = p.parse_args()
    js = javascript(json.loads((RAIZ / 'agenda/competiciones.json').read_text(encoding='utf-8')))
    if not args.check:
        DESTINO.write_text(js, encoding='utf-8')
    elif DESTINO.read_text(encoding='utf-8') != js:
        raise SystemExit('Ejecutar python scripts/generar_competiciones.py')


if __name__ == '__main__':
    main()
