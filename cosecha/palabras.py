"""De qué hablan los titulares: temas del día, buscador de palabras y palabras
propias de cada medio. Sin red: recibe los ficheros `all` ya leídos; leer y
publicar es cosa de palabras.py, en la raíz.

Una clave es una palabra sin tildes y en minúscula, o una expresión: varias
claves seguidas separadas por un espacio («precio de la luz»)."""

from collections import Counter, defaultdict
from functools import lru_cache
import hashlib
import json
from sys import intern
import math
import re
import unicodedata

from . import estadisticas as est
from . import palabras_ajustes as aj
from . import palabras_nombres as tn
from .texto import _host_al_leer


# ─── Palabras de un titular ───

# El guion solo une cuando toca una cifra («8-M», «F-35»): «Madrid-Barça» son dos.
_RE_PALABRA = re.compile(r"[^\W_]+(?:[’'·][^\W_]+|(?<=\d)-[^\W_]+|-\d[^\W_]*)*", re.U)
_ACENTOS = {'\u0300', '\u0301', '\u0302', '\u0308'}


@lru_cache(maxsize=200_000)
def plegar(texto):
    """Minúsculas y sin tildes ni diéresis; ñ y ç se conservan."""
    s = unicodedata.normalize('NFD', texto.lower())
    if s.isascii():
        return s.replace('’', "'")
    return unicodedata.normalize('NFC', ''.join(c for c in s if c not in _ACENTOS)).replace('’', "'")


class Titular:
    """Un titular de un medio, ya troceado. `h` es su hora («HH:MM» o ''),
    `hd` si esa hora la declara el medio (si no, es estimada o de recogida),
    `s` la sección de su dirección y `n` los nombres de la tabla que lleva
    ((id, i, j), …). `claves` son sus palabras plegadas; `corte[i]` es 1 si
    entre la i-1 y la i hay algo más que un espacio o un guion; `mayus[i]`, 1 con mayúscula inicial, 0 sin ella y 2 donde no
    dice nada (al empezar frase o en un titular escrito entero así)."""
    __slots__ = ('d', 't', 'u', 'h', 'hd', 's', 'n', 'claves', 'corte', 'mayus')

    def __init__(self, d, t, u='', h='', s=None, hd=False, nombres=None):
        self.d, self.t, self.u, self.h, self.hd, self.s = d, t, u, h, hd, s
        claves, corte, inicial, siglas = [], bytearray(), bytearray(), bytearray()
        fin = altas = largas = 0
        for m in _RE_PALABRA.finditer(t):
            w, ini = m.group(), m.start()
            if len(w) > 2 and w[1] in "'’" and w[0] in 'ldsnmtLDSNMT':
                w = w[2:]
            c = intern(plegar(w))
            alta = w[0].isupper()
            corte.append(not claves or ini - fin != 1 or t[fin] not in ' -')
            claves.append(c)
            inicial.append(alta)
            siglas.append(len(w) < 6 and w.isupper())
            if len(w) > 3 and c not in aj.VACIAS:
                largas += 1
                altas += alta
            fin = m.end()
        gritado = largas > 3 and altas > 0.7 * largas
        self.claves, self.corte = tuple(claves), bytes(corte)
        self.mayus = bytes(2 if k or (gritado and not s) else i
                           for k, i, s in zip(corte, inicial, siglas))
        self.n = nombres.en(self.claves, self.mayus) if nombres else ()

    @property
    def texto(self):
        return ' '.join(self.claves)

    def formas(self):
        """Sus palabras como se escribieron."""
        for m in _RE_PALABRA.finditer(self.t):
            w = m.group()
            yield w[2:] if len(w) > 2 and w[1] in "'’" and w[0] in 'ldsnmtLDSNMT' else w

    def trozo(self, i, j):
        """Las palabras de la i a la j (sin incluirla), como se escribieron."""
        ms = list(_RE_PALABRA.finditer(self.t))
        ini, fin = ms[i].start(), ms[j - 1].end()
        w = ms[i].group()
        if len(w) > 2 and w[1] in "'’" and w[0] in 'ldsnmtLDSNMT':
            ini += 2
        return self.t[ini:fin]

    def formula(self):
        return bool(aj.FORMULA.search(self.texto))


def trocear(texto):
    """(claves, mayúsculas) de una forma de la tabla de nombres."""
    x = Titular('', texto)
    return x.claves, tuple(w[0].isupper() for w in x.formas())


def cargar_nombres(fichas=None):
    return tn.Nombres(tn.fichas() if fichas is None else fichas, trocear)


