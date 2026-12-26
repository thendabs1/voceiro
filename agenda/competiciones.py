"""Catálogo único de competiciones (competiciones.json): qué hay y de dónde sale.

Añadir una es añadirla al JSON y ejecutar scripts/generar_competiciones.py, que
hace la copia del navegador y los workers. No decide qué enseña Voceiro.
"""

import json
from pathlib import Path


COMPETICIONES = json.loads(Path(__file__).with_name('competiciones.json').read_text(encoding='utf-8'))
# Atletismo se recoge por ventana y no lleva control de temporadas.
TEMPORADAS = {c: x['calendario'] for c, x in COMPETICIONES.items() if x['calendario'].get('temporadas', True)}
