"""Identidades territoriales comunes. Los nombres nunca resuelven identidades.

INE municipal: instantánea a 01-01-2026, no un registro de vigencias históricas.
Un código desconocido o de otro sistema queda sin resolver, sin impedir importar.
"""

from copy import deepcopy
from functools import lru_cache
import json
from pathlib import Path
import re
import unicodedata


CARPETA = Path(__file__).resolve().parent


def _nombre(texto):
    s = ''.join(c for c in unicodedata.normalize('NFD', texto.casefold()) if unicodedata.category(c) != 'Mn')
    return ' '.join(re.findall(r'\w+', s))


def _formas(nombre):
    """«Coruña, A» → «a coruña»; «Ayala/Aiara» → las dos y la conjunta."""
    partes = [nombre, *nombre.split('/')]
    return {_nombre(' '.join(reversed(p.split(', ', 1)))) for p in partes} | {_nombre(nombre)}


class Catalogo:
    def __init__(self, administracion, municipios, paises):
        self.version = (administracion['version'], municipios['version'], paises['version'])
        self.fecha_referencia = municipios['fecha_referencia']
        self.entidades = {}
        self.codigos = {}
        self._nombres = None
        self._provincias = None
        for codigo, nombre, editorial in paises['paises']:
            identidad = 'pais:' + codigo
            if (not isinstance(codigo, str) or len(codigo) != 2 or not codigo.isascii() or not codigo.isalpha()
                    or codigo != codigo.upper() or identidad in self.entidades or not nombre
                    or (editorial is not None and (not editorial or ('medios:pais', editorial) in self.codigos))):
                raise ValueError('País o código editorial inválido o duplicado')
            self.entidades[identidad] = {'id': identidad, 'tipo': 'pais', 'nombre': nombre, 'padre': None}
            self.codigos['iso3166-1:alpha2', codigo] = identidad
            if editorial is not None:
                self.codigos['medios:pais', editorial] = identidad

        def agregar(tipo, codigo, nombre, padre, sistema):
            identidad = 'es:' + tipo + ':' + codigo
            if identidad in self.entidades or padre not in self.entidades or not nombre:
                raise ValueError('Territorio duplicado o sin padre/nombre')
            self.entidades[identidad] = {'id': identidad, 'tipo': tipo, 'nombre': nombre, 'padre': padre}
            self.codigos[sistema, codigo] = identidad
            return identidad

        for codigo, nombre, region in administracion['regiones']:
            identidad = agregar('autonomia', codigo, nombre, 'pais:ES', 'ine:autonomia')
            self.codigos['medios:region', region] = identidad
        for codigo, nombre, autonomia in administracion['provincias']:
            agregar('provincia', codigo, nombre, 'es:autonomia:' + autonomia, 'ine:provincia')
        for codigo, control, nombre in municipios['municipios']:
            if (not isinstance(codigo, str) or len(codigo) != 5 or not codigo.isascii()
                    or not codigo.isdigit() or not isinstance(control, str)
                    or len(control) != 1 or control not in '0123456789'):
                raise ValueError('Código municipal INE inválido')
            identidad = agregar('municipio', codigo, nombre, 'es:provincia:' + codigo[:2], 'ine:municipio')
            self.codigos['ine:municipio:dc', codigo + control] = identidad

    def contradice(self, identidad, literal):
        """El literal es el nombre oficial de otro municipio de la misma provincia.

        Solo contradice: no devuelve cuál, porque un nombre nunca resuelve una
        identidad. Un nombre que no es de ningún municipio (pedanía, barrio) calla.
        """
        dato = self.entidades.get(identidad)
        if not dato or dato['tipo'] != 'municipio' or not isinstance(literal, str) or not _nombre(literal):
            return False
        if self._nombres is None:
            self._nombres = {}
            for e in self.entidades.values():
                if e['tipo'] == 'municipio':
                    for forma in _formas(e['nombre']):
                        self._nombres.setdefault((e['padre'], forma), set()).add(e['id'])
        homonimos = self._nombres.get((dato['padre'], _nombre(literal)), set())
        return bool(homonimos) and identidad not in homonimos

    def provincias_disjuntas(self, literal_a, literal_b):
        """Los dos literales son nombres exactos de municipios de provincias distintas.

        Solo responde sí o no: un nombre nunca resuelve una identidad. Un homónimo
        aporta todas sus provincias, y un nombre que no es de ningún municipio
        (instalación, exónimo, «a designar») calla.
        """
        if self._provincias is None:
            self._provincias = {}
            for e in self.entidades.values():
                if e['tipo'] == 'municipio':
                    for forma in _formas(e['nombre']):
                        if forma:
                            self._provincias.setdefault(forma, set()).add(e['padre'])
        pa, pb = (self._provincias.get(_nombre(x), set()) if isinstance(x, str) else set()
                  for x in (literal_a, literal_b))
        return bool(pa and pb) and pa.isdisjoint(pb)

    def resolver(self, sistema, codigo):
        if not isinstance(codigo, str):
            return None  # No recuperar ceros perdidos ni adivinar el sistema del proveedor.
        identidad = self.codigos.get((sistema, codigo))
        if identidad is None:
            return None
        return self.territorio(identidad)

    def territorio(self, identidad):
        if identidad not in self.entidades:
            return None
        dato = deepcopy(self.entidades[identidad])
        padres, padre = [], dato['padre']
        while padre:
            padres.append(padre)
            padre = self.entidades[padre]['padre']
        return {**dato, 'ancestros': padres}