def leer_titulares(payload, ambito=aj.en_ambito, nombres=None):
    """Titulares de los medios del ámbito en el fichero `all` de un día, con
    las copias de `a` como titulares de su medio; uno por medio y texto. Es
    la única cuenta: de aquí salen los casos y los totales que los dividen."""
    medios, vistos, out = payload.get('medios', {}), set(), []
    fecha = payload.get('fecha', '')
    for n in payload.get('noticias', []):
        for x in (n, *(n.get('a') or ())):
            d = x.get('d', '')
            m = medios.get(d) or {}
            t = x.get('t') or n.get('t', '')
            if not t or (d, t) in vistos or not ambito(m.get('g', '')):
                continue
            vistos.add((d, t))
            u = x.get('u', '')
            seccion = est._seccion(u)
            if u.startswith('/'):
                u = f"https://{_host_al_leer(m.get('h'), d)}{u}"
            clase = est._clase_fecha(x, fecha)
            hora = est._hora_visible(x, clase, fecha) or ''
            out.append(Titular(intern(d), t, u, hora, seccion, clase == 'con_hora', nombres))
    return out


# ─── Vocabulario de la ventana ───

_PLURALES = (('ces', 'z'), ('s', ''), ('es', ''))


class Vocabulario:
    """Lo que enseña la ventana entera: cuánto sale cada palabra, si es
    nombre propio, si se usa como sustantivo, qué variantes se juntan y qué
    expresiones existen. Cuenta textos distintos: una nota de agencia
    copiada por veinte medios no crea una expresión."""

    def __init__(self, dias, nombres=None):
        """dias: iterable de listas de Titular; nombres: la tabla que se usó
        al leerlos."""
        self.fichas = nombres.fichas if nombres else {}
        textos, salen = {}, set()
        for lista in dias:
            for x in lista:
                textos.setdefault(x.texto, x)
                salen.update(n[0] for n in x.n)
        # Cualquier forma → id; y las que bastan solas: una palabra o su clave.
        # Solo de los nombres que salen: si «IA» no sale, «ia» es una palabra más.
        self.forma_de = {k: i for i, f in self.fichas.items() if i in salen for k in f['formas']}
        self.nombre_de = {k: i for k, i in self.forma_de.items()
                          if ' ' not in k or k == self.fichas[i]['clave']}
        self.textos = list(textos.values())
        self.n = len(self.textos)
        self.cuenta = Counter()
        self._mayus, self._medio, self._det = Counter(), Counter(), Counter()
        formas = defaultdict(Counter)
        for x in self.textos:
            self.cuenta.update(set(x.claves))
            for i, (c, w) in enumerate(zip(x.claves, x.formas())):
                formas[c][w] += 1 if x.mayus[i] == 2 else 100
                if x.mayus[i] != 2:
                    self._medio[c] += 1
                    if x.mayus[i]:
                        self._mayus[c] += 1
                    if x.claves[i - 1] in aj.DETERMINANTES:
                        self._det[c] += 1
        self.escrita = {c: _escrita(f) for c, f in formas.items()}
        self.canon = self._variantes()
        self.expresiones = self._expresiones()

    def nombre_propio(self, c):
        """Se escribe con mayúscula también en mitad de la frase."""
        return self._mayus[c] >= 0.6 * self._medio[c] if self._medio[c] else False

    def sustantivo(self, c):
        """Va detrás de un artículo lo bastante a menudo: los verbos, casi nunca."""
        return self._det[c] >= aj.SUSTANTIVO * self._medio[c] if self._medio[c] else False

    def raices(self, x):
        """[(raíz, ¿nombre propio?)] de lo que dice algo en un titular. Un
        nombre de la tabla es una sola, se escriba como se escriba: «=id»."""
        dentro = {k for _, i, j in x.n for k in range(i, j)}
        return ([(f'={i}', True) for i, _, _ in x.n]
                + [(raiz(self.clave(c)), self.nombre_propio(c))
                   for k, c in enumerate(x.claves) if k not in dentro and util(c)])

    def raices_de(self, clave):
        """Lo mismo para una clave ya suelta."""
        if clave in self.nombre_de:
            return {f'={self.nombre_de[clave]}'}
        return {f'={self.nombre_de[p]}' if p in self.nombre_de else raiz(p)
                for p in clave.split(' ') if util(p)} or {raiz(clave)}

    def _con_articulo(self, c):
        return self._det[c] / self._medio[c] if self._medio[c] else 0

    def _verbo(self, c):
        """¿Existen también su plural y su infinitivo? «gana», «ganan», «ganar»."""
        fines = {'a': ('ar',), 'e': ('er', 'ir')}.get(c[-1], ())
        return self.cuenta[c + 'n'] >= 2 and any(self.cuenta[c[:-1] + f] >= 2 for f in fines)

    def _variantes(self):
        """{forma: singular}, si el singular existe y ninguna de las dos es
        nombre propio: «Reyes» no se junta con «rey» ni «Estados» con «Estado».
        Ante la duda, separadas: juntar dos palabras distintas da una cifra
        falsa; dejarlas aparte, dos ciertas."""
        out, n, art = {}, self.cuenta, self._con_articulo
        for c in n:
            if len(c) < 4 or not c.endswith('s') or c in aj.VACIAS or self.nombre_propio(c):
                continue
            posibles = []
            for fin, sing in _PLURALES:
                b = c[:-len(fin)] + sing
                if (c.endswith(fin) and len(b) > 2 and n[b] >= 2
                        and (fin != 's' or b[-1] in 'aeiou') and (fin != 'es' or b[-1] in 'rlndjys')
                        # «taxis» es el plural de «taxi»; «crisi» y «esclerosi» son el singular catalán.
                        and (b[-1] not in 'iu' or n[b] >= 0.1 * n[c]) and not b.endswith('si')):
                    posibles.append(b)
            if not posibles:
                continue
            b, *otras = sorted(posibles, key=lambda b: (-n[b], b))      # «líderes»: antes «líder» que «lidere»
            seguro = b.endswith(('on', 'ad', 'or'))                     # «funciones», aunque exista «funciona»
            solo_plural = art(b) < aj.SUSTANTIVO <= art(c)              # sustantivo en plural y en singular no
            if (b in aj.VACIAS or self.nombre_propio(b)                 # «mares» no es de «mare» si «Mar» es un nombre
                    # «sales»: de «sale» o de «sal».
                    or (not seguro and otras and n[b] < 10 * n[otras[0]] and art(otras[0]) >= aj.SUSTANTIVO)
                    or (solo_plural and self._verbo(b))                 # «las ganas» y «gana»
                    # El plural catalán en -es de una palabra en -a: «les obres» no es de «obre».
                    or (solo_plural and not seguro and c.endswith('es') and n[c[:-2] + 'a'] > n[b])):
                continue
            out[c] = b
        # Una palabra no puede ser plural de una y singular de otra: se queda con
        # la que más se usa. «precioses» (catalán) no es de «precios»; «marqueses»
        # sí es de «marqués», que entonces no es el plural de «marque».
        for c, b in sorted(out.items(), key=lambda x: (n[x[0]], x[0])):
            if b in out:
                del out[c if n[out[b]] >= n[c] else b]
        return out

    def clave(self, c):
        return self.canon.get(c, c)

    def _expresiones(self):
        """{expresión: titulares distintos}. Por niveles: una expresión de n
        palabras solo se cuenta si sus dos trozos de n-1 ya llegan al mínimo."""
        minimo, C = aj.EXPR_TITULARES, self.canon
        filas = [([C.get(c, c) for c in x.claves], x.corte) for x in self.textos]
        uno, cuentas = Counter(), {}
        for cl, _ in filas:
            uno.update(set(cl))
        # Por titular, dónde empiezan los trozos de n-1 que ya llegan.
        vivos = [[(i, c) for i, c in enumerate(cl) if uno[c] >= minimo] for cl, _ in filas]
        for n in range(2, aj.EXPR_MAX + 1):
            nivel, trozos = Counter(), []
            for (cl, corte), v in zip(filas, vivos):
                t = [(i, f'{k} {cl[i + n - 1]}') for (i, k), (j, _) in zip(v, v[1:])
                     if j == i + 1 and not corte[i + n - 1]]
                trozos.append(t)
                nivel.update({k for _, k in t})
            bien = {k for k, c in nivel.items() if c >= minimo}
            cuentas.update((k, nivel[k]) for k in bien)
            vivos = [[x for x in t if x[1] in bien] for t in trozos]
        out = {}
        for k, v in cuentas.items():
            ps = k.split(' ')
            if ps[0] in aj.VACIAS or ps[-1] in aj.VACIAS or ps[0].isdigit():
                continue
            # «detenido en Barcelona el presunto»: un artículo sin preposición
            # delante empieza otra cosa, salvo en un nombre («Castilla La Mancha»).
            if any(b in aj.ARTICULOS and a not in aj.VACIAS and not self.nombre_propio(c)
                   for a, b, c in zip(ps, ps[1:], ps[2:])):
                continue
            if self._asociacion(ps, v, uno, cuentas) >= aj.EXPR_ASOCIACION:
                out[k] = v
        return out

    def claves_en(self, x):
        """{(clave, i, j)} de lo que cuenta en un titular, con su sitio: la única
        cuenta, para el índice y para el recuento que se guarda. Una palabra que
        por sí sola es un nombre de la tabla («IA») cuenta como ese nombre."""
        out = {(self.fichas[n]['clave'], i, j) for n, i, j in x.n}
        for i, c in enumerate(x.claves):
            k = self.clave(c)
            if buscable(c) and k not in self.nombre_de and c not in self.nombre_de:
                out.add((k, i, i + 1))
        for k, (i, j) in self.expresiones_de(x).items():
            if ' '.join(x.claves[i:j]) not in self.forma_de:
                out.add((k, i, j))
        return out

    def _asociacion(self, ps, v, uno, cuentas):
        """La más floja de las particiones de la expresión: log2 de cuánto
        más van juntas las dos partes de lo que tocaría por azar."""
        lleno = [i for i, p in enumerate(ps) if p not in aj.VACIAS]
        peor = 99.0
        for a, b in zip(lleno, lleno[1:]):
            izq, der = ' '.join(ps[:a + 1]), ' '.join(ps[b:])
            ci = cuentas.get(izq) or uno[izq] or v
            cd = cuentas.get(der) or uno[der] or v
            peor = min(peor, math.log2(v * self.n / (ci * cd)))
        return peor

    def expresiones_de(self, x):
        """Expresiones del vocabulario que contiene un titular, con su sitio."""
        cl = [self.canon.get(c, c) for c in x.claves]
        out = {}
        for i in range(len(cl) - 1):
            if cl[i] in aj.VACIAS:
                continue
            for j in range(i + 1, min(len(cl), i + aj.EXPR_MAX)):
                if x.corte[j]:
                    break
                if cl[j] in aj.VACIAS:
                    continue
                k = ' '.join(cl[i:j + 1])
                if k in self.expresiones:
                    out.setdefault(k, (i, j + 1))
        return out


