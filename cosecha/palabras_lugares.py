"""Nombres de sitio de cada comunidad: que en Málaga se escriba «Málaga» no
dice de qué se habla. Salen de shared/territorios/."""

import json
import re

from . import palabras_ajustes as aj
from .palabras import _RE_PALABRA, plegar
from .palabras_nombres import SHARED

# Gentilicios: raíz y terminaciones, que no están en ninguna lista del INE.
GENTILICIOS = """andaluz malagueñ sevillan cordobes granadin gaditan onubens jienens almeriens
aragones zaragozan turolens oscens asturian gijones ovetens balear mallorquin menorquin ibicenc canari
tinerfeñ cantabr santanderin castellan leones vallisoletan burgales salmantin zamoran segovian abulens
palentin sorian manchego toledan albaceteñ catalan barcelones tarraconi valencian alicantin castellonens
extremeñ cacereñ pacens gallego gallega gallegos gallegas galego galega galegos galegas vigues coruñes lucens orensan
pontevedres madrileñ murcian navarr pamplones pamplonic vasc euskal bilbain vizcain guipuzcoan alaves donostiarr
riojan ceuti melillens"""
_RE_GENTILICIO = re.compile(rf"(?:{'|'.join(GENTILICIOS.split())})[aeo]?s?")

# Islas y nombres de la comunidad que no son municipio ni provincia.
OTROS = frozenset("""mallorca menorca ibiza eivissa formentera pitiusas tenerife canaria lanzarote fuerteventura
gomera hierro palma euskadi euskal herria catalunya castilla mancha""".split())


def _partes(texto):
    return [plegar(m.group()) for m in _RE_PALABRA.finditer(texto)]


def todos(sale):
    """{comunidad: palabras que forman nombres de sitio en ella}, con sus
    partes: «Don» y «Benito». De un municipio, solo si su nombre entero sale en
    los titulares (`sale(palabras)`): por Junta de Traslaloma, que no sale, la
    Junta no es un sitio en Castilla y León."""
    leer = lambda f: json.loads((SHARED / 'territorios' / f).read_text(encoding='utf-8'))
    adm, municipios = leer('administracion.json'), leer('municipios.json')['municipios']
    region = {c: nombre for c, nombre, _ in adm['regiones']}
    out = {nombre: {*_partes(nombre), *OTROS} for nombre in region.values()}
    de = {}
    for c, nombre, r in adm['provincias']:
        de[c] = region[r]
        out[region[r]].update(_partes(nombre))
    for c, _, nombre in municipios:
        for x in nombre.split('/'):             # «Elche/Elx»
            if sale(ps := _partes(x)):
                out[de[c[:2]]].update(ps)
    return out


def es_lugar(clave, lugares):
    """¿Es solo un sitio o un gentilicio? «junta de andalucia» no lo es, ni
    «pp»: hace falta alguna palabra, y que todas lo sean."""
    ps = [p for p in clave.split(' ') if p not in aj.VACIAS]
    return bool(ps) and all(p in lugares or _RE_GENTILICIO.fullmatch(p) for p in ps)
