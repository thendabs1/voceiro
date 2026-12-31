"""Cuánto sale cada palabra: el índice del buscador, lo propio de cada medio y
de cada comunidad. Sin red; lo que se publica y cómo se lee está en
cosecha/README.md.

Se hace por trozos independientes (`Indice.trozo`), así que se reparte entre
procesos: cada uno devuelve su parte de lo que va por medio y por comunidad y
`juntar` la reúne."""

from array import array
from collections import Counter, defaultdict
from datetime import date, timedelta
import math

from . import palabras_ajustes as aj
from . import palabras_lugares as lugares
from . import palabras_nombres as tn
from .palabras import buscable, recuento_valido, trocear, util


def numero(clave, trozos):
    """En qué trozo está una clave: FNV-1a de 32 bits de su UTF-8. Es parte
    del contrato: la interfaz hace la misma cuenta."""
    h = 0x811c9dc5
    for b in clave.encode():
        h = (h ^ b) * 0x01000193 & 0xffffffff
    return h % trozos


def calendario(fechas):
    """Todos los días entre el primero y el último: un día sin leer es un
    hueco, no una serie más corta."""
    a, b = (date.fromisoformat(f(fechas)) for f in (min, max))
    return [(a + timedelta(days=i)).isoformat() for i in range((b - a).days + 1)]


def ventaja(a, total_a, b, total_b):
    """Cuánto más sale algo en A que en B, en desviaciones (logaritmo de la
    razón de momios entre su error): un medio grande no gana por serlo y con
    pocos casos se queda cerca de cero."""
    si_a, no_a, si_b, no_b = (x + .5 for x in (a, total_a - a, b, total_b - b))
    return math.log(si_a * no_b / (no_a * si_b)) / math.sqrt(1 / si_a + 1 / no_a + 1 / si_b + 1 / no_b)


def por_mil(n, total):
    return round(1000 * n / total, 2)