# ─── Recuento de un día ───

def recuento(lista, voc, fecha):
    """En cuántos titulares de cada medio sale cada palabra (cosecha/README.md).
    Es lo que queda cuando ya no hay titulares: las palabras, tal cual; y lo
    que entonces no se podrá deducir, ya contado: los plurales juntos, las
    expresiones y los nombres. De estos dos, lo que se buscó y no salió va
    vacío; lo que no está, no se buscaba. `reservadas` son las formas que
    contaban como un nombre y no como palabra o expresión."""
    medios = sorted({x.d for x in lista})
    sitio = {d: i for i, d in enumerate(medios)}
    titulares = Counter(x.d for x in lista)
    formas = defaultdict(set)
    for c in {c for x in lista for c in x.claves}:
        formas[voc.clave(c)].add(c)
    varias = {k for k, v in formas.items() if len(v) > 1}
    palabras, juntas, nombres = (defaultdict(Counter) for _ in range(3))
    expresiones = defaultdict(Counter, {k: Counter() for k in voc.expresiones if k not in voc.forma_de})
    for i in voc.fichas:
        nombres[i] = Counter()
    for x in lista:
        i = sitio[x.d]
        for mapa, claves in ((palabras, set(x.claves)), (nombres, {n[0] for n in x.n}),
                             (juntas, {voc.clave(c) for c in x.claves if c not in voc.nombre_de} & varias),
                             (expresiones, {k for k, _, _ in voc.claves_en(x) if k in voc.expresiones})):
            for c in claves:
                mapa[c][i] += 1
    filas = lambda m: {c: [y for par in sorted(v.items()) for y in par] for c, v in sorted(m.items())}
    r = {'fecha': fecha, 'medios': medios, 'titulares': [titulares[d] for d in medios],
         'palabras': filas(palabras), 'juntas': filas(juntas),
         'formas': {k: sorted(v) for k, v in sorted(formas.items()) if v != {k}},
         'expresiones': filas(expresiones), 'nombres': filas(nombres),
         'tabla': {i: f['escrita'] for i, f in voc.fichas.items()}, 'reservadas': sorted(voc.forma_de)}
    return {**r, 'huella': _huella(r)}


