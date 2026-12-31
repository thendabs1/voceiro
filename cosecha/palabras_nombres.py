"""Nombres normalizados: que lo mismo se cuente siempre como lo mismo, se
escriba como se escriba. La tabla es `nombres.json` (qué poner en ella y cómo,
en cosecha/README.md); los lugares y los deportes toman sus nombres de los
catálogos de `shared/`."""

from collections import defaultdict
from pathlib import Path
import json

TABLA = Path(__file__).with_name('nombres.json')
SHARED = Path(__file__).resolve().parent.parent / 'shared'


def quita(a, b):
    """¿Puede la forma `a` quitarle palabras a `b` en un titular? Como `en` va
    de izquierda a derecha y a igual comienzo gana la larga, solo si `b` empieza
    dentro de `a`, o a la vez sin ser más larga."""
    return any(a[i:i + len(b)] == b[:len(a) - i] for i in range(len(a)) if i or len(b) <= len(a))


class Nombres:
    """Busca los nombres de la tabla en un titular ya troceado.

    fichas: [{'id', 'nombre', 'tipo', 'formas', 'salvo'?}]. Una forma se
    compara sin tildes; la que lleva mayúscula, solo donde el titular también
    la lleva (o donde no dice nada: al empezar frase). De las que casan en un
    sitio manda la más larga, y `salvo` son las que ganan sin contar."""

    def __init__(self, fichas, trocear):
        """trocear(texto) → (claves, mayúsculas) como en un titular."""
        self.fichas, self._por, dueno = {}, defaultdict(list), {}
        for f in fichas:
            if f['id'] in self.fichas:
                raise ValueError(f"nombres: id repetido {f['id']!r}")
            formas = [trocear(x) for x in f['formas']]
            propia = ' '.join(trocear(f['nombre'])[0])
            self.fichas[f['id']] = {
                'id': f['id'], 'nombre': f['nombre'], 'tipo': f['tipo'], 'clave': propia,
                'formas': list(dict.fromkeys(' '.join(c) for c, _ in formas)),
                'escrita': sorted({*f['formas'], *(f'-{x}' for x in f.get('salvo', ()))}),
            }
            if propia not in self.fichas[f['id']]['formas']:
                raise ValueError(f"nombres: {f['nombre']!r} no está entre sus formas")
            for claves, altas in formas:
                k = ' '.join(claves)
                if dueno.setdefault(k, f['id']) != f['id']:
                    raise ValueError(f"nombres: {k!r} está en {dueno[k]!r} y en {f['id']!r}")
                self._por[claves[:2]].append((claves, altas, f['id']))
        for f in fichas:
            for claves, altas in map(trocear, f.get('salvo', ())):
                if ' '.join(claves) not in dueno:       # si es de otro, ya gana él
                    self._por[claves[:2]].append((claves, altas, None))
        for v in self._por.values():
            v.sort(key=lambda x: -len(x[0]))
        self._primeras = {k[0] for k in self._por}

    def en(self, claves, mayus):
        """((id, i, j), …): los nombres de un titular y dónde están."""
        out, libre = [], 0
        for i, c in enumerate(claves):
            if i < libre or c not in self._primeras:
                continue
            # Por sus dos primeras palabras: con «el» empiezan decenas de formas.
            for forma, altas, ident in (*self._por.get(claves[i:i + 2], ()), *self._por.get((c,), ())):
                j = i + len(forma)
                if claves[i:j] == forma and all(m or not a for m, a in zip(mayus[i:j], altas)):
                    libre = j
                    if ident:
                        out.append((ident, i, j))
                    break
        return tuple(out)


def _catalogo():
    """{referencia: (tipo, [nombres])} de los lugares y deportes de shared/."""
    leer = lambda ruta: json.loads((SHARED / ruta).read_text(encoding='utf-8'))
    out = {}
    for c, nombre, _ in leer('territorios/administracion.json')['provincias']:
        out[f'provincia:{c}'] = ('lugar', nombre.split('/'))
    for c, _, nombre in leer('territorios/municipios.json')['municipios']:
        out[f'municipio:{c}'] = ('lugar', nombre.split('/'))
    for c, x in leer('catalogo-tematico.json')['conceptos'].items():
        if 'deportes' in x['padres']:
            out[f'concepto:{c}'] = ('deporte', [n.lower() for n in x['nombres'].values()])
    return out


def fichas(ruta=TABLA):
    """Las de la tabla. Una con `catalogo` toma de shared/ el tipo y las
    formas, y puede añadir otras o cambiar el nombre que se enseña."""
    out, catalogo = [], None
    for f in json.loads(Path(ruta).read_text(encoding='utf-8'))['nombres']:
        if 'catalogo' in f:
            catalogo = catalogo or _catalogo()
            tipo, formas = catalogo[f['catalogo']]
            formas = list(dict.fromkeys([*formas, *f.get('formas', ())]))
            f = {'id': f['catalogo'], 'nombre': formas[0], 'tipo': tipo, **f, 'formas': formas}
        out.append(f)
    return out