@lru_cache(maxsize=1)
def cargar():
    return Catalogo(json.loads((CARPETA / 'administracion.json').read_text(encoding='utf-8')),
                    json.loads((CARPETA / 'municipios.json').read_text(encoding='utf-8')),
                    json.loads((CARPETA / 'paises.json').read_text(encoding='utf-8')))


def resolver(sistema, codigo):
    return cargar().resolver(sistema, codigo)


# La cobertura de un medio llega como mucho a provincia: bajar a ciudad o comarca
# no es fiable (ver relacionador.md). La sede de un emisor sí puede ser municipal.
NIVELES_COBERTURA = ('pais', 'autonomia', 'provincia')


def _nivel(identidad):
    dato = cargar().territorio(identidad) if isinstance(identidad, str) else None
    return dato['tipo'] if dato else None


def evidencia_valida(e):
    """Una evidencia nombra su fuente (`url` o `doc`) y el dato observado."""
    return (isinstance(e, dict) and isinstance(e.get('dato'), str) and bool(e['dato'].strip())
            and any(isinstance(e.get(k), str) and e[k].strip() for k in ('url', 'doc')))


def _bloque_publicable(b, ids, niveles=None):
    """Todo o nada: resuelto, con evidencias, y cada identidad existente y de un
    nivel admitido. Un bloque a medias no publica sus destinos buenos."""
    return (isinstance(b, dict) and b.get('estado') == 'resuelto'
            and isinstance(b.get('evidencias'), list) and bool(b['evidencias'])
            and all(map(evidencia_valida, b['evidencias']))
            and isinstance(ids, list) and bool(ids)
            and all(_nivel(t) and (niveles is None or _nivel(t) in niveles) for t in ids))


def sedes_medio(medio):
    """Dónde está el emisor. Nunca localiza ni cubre; es una relación aparte.
    Solo las sedes publicables: pendiente o en conflicto no publican nada."""
    sedes = medio.get('sede')
    return [{'territorio': s['territorio'], 'papel': 'sede', 'funcion': s.get('funcion', 'editorial')}
            for s in (sedes if isinstance(sedes, list) else [])
            if isinstance(s, dict) and _bloque_publicable(s, [s.get('territorio')])]


def cobertura_medio(medio):
    """Cobertura editorial; no atribuye territorio a cada artículo.
    Una `cobertura` explícita sustituye a la proyección heredada de `region` y
    `ambito`; pendiente, en conflicto o inválida, no publica nada y **no
    reactiva** la heredada."""
    explicita = medio.get('cobertura')
    if explicita is not None:
        ids = explicita.get('territorios') if isinstance(explicita, dict) else None
        if not _bloque_publicable(explicita, ids, NIVELES_COBERTURA):
            return []
        return [{'territorio': t, 'papel': 'cobertura_editorial'} for t in dict.fromkeys(ids)]
    if medio.get('region'):
        territorio = resolver('medios:region', medio['region'])
    elif medio.get('ambito') == 'nacional' and not medio.get('pais'):
        territorio = resolver('iso3166-1:alpha2', 'ES')
    else:
        territorio = None
    return [{'territorio': territorio['id'], 'papel': 'cobertura_editorial'}] if territorio else []


def territorios_medio(medio):
    """País de clasificación, sede y cobertura son relaciones distintas."""
    relaciones = cobertura_medio(medio)
    pais = resolver('medios:pais', medio.get('pais'))
    if pais:
        relaciones.append({'territorio': pais['id'], 'papel': 'pais_catalogo'})
    return relaciones + sedes_medio(medio)


def problemas_territoriales(medio):
    """Identidades de `sede`/`cobertura` inexistentes y coberturas (incluidos sus
    candidatos) por debajo de provincia. Tolera formas inválidas: de esas se ocupa
    `medios.problemas_forma_emisor`."""
    def ids(x):
        return [t for t in x if isinstance(t, str) and t] if isinstance(x, list) else []
    sedes = [s for s in medio.get('sede') or [] if isinstance(s, dict)] if isinstance(medio.get('sede'), list) else []
    cobertura = medio.get('cobertura') if isinstance(medio.get('cobertura'), dict) else {}
    sede_ids = [t for s in sedes for t in ids([s.get('territorio')] + ids(s.get('candidatos')))]
    cob_ids = ids(cobertura.get('territorios')) + ids(cobertura.get('candidatos'))
    problemas = [f"{medio['d']}: territorio desconocido {t!r}"
                 for t in sede_ids + cob_ids if not _nivel(t)]
    problemas += [f"{medio['d']}: cobertura en {_nivel(t)} {t!r}; el máximo detalle es provincia"
                  for t in cob_ids if _nivel(t) and _nivel(t) not in NIVELES_COBERTURA]
    return problemas