CAMPOS_RECUENTO = {'fecha', 'medios', 'titulares', 'palabras', 'juntas', 'formas', 'expresiones', 'nombres', 'tabla',
                   'reservadas'}


def _huella(r):
    return hashlib.sha256(json.dumps({k: r[k] for k in CAMPOS_RECUENTO}, sort_keys=True).encode()).hexdigest()


def recuento_valido(r, fecha):
    """¿Es el recuento de ese día, tal como se guardó? Uno a medias, tocado o
    de otro formato es un día sin dato, no un motivo para quedarse sin los demás."""
    return (isinstance(r, dict) and r.get('fecha') == fecha and CAMPOS_RECUENTO <= r.keys()
            and r.get('huella') == _huella(r))


# ─── Temas del día ───

def _coseno(a, b):
    """a y b: {clave: peso} con norma 1."""
    if len(a) > len(b):
        a, b = b, a
    return sum(p * b[k] for k, p in a.items() if k in b)


def _normal(v):
    n = math.sqrt(sum(p * p for p in v.values()))
    return {k: p / n for k, p in v.items()} if n else {}


class Grupo:
    """Titulares de la misma noticia: suma de sus vectores y miembros."""
    __slots__ = ('suma', 'textos', 'centro')

    def __init__(self):
        self.suma, self.textos, self.centro = defaultdict(float), [], {}

    def mete(self, i, v):
        self.textos.append(i)
        for k, p in v.items():
            self.suma[k] += p

    def recentra(self):
        # Solo lo que pesa: la cola de palabras sueltas no define la noticia.
        top = sorted(self.suma.items(), key=lambda x: (-x[1], x[0]))[:aj.CENTRO]
        self.centro = _normal(dict(top))