class Indice:
    """Los titulares de la ventana, por palabra."""

    def __init__(self, dias, medios, voc, antiguos=None):
        """dias: {fecha: [Titular]}; medios: {dominio: {'n', 'g', 'l'}};
        antiguos: {fecha: función que devuelve su recuento} de días que no
        tienen titulares. Se leen de uno en uno: juntos no caben."""
        self.voc, self.fichas = voc, medios
        self.fechas = calendario([*dias, *(antiguos or {})])
        self.periodo = [min(dias), max(dias)]
        sitio = {d: i for i, d in enumerate(self.fechas)}
        self.titulares = Counter(x.d for xs in dias.values() for x in xs)
        self.medios = sorted(self.titulares)
        self.total_dia = [None] * len(self.fechas)
        self.medios_dia = [None] * len(self.fechas)
        # Una fila por texto y día, de la más antigua a la más reciente: (día,
        # titulares, claves, ¿fórmula?, medios que llevan ese texto). El mismo
        # texto con otros nombres («ia dormir», «IA dormir») va en otra fila.
        self.filas, self.post, self.formas = [], defaultdict(list), Counter()
        self.escritas = defaultdict(Counter)
        self.en_nombre = Counter()              # veces que va dentro de un nombre
        for f, xs in sorted(dias.items()):
            i = sitio[f]
            self.total_dia[i], self.medios_dia[i] = len(xs), len({x.d for x in xs})
            textos, medios_de = defaultdict(list), defaultdict(set)
            for x in xs:
                textos[x.claves, x.n].append(x)
                medios_de[x.claves].add(x.d)
            for ys in sorted(textos.values(), key=lambda ys: (max(y.h for y in ys), ys[0].t, ys[0].n)):
                pares = self._claves(ys[0])
                claves = tuple({k for k, _ in pares})
                for k in claves:
                    self.post[k].append(len(self.filas))
                self.filas.append((i, ys, claves, ys[0].formula(), len(medios_de[ys[0].claves])))
                for p in pares:
                    self.formas[p] += len(ys)
        self.variantes = defaultdict(dict)
        for (k, forma), n in self.formas.items():
            self.variantes[k][forma] = n
        self.alias = {forma: k for (k, forma), _ in sorted(self.formas.items(), key=lambda x: x[1])
                      if forma != k and forma not in self.post}
        # Toda forma de un nombre lleva a él, también la que solo sale dentro de
        # otra más larga («papa León» en «papa León XIV»).
        self.alias.update((forma, k) for forma, i in voc.forma_de.items()
                          if (k := voc.fichas[i]['clave']) != forma and forma not in self.post)
        self._reparto = {}
        for t in {aj.TROZOS, aj.TROZOS_TITULARES}:
            self.claves_de(0, t)                # antes de repartir entre procesos
        self.con = defaultdict(list)            # palabra → expresiones que la llevan
        for k in self.post:
            if ' ' in k:
                for p in {q for q in k.split(' ') if buscable(q)}:
                    self.con[p].append(k)
        self.n = {k: sum(len(self.filas[f][1]) for f in v) for k, v in self.post.items()}
        self._leer_antiguos(antiguos or {}, sitio)
        self.sin_titulares = [self.fechas[i] for i in sorted(self.antiguos)
                              if self.periodo[0] < self.fechas[i] < self.periodo[1]]
        # Va en cada trozo: dos ficheros pueden ser de noches distintas.
        self.totales = {'hasta': self.fechas[-1], 'periodo': self.periodo, 'titulares_dia': self.total_dia,
                        'medios': self.medios, 'titulares_medio': [self.titulares[d] for d in self.medios]}
        self.lugares = lugares.todos(self._sale)
        self._familias()

    def _sale(self, nombre):
        """¿Aparece ese nombre, dado como lista de palabras, en la ventana?"""
        ps = [self.voc.clave(p) for p in nombre]
        while ps and ps[0] in aj.VACIAS:
            ps = ps[1:]
        return ' '.join(ps) in self.post

    def _claves(self, x):
        """{(clave, forma escrita ya plegada)} de un titular."""
        out = set()
        dentro = {p for _, i, j in x.n for p in range(i, j)}
        for k, i, j in self.voc.claves_en(x):
            out.add((k, ' '.join(x.claves[i:j])))
            if ' ' not in k and k not in self.voc.nombre_de:
                self.en_nombre[k] += i in dentro
            elif k in self.voc.expresiones and x.mayus[i] != 2 and self.escritas[k].total() < 9:
                self.escritas[k][x.trozo(i, j)] += 1
        return out

    # ─── Días sin titulares ───

    def _leer_antiguos(self, antiguos, sitio):
        """self.antiguos: {día: (titulares, medios)}, dos filas con una cifra
        por ficha; -1, sin dato."""
        con_ficha = [k for k in self.post if self.n[k] >= aj.MIN_TITULARES]
        self.sitio_ficha = {k: p for p, k in enumerate(con_ficha)}
        self.formas_de = defaultdict(set)
        for c, k in self.voc.canon.items():
            self.formas_de[k] |= {c, k}
        self.antiguos = {}
        for f, leer in antiguos.items():
            if self.total_dia[i := sitio[f]] is not None:
                continue
            r = leer()
            if not recuento_valido(r, f):
                print(f'[palabras!] {f}: recuento guardado que no se puede leer; queda sin dato', flush=True)
                continue
            self.total_dia[i], self.medios_dia[i] = sum(r['titulares']), len(r['medios'])
            cambios = self._cambios(r)
            filas = [self._de_recuento(r, k, *cambios) for k in con_ficha]
            self.antiguos[i] = (array('i', (-1 if x is None else sum(x[1::2]) for x in filas)),
                                array('i', (-1 if x is None else len(x) // 2 for x in filas)))

    def _cambios(self, r):
        """(ids, claves) que ese día pudieron contarse de otra manera que hoy:
        los nombres a los que toca un cambio en la tabla, en su ficha o en otra
        que les quite o les deje palabras, y las claves con alguna forma que
        era un nombre y ya no lo es, o al revés."""
        voc = self.voc
        antes, hoy = ({(i, forma) for i, formas in tabla.items() for forma in formas}
                      for tabla in (r['tabla'], {i: f['escrita'] for i, f in voc.fichas.items()}))
        # Una forma pudo salir si salieron todas sus palabras.
        formas = {x: ps for x in antes | hoy for ps in [trocear(x[1])[0]] if all(p in r['palabras'] for p in ps)}
        tocadas = [x for x in formas if x in antes ^ hoy]
        for x in tocadas:       # crece: un cambio puede llegar a través de otra forma
            tocadas += [y for y in formas if y not in tocadas and tn.quita(formas[x], formas[y])]
        return ({i for i, _ in tocadas},
                {' '.join(map(voc.clave, f.split(' '))) for f in {*r['reservadas']} ^ voc.forma_de.keys()})

    def _de_recuento(self, r, k, ids, claves):
        """La fila [medio, titulares…] de una clave en un recuento guardado, o
        None si entonces no se contaba igual que hoy (`_cambios`, o los
        plurales): ya no hay titulares para saber cuántos llevaban las dos
        cosas."""
        voc = self.voc
        def hay(p):         # sus formas ese día, con los plurales de hoy
            return sorted(c for c in self.formas_de.get(p, (p,)) if c in r['palabras'])
        def igual(p, formas):
            return formas == r['formas'].get(p, [p] if p in r['palabras'] else [])
        if k in voc.nombre_de:
            return None if voc.nombre_de[k] in ids else r['nombres'].get(voc.nombre_de[k], ())
        if ' ' in k:
            ps = [(p, hay(p)) for p in k.split(' ')]
            if not all(formas for _, formas in ps):
                return ()
            return r['expresiones'].get(k) if k not in claves and all(igual(p, formas) for p, formas in ps) else None
        formas = hay(k)
        if formas and k in claves:
            return None
        libres = [c for c in formas if c not in voc.nombre_de]
        if len(libres) < 2:
            return r['palabras'][libres[0]] if libres else ()
        return r['juntas'].get(k) if igual(k, formas) else None

    # ─── Fichas ───

    def escrita(self, k):
        """Cómo se enseña una clave."""
        voc = self.voc
        if k in voc.nombre_de:
            return voc.fichas[voc.nombre_de[k]]['nombre']
        if ' ' in k:
            e = self.escritas[k]
            return max(e, key=lambda f: (e[f], f)) if e else max(self.variantes[k], key=self.variantes[k].get)
        # La forma que más se usa: «elecciones», aunque la clave sea «eleccion».
        return voc.escrita[max(self.variantes[k], key=lambda f: (self.variantes[k][f], f))]

    def propio(self, k):
        """¿Nombre propio? Una expresión lo es si lo son sus palabras."""
        voc = self.voc
        if k in voc.nombre_de:
            return voc.fichas[voc.nombre_de[k]]['tipo'] not in ('concepto', 'deporte')
        return all(voc.nombre_propio(p) for p in k.split(' ') if p not in aj.VACIAS)

    def dice(self, k):
        """¿Vale para lo propio y las compañeras? Ni gramaticales, ni fechas,
        ni trozos de un nombre que ya cuenta entero («Units»)."""
        if self.en_nombre[k] > len(self.post[k]) / 2:
            return False
        ps = [p for p in k.split(' ') if p not in aj.VACIAS]
        return bool(ps) and not any(p in aj.MUDAS or p.isdigit() for p in ps) and (' ' in k or util(k))

    def ficha(self, k):
        """(ficha publicada, {dominio: [titulares, compartidos, sin fórmulas,
        textos distintos sin ellas]}) de una clave."""
        n = len(self.fechas)
        serie = [None if t is None else 0 for t in self.total_dia]
        por_dia, doms = defaultdict(set), {}
        for f in self.post[k]:
            i, ys, _, formula, llevan = self.filas[f]
            compartido = llevan > 1
            serie[i] += len(ys)
            for y in ys:
                por_dia[i].add(y.d)
                d = doms.setdefault(y.d, [0, 0, 0, set()])
                d[0] += 1
                d[1] += compartido
                if not formula:
                    d[2] += 1
                    d[3].add(y.claves)
        for d in doms.values():
            d[3] = len(d[3])
        total = sum(d[0] for d in doms.values())
        medios = [None if t is None else len(por_dia[i]) if i in por_dia else 0
                  for i, t in enumerate(self.total_dia)]
        for i, (ns, ms) in self.antiguos.items():
            p = self.sitio_ficha[k]
            serie[i], medios[i] = (None, None) if ns[p] < 0 else (ns[p], ms[p])
        out = {'t': self.escrita(k), 'n': total, 's': serie, 'm': medios}
        if self.propio(k):
            out['np'] = 1
        if len(self.variantes[k]) > 1:
            out['v'] = dict(sorted(self.variantes[k].items(), key=lambda x: (-x[1], x[0])))
        return out, doms

    def companeras(self, k):
        """[[clave, titulares]] con las que sale mucho más de lo que tocaría."""
        juntas, partes = Counter(), set(k.split(' '))
        if k in self.voc.nombre_de:
            partes = {p for f in self.voc.fichas[self.voc.nombre_de[k]]['formas'] for p in f.split(' ')}
        for f in self.post[k]:
            _, ys, claves, _, _ = self.filas[f]
            for c in claves:
                juntas[c] += len(ys)
        total, n = sum(self.titulares.values()), juntas[k]
        notas = []
        for c, v in juntas.items():
            if v < aj.JUNTAS_MIN or c == k or not self.dice(c) or partes & set(c.split(' ')):
                continue
            razon = v * total / (n * self.n[c])
            if razon >= aj.JUNTAS_VECES:
                notas.append((v * math.log(razon), c, v))
        notas.sort(key=lambda x: (-x[0], x[1]))
        out, usadas = [], set()
        for _, c, v in notas:
            ps = {p for p in c.split(' ') if util(p)}
            if not ps & usadas:
                usadas |= ps
                out.append([c, self.escrita(c), v])
                if len(out) == aj.JUNTAS:
                    break
        return out

    # ─── Lo propio de un medio y de una comunidad ───

    def _familias(self):
        """Con quién se compara cada medio y cada comunidad, siempre dentro
        del idioma: entre idiomas saldría el diccionario, no los asuntos."""
        self.limpios = Counter()                # titulares sin fórmulas
        for _, ys, _, formula, _ in self.filas:
            if not formula:
                self.limpios.update(y.d for y in ys)
        ficha = lambda d: self.fichas.get(d) or {}
        idioma = lambda d: ficha(d).get('l') or 'es'
        grupo = lambda d: ficha(d).get('g', '')
        suma = lambda ds: sum(self.limpios[d] for d in ds)
        # Como en las claves: «Diario de Avisos» se queda sin «avisos» y sin «aviso».
        self.nombre_medio = {d: {k for c in trocear(ficha(d).get('n', d))[0] for k in (c, self.voc.clave(c))}
                             for d in self.medios}
        self.frente = {}
        for d in self.medios:
            if self.limpios[d] < aj.MEDIO_MIN:
                continue
            mismos = [e for e in self.medios if e != d and idioma(e) == idioma(d)]
            for nombre, ds in ((grupo(d), [e for e in mismos if grupo(e) == grupo(d)]),
                               ('Regional', [e for e in mismos if grupo(d).startswith('Regional')
                                             and grupo(e).startswith('Regional')]),
                               ('', mismos)):
                if len(ds) > 1 and suma(ds) >= aj.COMPARA_MIN:
                    self.frente[d] = {'grupo': nombre, 'l': idioma(d), 'medios': frozenset(ds), 'titulares': suma(ds)}
                    break
        self.comunidades = {}
        regionales = defaultdict(list)
        for d in self.medios:
            if grupo(d).startswith(REGIONAL):
                regionales[grupo(d)[len(REGIONAL):]].append(d)
        for c, ds in sorted(regionales.items()):
            total = sum(self.titulares[d] for d in ds)
            mayor = max(ds, key=lambda d: self.titulares[d])
            x = self.comunidades[c] = {'medios': len(ds), 'titulares': total,
                                       'mayor': [mayor, self.titulares[mayor]]}
            if total < aj.COMPARA_MIN:
                x['estado'] = 'pocos'
                continue
            if self.titulares[mayor] > aj.COM_PESO * total:
                x['estado'] = 'un_medio'
                continue
            por_idioma = Counter()
            for d in ds:
                por_idioma[idioma(d)] += self.titulares[d]
            l = max(por_idioma, key=por_idioma.get)
            suyos = [d for d in ds if idioma(d) == l]
            fuera = [d for o, es in regionales.items() if o != c for d in es]
            demas = [d for d in fuera if idioma(d) == l]
            nombres = suma(demas) < aj.COMPARA_MIN
            demas = fuera if nombres else demas
            x.update(l=l, estado='ok' if suma(suyos) >= aj.COMPARA_MIN and suma(demas) >= aj.COMPARA_MIN else 'pocos')
            if x['estado'] == 'ok':
                x.update(solo_nombres=nombres, _suyos=frozenset(suyos), _demas=frozenset(demas),
                         _total=suma(suyos), _total_demas=suma(demas))

    def _valen(self, k, doms):
        """Los medios en que esta clave puede ir en lo propio, sin comparar aún:
        dice algo, no es el nombre del medio y sale en bastantes textos."""
        partes = set(k.split(' ')) - aj.VACIAS
        return {d for d, x in doms.items() if x[3] >= aj.MEDIO_TEXTOS
                and not partes <= self.nombre_medio[d]} if self.dice(k) else set()

    def _propias(self, k, ficha, doms, valen):
        """(medio o comunidad, fila) donde esta clave sale más que en los
        demás. Sin fórmulas en ninguna de las dos partes."""
        if not self.dice(k):
            return [], []
        medios, comunidades = [], []
        for d, x in doms.items():
            f = self.frente.get(d)
            if not f or d not in valen or x[2] < aj.MEDIO_CASOS:
                continue
            c = (self.fichas.get(d) or {}).get('g', '')
            if c.startswith(REGIONAL) and lugares.es_lugar(k, self.lugares.get(c[len(REGIONAL):], ())):
                continue
            fuera = sum(y[2] for e, y in doms.items() if e in f['medios'])
            v = ventaja(x[2], self.limpios[d], fuera, f['titulares'])
            if v >= aj.MEDIO_VENTAJA:
                medios.append((d, (v, k, ficha['t'], x[2], por_mil(x[2], self.limpios[d]), por_mil(fuera, f['titulares']))))
        for c, x in self.comunidades.items():
            if x['estado'] != 'ok' or (x['solo_nombres'] and not ficha.get('np')):
                continue
            casos = [y[2] for d, y in doms.items() if d in x['_suyos'] and y[2]]
            n = sum(casos)
            if (n < aj.COM_CASOS or len(casos) < min(aj.COM_MEDIOS, len(x['_suyos']))
                    or max(casos) > aj.COM_UN_MEDIO * n or lugares.es_lugar(k, self.lugares.get(c, ()))):
                continue
            fuera = sum(y[2] for d, y in doms.items() if d in x['_demas'])
            v = ventaja(n, x['_total'], fuera, x['_total_demas'])
            if v >= aj.COM_VENTAJA:
                comunidades.append((c, (v, k, ficha['t'], n, por_mil(n, x['_total']),
                                        por_mil(fuera, x['_total_demas']), len(casos))))
        return medios, comunidades

    # ─── Trozos ───

    def claves_de(self, i, trozos):
        """Las claves y las formas del trozo i. El reparto se hace una vez."""
        if trozos not in self._reparto:
            r = self._reparto[trozos] = ([[] for _ in range(trozos)], [[] for _ in range(trozos)])
            for lista, claves in zip(r, (self.post, self.alias)):
                for k in sorted(claves):
                    lista[numero(k, trozos)].append(k)
        return self._reparto[trozos][0][i], self._reparto[trozos][1][i]

    def trozo(self, i, trozos=aj.TROZOS):
        """(fichero del índice, partes para juntar) de un trozo."""
        sitio = {d: j for j, d in enumerate(self.medios)}
        p, alias, raras, lista = {}, {}, {}, []
        por_medio, propias_m, propias_c = defaultdict(list), [], []
        claves, formas = self.claves_de(i, trozos)
        for k in claves:
            if self.n[k] < aj.MIN_TITULARES:
                raras[k] = self.n[k]
                self._rara_de_un_medio(k, por_medio)
                continue
            ficha, doms = self.ficha(k)
            ficha['d'] = [y for d, x in sorted(doms.items(), key=lambda x: (-x[1][0], x[0]))
                          for y in (sitio[d], x[0], x[1])]
            if juntas := self.companeras(k):
                ficha['j'] = juntas
            if con := sorted((c for c in self.con.get(k, ()) if self.n[c] >= aj.MIN_TITULARES),
                             key=lambda c: (-self.n[c], c))[:aj.CON]:
                ficha['x'] = [[c, self.escrita(c), self.n[c]] for c in con]
            p[k] = ficha
            lista.append((ficha['n'], k, ficha['t'], ficha.get('np', 0)))
            valen = self._valen(k, doms)
            for d, x in doms.items():
                por_medio[d].append((x[0], k, ficha['t'], x[1], ficha.get('np', 0), int(d in valen)))
            m, c = self._propias(k, ficha, doms, valen)
            propias_m += m
            propias_c += c
        # Otras formas de escribir una clave, en el trozo de ESA forma.
        for forma in formas:
            k = self.alias[forma]
            if self.n[k] >= aj.MIN_TITULARES:
                alias[forma] = k
            else:
                raras[forma] = self.n[k]
        return ({**self.totales, 'p': p, 'a': alias, 'r': raras},
                (lista, dict(por_medio), propias_m, propias_c))

    def _rara_de_un_medio(self, k, por_medio):
        """Una palabra sin ficha puede llegar al mínimo del fichero de un medio."""
        casos = Counter()
        for f in self.post[k]:
            _, ys, _, _, llevan = self.filas[f]
            for y in ys:
                casos[y.d, llevan > 1] += 1
        for d in {d for d, _ in casos}:
            n = casos[d, False] + casos[d, True]
            if n >= aj.MEDIO_PALABRAS:
                # Son menos titulares de los que hacen falta para lo propio.
                por_medio[d].append((n, k, self.escrita(k), casos[d, True], int(self.propio(k)), 0))

    def trozo_titulares(self, i, trozos=aj.TROZOS_TITULARES):
        """Los titulares más recientes de cada palabra; los que comparten dos
        palabras del trozo van una vez. Un texto que llevan varios medios es
        una fila, con cuántos más lo llevan."""
        sitio = {d: j for j, d in enumerate(self.medios)}
        filas, donde, p = [], {}, {}
        for k in self.claves_de(i, trozos)[0]:
            if self.n[k] < aj.MIN_TITULARES:
                continue
            p[k], textos = [], set()
            for f in reversed(self.post[k]):
                dia, ys, _, _, llevan = self.filas[f]
                if (dia, ys[0].claves) in textos:       # el mismo, con otra mayúscula
                    continue
                textos.add((dia, ys[0].claves))
                if f not in donde:
                    y = max(ys, key=lambda y: (y.h, y.u))
                    donde[f] = len(filas)
                    filas.append([sitio[y.d], y.t, y.u, self.fechas[dia], y.h, llevan - 1])
                p[k].append(donde[f])
                if len(p[k]) == aj.TITULARES:
                    break
        return {'hasta': self.fechas[-1], 'periodo': self.periodo, 'medios': self.medios, 't': filas, 'p': p}


REGIONAL = 'Regional · '


def sin_repetir(filas, tope):
    """De más a menos, sin repetir palabra: si la mitad de las veces que sale
    «real» es por «real zaragoza», cuenta la expresión, que se entiende."""
    filas = sorted(filas, key=lambda x: (-x[0], x[1]))
    largas = [x for x in filas if ' ' in x[1]]
    usadas, out = set(), []
    for x in filas:
        k = x[1]
        if ' ' not in k and any(e[3] >= x[3] / 2 and k in e[1].split(' ') for e in largas):
            continue
        ps = {p for p in k.split(' ') if len(p) > 2 and p not in aj.VACIAS}
        if ps & usadas:
            continue
        usadas |= ps
        out.append(x)
        if len(out) == tope:
            break
    return out


def juntar(partes):
    """Une lo que devuelve cada trozo: (lista, {medio: filas}, {medio: propias},
    {comunidad: propias})."""
    lista, medios, pm, pc = [], defaultdict(list), defaultdict(list), defaultdict(list)
    for l, m, a, b in partes:
        lista += l
        for d, filas in m.items():
            medios[d] += filas
        for d, x in a:
            pm[d].append(x)
        for c, x in b:
            pc[c].append(x)
    lista.sort(key=lambda x: (-x[0], x[1]))
    return lista, medios, pm, pc


# ─── Ficheros ───

def _ficha_medio(medios, d):
    m = medios.get(d) or {}
    return {'n': m.get('n', d), 'g': m.get('g', ''), 'l': m.get('l') or 'es'}


def general(ind, temas_dias, sugerencias, provisional_desde):
    """palabras.json: lo que hace falta para leer los demás."""
    sugeridas, vistas = [], set()
    for texto in sugerencias:
        # Como la busca la interfaz: tal cual y por sus otras formas. Si no, en singular.
        ps = trocear(texto)[0]
        k = next((x for f in (' '.join(ps), ' '.join(map(ind.voc.clave, ps)))
                  for x in (f, ind.alias.get(f)) if x in ind.post), None)
        if k and k not in vistas:
            vistas.add(k)
            sugeridas.append([k, ind.escrita(k), ind.n[k]])
    return {
        'dias': ind.fechas, 'titulares': ind.total_dia, 'medios_dia': ind.medios_dia,
        'periodo': ind.periodo, 'sin_titulares': ind.sin_titulares, 'provisional_desde': provisional_desde,
        'trozos': {'indice': aj.TROZOS, 'titulares': aj.TROZOS_TITULARES},
        'minimos': {'palabra': aj.MIN_TITULARES, 'expresion': aj.EXPR_TITULARES},
        'medios': {d: {**_ficha_medio(ind.fichas, d), 'titulares': ind.titulares[d]} for d in ind.medios},
        'sugerencias': sugeridas, 'temas': sorted(temas_dias, reverse=True),
        'gramaticales': sorted(aj.VACIAS),
    }


def _propia(x):
    return dict(zip(('k', 't', 'n', 'por_mil', 'demas', 'medios'), x[1:]))


def comunidades(ind, propias):
    """palabras-comunidades.json."""
    out = {}
    for c, x in ind.comunidades.items():
        out[c] = {k: v for k, v in x.items() if not k.startswith('_')}
        out[c]['propias'] = [_propia(y) for y in sin_repetir(propias.get(c, ()), aj.PROPIAS)]
    return {'periodo': ind.periodo, 'comunidades': out}


def por_medio(ind, dias):
    """{medio: horas declaradas y secciones de sus titulares}."""
    horas, secciones, juntos = defaultdict(lambda: [0] * 24), defaultdict(Counter), Counter()
    for xs in dias.values():
        for x in xs:
            if x.hd and x.h:
                horas[x.d][int(x.h[:2])] += 1
            if x.s:
                secciones[x.d][x.s] += 1
    for _, ys, _, _, llevan in ind.filas:
        if llevan > 1:
            juntos.update(y.d for y in ys)
    out = {}
    for d in ind.medios:
        s = secciones[d].most_common()
        out[d] = {'compartidos': juntos[d], 'horas': horas[d] if d in horas else None,
                  'secciones': dict(s[:aj.SECCIONES]), 'secciones_completas': len(s) <= aj.SECCIONES}
    return out


def medio(ind, d, extra, filas, propias):
    """palabras-medio-DOMINIO.json."""
    f = ind.frente.get(d)
    return {
        'dominio': d, **_ficha_medio(ind.fichas, d), 'periodo': ind.periodo,
        'titulares': ind.titulares[d], **extra,
        'frente': f and {'grupo': f['grupo'], 'l': f['l'], 'medios': len(f['medios']), 'titulares': f['titulares']},
        'propias': [_propia(y) for y in sin_repetir(propias, aj.PROPIAS)],
        'minimo': aj.MEDIO_PALABRAS,
        'palabras': [[k, t, n, c, np, vale] for n, k, t, c, np, vale in sorted(filas, key=lambda x: (-x[0], x[1]))
                     if n >= aj.MEDIO_PALABRAS],
    }