def _mas_cercano(v, indice, grupos, tope):
    """(grupo, coseno) del centro más parecido a v, mirando solo los que
    comparten alguna de sus palabras."""
    puntos = defaultdict(float)
    for k, p in v.items():
        for g, q in indice.get(k, ()):
            puntos[g] += p * q
    if not puntos:
        return None, 0
    g = max(puntos, key=lambda g: (puntos[g], -g))
    return (g, puntos[g]) if puntos[g] >= tope else (None, puntos[g])


def _indice(grupos):
    out = defaultdict(list)
    for g, x in enumerate(grupos):
        for k, p in x.centro.items():
            out[k].append((g, p))
    return out


def _encaja(v, grupo):
    """Dos palabras en común con el centro, o la que manda: con una sola
    cualquiera, «Positivo» entraría en todo lo que hable de un positivo."""
    comunes = [k for k in v if k in grupo.centro]
    return len(comunes) > 1 or (bool(comunes) and comunes[0] == next(iter(grupo.centro)))


def agrupar(vectores, medios):
    """Agrupa titulares por parecido. vectores: [{clave: peso}] con norma 1;
    medios: cuántos medios llevan cada texto. Devuelve [Grupo]."""
    # Semillas: cada titular con sus vecinos; empiezan los que más tienen.
    post = defaultdict(list)
    for i, v in enumerate(vectores):
        for k in v:
            post[k].append(i)
    vecinos = []
    for i, v in enumerate(vectores):
        puntos = defaultdict(float)
        for k, p in v.items():
            if len(post[k]) <= aj.COMUN or p > 0.5:
                for j in post[k]:
                    puntos[j] += p * vectores[j][k]
        vecinos.append([j for j, s in puntos.items() if s >= aj.PARECIDO_SEMILLA])
    grupos, puesto = [], {}
    for i in sorted(range(len(vectores)), key=lambda i: (-sum(medios[j] for j in vecinos[i]), i)):
        if i in puesto or len(vectores[i]) < 3:
            continue
        libres = [j for j in vecinos[i] if j not in puesto]
        if len(libres) < 2:
            continue
        g = Grupo()
        for j in libres:
            puesto[j] = len(grupos)
            g.mete(j, vectores[j])
        g.recentra()
        grupos.append(g)
    for _ in range(aj.VUELTAS):
        grupos = _unir(grupos)
        indice = _indice(grupos)
        nuevos = [Grupo() for _ in grupos]
        for i, v in enumerate(vectores):
            g, _s = _mas_cercano(v, indice, grupos, aj.PARECIDO_TITULAR)
            if g is not None and _encaja(v, grupos[g]):
                nuevos[g].mete(i, v)
        grupos = [g for g in nuevos if len(g.textos) > 1]
        for g in grupos:
            g.recentra()
    return _unir(grupos, final=True)


def _unir(grupos, final=False):
    """Junta los grupos cuyos centros se parecen, del más grande al más
    pequeño. En el repaso final basta un parecido menor si además comparten
    varias de las palabras que mandan: es la misma noticia desde otro ángulo."""
    out = []
    for g in sorted(grupos, key=lambda g: (-len(g.textos), g.textos[0])):
        mejor, puntos = None, 0
        for h in out:
            c = _coseno(g.centro, h.centro)
            pide = aj.PARECIDO_TEMA
            if final:
                comunes = len(set(list(g.centro)[:aj.MANDAN]) & set(list(h.centro)[:aj.MANDAN]))
                pide = aj.PARECIDO_FINAL if comunes < 2 else aj.PARECIDO_ANGULO
            if c >= pide and c > puntos:
                mejor, puntos = h, c
        if mejor is None:
            out.append(g)
            continue
        mejor.textos += g.textos
        for k, p in g.suma.items():
            mejor.suma[k] += p
        mejor.recentra()
    return out


_RE_RAIZ = re.compile(r'(?:(?:ad|id)?[ao]s?|[aei]r(?:a|an|on)?|[aei]ndo|[ae]n?|es|io|e|i)$')


@lru_cache(maxsize=200_000)
def raiz(c):
    """Raíz tosca para comparar titulares («cubano» y «cubana», «estrangular»
    y «estrangulada»). Nunca se enseña ni se guarda."""
    r = _RE_RAIZ.sub('', c)
    return r if len(r) >= 4 else c


class Dia:
    """Los titulares de un día listos para agrupar: un vector por texto. El
    peso de una palabra es lo rara que era en los días de antes."""

    def __init__(self, lista, previas, voc):
        """previas: los días de comparación, como los deja `preparar`."""
        self.voc = voc
        textos = defaultdict(list)
        for x in lista:
            if not x.formula():
                textos[x.texto].append(x)
        self.textos = list(textos.values())
        base = Counter()
        for p in previas:
            for rs, _ in p:
                base.update(rs)
        self.base, self.n_base = base, max(1, len(previas))
        self.alias = self._derivadas()
        self.vectores = [self.vector(xs[0]) for xs in self.textos]
        self.medios = [len({x.d for x in xs}) for xs in self.textos]

    def por_grupo(self, medios):
        """Lo mirado: el divisor de los titulares de un tema, por grupo."""
        return _por_grupo((x for xs in self.textos for x in xs), medios)

    def peso(self, r):
        return math.log((len(self.textos) + 1) / (self.base[r] / self.n_base + 1))

    def _derivadas(self):
        """{raíz larga: raíz corta} cuando las dos se disparan el mismo día y
        una es la otra más un sufijo: «Cuba» y «cubano». En un día corriente
        no se juntan: «Marc» y «Marcos» no son lo mismo."""
        hoy = Counter()
        for xs in self.textos:
            hoy.update({r for r, _ in self.voc.raices(xs[0])})
        alza = {r for r, n in hoy.items()
                if n >= aj.ALZA_TEXTOS and n >= aj.ALZA * (self.base[r] / self.n_base + 1)}
        return {r: r[:n] for r in alza for n in range(len(r) - 1, max(3, len(r) - 4), -1) if r[:n] in alza}

    def vector(self, x):
        v = {}
        for r, nombre in self.voc.raices(x):
            r = self.alias.get(r, r)
            v[r] = max(v.get(r, 0), self.peso(r) * (aj.PESO_NOMBRE if nombre else 1))
        return _normal({r: p for r, p in v.items() if p > 0})


def buscable(c):
    """Fuera del índice (no del recuento): gramaticales y cifras cortas."""
    return c not in aj.VACIAS and not (c.isdigit() and len(c) < 3)


def util(c):
    """¿Dice algo del asunto? Fuera palabras gramaticales, mudas y cifras."""
    return not (c in aj.VACIAS or c in aj.MUDAS or len(c) < 2 or (c.isdigit() and len(c) != 4))


def preparar(lista, voc):
    """Un día anterior, reducido a lo que se compara: [(raíces, medios)] por
    texto distinto."""
    textos = defaultdict(list)
    for x in lista:
        textos[x.claves].append(x)
    return [(tuple({r for r, _ in voc.raices(xs[0])}), tuple({x.d for x in xs}))
            for xs in textos.values()]


# ─── Nombre de un tema ───

def _candidatas(x, voc):
    """{clave: (i, j)} de lo que puede dar nombre: nombres propios,
    sustantivos y expresiones que contengan alguno y no empiecen por verbo. De
    un nombre de la tabla, solo el nombre o una expresión que lo lleve entero."""
    def vale(i):
        c = x.claves[i]
        return util(c) and (voc.nombre_propio(c) or voc.sustantivo(c))
    out = {voc.fichas[n]['clave']: (i, j) for n, i, j in x.n}
    dentro = {k for _, i, j in x.n for k in range(i, j)}
    for i, c in enumerate(x.claves):
        if i in dentro:
            continue
        if vale(i) and len(c) > 2 or c in aj.SIGLAS_CORTAS:
            out.setdefault(voc.clave(c), (i, i + 1))
    for k, (i, j) in voc.expresiones_de(x).items():
        if any(i < b and a < j and not (i <= a and b <= j and j - i > b - a) for _, a, b in x.n):
            continue
        if vale(i) and (vale(j - 1) or x.claves[j - 1] not in aj.MUDAS and j - i == 2 and not verbo(voc, x.claves[j - 1])):
            out.setdefault(k, (i, j))
    return out


def verbo(voc, c):
    """Ni nombre, ni sustantivo, ni detrás de sustantivo... por descarte: casi
    nunca lleva artículo y no es adjetivo de una expresión conocida."""
    return not voc.nombre_propio(c) and voc._det[c] < 0.02 * voc._medio[c]


def _escrita(formas):
    """La forma más usada, prefiriendo las que no abren frase."""
    return max(formas, key=lambda f: (formas[f], f))


def etiqueta(textos, dia):
    """Hasta aj.PARTES expresiones que nombran el tema: la primera, la que
    más titulares cubre y menos salía antes; las demás, las que añaden otra
    palabra. textos: índices de `dia`. Devuelve [{'k', 't', 'parte'}]."""
    voc = dia.voc
    cubre, donde, total = defaultdict(set), defaultdict(list), 0
    for i in textos:
        x, peso = dia.textos[i][0], math.sqrt(dia.medios[i])
        total += peso
        for k, (a, b) in _candidatas(x, voc).items():
            cubre[k].add(i)
            donde[k].append((x, a, b))
    def puntos(k):
        ps = [p for p in k.split(' ') if util(p)] or [k]
        parte = sum(math.sqrt(dia.medios[i]) for i in cubre[k]) / total
        rara = max(dia.peso(r) for r in voc.raices_de(k))
        nombre = k in voc.nombre_de or any(voc.nombre_propio(p) for p in ps)
        return parte * rara * (1 + aj.POR_PALABRA * (min(len(ps), 3) - 1)) * (aj.PESO_NOMBRE if nombre else 1), parte
    notas = sorted(((*puntos(k), k) for k, v in cubre.items() if len(v) > 1), key=lambda x: (-x[0], x[2]))
    def escrita(k):
        if k in voc.nombre_de:
            return voc.fichas[voc.nombre_de[k]]['nombre']
        formas = Counter()
        for x, a, b in donde[k]:
            formas[x.trozo(a, b)] += 1 if x.mayus[a] == 2 else 100
        return _escrita(formas)
    def raices_de(k):
        return {dia.alias.get(r, r) for r in voc.raices_de(k)}
    out, usadas = [], set()
    for nota, parte, k in notas:
        minimo = aj.SEGUNDA * notas[0][0] / (2 if len(out) == 1 and len(usadas) == 1 else 1)
        if raices_de(k) & usadas or (out and nota < minimo):
            continue
        # «Reyes» → «Reyes Magos», si casi siempre se escribe así.
        for _, otra, e in notas:
            if (f' {k} ' in f' {e} ' and otra >= aj.COMPLETA * parte and len(e) > len(k)
                    and not raices_de(e) & usadas):
                k, parte = e, otra
        ps = raices_de(k)
        usadas |= ps
        out.append({'k': k, 't': escrita(k), 'parte': round(parte, 2)})
        if len(out) == aj.PARTES:
            break
    return out


def seguimiento(grupos, dia, anteriores):
    """Por grupo, [(titulares, medios)] en cada día anterior: los que se
    parecen al centro del tema tanto como los de hoy."""
    indice = _indice(grupos)
    out = [[] for _ in grupos]
    for previo in anteriores:
        n, medios = Counter(), defaultdict(set)
        for rs, ds in previo:
            rs = {dia.alias.get(r, r) for r in rs}
            comunes = [r for r in rs if r in indice]
            if not comunes:
                continue
            norma = math.sqrt(sum(dia.peso(r) ** 2 for r in rs))
            puntos, cuantas = defaultdict(float), Counter()
            for r in comunes:
                p = dia.peso(r) / norma
                for g, q in indice[r]:
                    puntos[g] += p * q
                    cuantas[g] += 1
            g = max(puntos, key=lambda g: (puntos[g], -g))
            if puntos[g] >= aj.PARECIDO_TITULAR and (cuantas[g] > 1 or next(iter(grupos[g].centro)) in rs):
                n[g] += len(ds)
                medios[g].update(ds)
        for g, serie in enumerate(out):
            serie.append((n[g], len(medios[g])))
    return out


def temas(dia, anteriores, medios):
    """Temas de un día, del que más espacio gana al que menos.
    anteriores: los días de antes como los deja `preparar`, del más antiguo
    al último; medios: {dominio: {'g': grupo}}.
    Devuelve (temas, {id: titulares})."""
    grupos = []
    for g in agrupar(dia.vectores, dia.medios):
        doms = {x.d for i in g.textos for x in dia.textos[i]}
        if len(doms) >= aj.TEMA_MEDIOS and len(g.textos) >= aj.TEMA_TEXTOS:
            grupos.append((g, doms))
    notas = []
    for (g, doms), serie in zip(grupos, seguimiento([g for g, _ in grupos], dia, anteriores)):
        # Una nota copiada por veinte cabeceras suma, pero no como veinte.
        presencia = min(sum(math.sqrt(dia.medios[i]) for i in g.textos), len(doms) * 1.5)
        habitual = _mediana([m for _, m in serie[-aj.DIAS_BASE:]])
        nota = presencia * max(0, 1 - habitual / len(doms))
        if habitual < aj.DE_SIEMPRE * len(doms):
            notas.append((nota, g, doms, serie, habitual))
    notas.sort(key=lambda x: (-x[0], x[1].textos[0]))
    total = dia.por_grupo(medios)
    out, titulares = [], {}
    for nota, g, doms, serie, habitual in notas:
        nombre = etiqueta(g.textos, dia)
        if not nombre or nombre[0]['parte'] < aj.CUBRE:
            continue        # titulares que se parecen sin hablar de lo mismo
        ident = re.sub(r'[^a-z0-9]+', '-', ' '.join(p['k'] for p in nombre)).strip('-')
        if ident in titulares:
            continue
        orden = sorted(g.textos, key=lambda i: (-_coseno(dia.vectores[i], g.centro)
                                                * (1 + math.log(dia.medios[i])), i))
        # De cada texto, primero un medio distinto: los ejemplos no repiten.
        ejemplos, vistos = [], set()
        for i in orden:
            x = next((x for x in dia.textos[i] if x.d not in vistos), None)
            if x and len(x.claves) >= aj.EJEMPLO_PALABRAS:
                vistos.add(x.d)
                ejemplos.append(_fila(x))
            if len(ejemplos) == aj.EJEMPLOS:
                break
        todos = sorted((x for i in g.textos for x in dia.textos[i]), key=lambda x: (x.h, x.d), reverse=True)
        grupos = _por_grupo(todos, medios)
        out.append({
            'id': ident, 'nombre': [p['t'] for p in nombre], 'claves': [p['k'] for p in nombre],
            'titulares': len(todos), 'medios': len(doms), 'habitual': habitual,
            'serie': {'titulares': [n for n, _ in serie] + [len(todos)],
                      'medios': [m for _, m in serie] + [len(doms)]},
            'grupos': grupos, 'concentra': _concentra(grupos, total),
            'ejemplos': ejemplos,
        })
        titulares[ident] = [_fila(x) for x in todos]
        if len(out) == aj.TEMAS:
            break
    return out, titulares


def _fila(x):
    return {'d': x.d, 't': x.t, 'u': x.u, 'h': x.h}


def _mediana(valores):
    v = sorted(valores)
    return v[len(v) // 2] if v else 0


def _por_grupo(lista, medios):
    """{grupo: [titulares, medios]}, de más a menos."""
    out = defaultdict(lambda: [0, set()])
    for x in lista:
        por = out[medios.get(x.d, {}).get('g', '')]
        por[0] += 1
        por[1].add(x.d)
    return {g: [n, len(ds)] for g, (n, ds) in sorted(out.items(), key=lambda y: (-y[1][0], y[0]))}


def _concentra(casos, total):
    """Territorios que llevan el tema más del doble que los demás. Con las
    cifras que se publican, para que quien las lea llegue a lo mismo."""
    n, todos = (sum(c for c, _ in x.values()) for x in (casos, total))
    return [g for g, (c, _) in casos.items()
            if g.startswith('Regional') and c >= 3 and c >= 0.25 * n
            and c * (todos - total[g][0]) > aj.CONCENTRA * (n - c) * total[g][0]]
