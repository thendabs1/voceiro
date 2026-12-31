"""Comparación entre federaciones durante la importación, sin consultas de red.

Los nombres normalizados sirven para comparar, nunca para construir identidades.
La referencia de la primera cita conserva su identidad en futuras recogidas.
"""
from collections import Counter, defaultdict
from functools import lru_cache
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import urlsplit

from shared.territorios import cargar as cargar_territorios

from . import atletismo_modalidades, nucleo

VERSION = 11
FUENTES = {'rfea', 'fga', 'fca', 'wa'}
PALABRAS = {'campionat': 'campeonato', 'campionato': 'campeonato', 'espanya': 'espana',
            'cros': 'cross', 'carreira': 'carrera', 'cursa': 'carrera', 'marxa': 'marcha',
            'clubs': 'clubes', 'masters': 'master', 'curta': 'corta', 'xornada': 'jornada'}
# Solo en los nombres: en una sede, «St» puede ser otra cosa. RFEA rotula sus
# pruebas en pista cubierta con «PC» («60m MASC. PC») y lo copia en los títulos.
ABREVIATURAS = {'mixt': 'mixto', 'st': 'short track', 'pc': 'short track'}
# Lo que queda de «A Designar», «por determinar» o «TBC (ESP)» tras normalizar la ciudad.
SEDES_SIN_PUBLICAR = {'', 'designar', 'determinar', 'confirmar', 'tbc', 'tbd'}
SIN_SEDE = 'sedes sin publicar'
OMITIR = {'de', 'del', 'do', 'da', 'd', 'en', 'a', 'o', 'la', 'el', 'les', 'los', 'las', 'per', 'por'}
# Qué alcance puede contener a cuál. Orienta la revisión: nunca une ni relaciona solo.
CONTIENE = {'juegos': {'serie', 'reunion', 'jornada', 'titulos', 'titulo', 'sesion'},
            'serie': {'reunion', 'jornada', 'titulos', 'titulo', 'sesion'},
            'reunion': {'titulos', 'titulo', 'sesion'}, 'jornada': {'titulos', 'titulo', 'sesion'},
            'titulos': {'titulo', 'sesion'}, 'titulo': {'sesion'}}


@lru_cache(maxsize=10000)
def normalizar(texto):
    s = ''.join(c for c in unicodedata.normalize('NFD', texto.lower()) if unicodedata.category(c) != 'Mn')
    s = re.sub(r'campo\s+a\s+traves', 'cross', s)
    s = re.sub(r'(?<=\d)(?=[a-z])|(?<=[a-z])(?=\d)', ' ', s)
    return ' '.join(PALABRAS.get(t, t) for t in re.findall(r'[a-z0-9]+', s) if t not in OMITIR)


def nombre_comparable(texto):
    # Etiqueta administrativa exacta, no palabras ni paréntesis deportivos.
    texto = re.sub(r'\(\s*RFEA\s*\)|\[\s*RFEA\s*\]', '', texto, flags=re.I)
    # Conjunción gallega y catalana, solo en minúscula y en el nombre: «I Circuíto» es
    # la edición I y «C.I.C», unas siglas. Se iguala a «y» sin quitarla, para que la
    # compartida siga contando. En una sede, «E.Nacional» es un estadio.
    texto = re.sub(r"(?<![\w.'’])[ei](?![\w.'’])", 'y', texto)
    texto = ''.join(c for c in unicodedata.normalize('NFD', texto.lower())
                    if unicodedata.category(c) != 'Mn')
    # 103a / 60è / 27ª: conservar el número de edición. No tocar 10km o Sub16.
    texto = re.sub(r'\b(\d+)(?:a|e|o|ª|º)\b', r'\1', texto)
    texto = ' '.join(ABREVIATURAS.get(t, t) for t in normalizar(texto).split())
    # «Pista cubierta» (RFEA), «coberta» (FCA) y «cuberta» o «curta» (FGA) son short track.
    # «Pista» sola no dice si es cubierta (el circuito «en Pista» de Pontevedra lo es):
    # se deja. `normalizar` ya ha pasado «curta» a «corta».
    texto = re.sub(r'\bpista (?:cubierta|coberta|cuberta|corta)\b', 'short track', texto)
    # Selecciones autonómicas: «Federacions (Autonòmiques)», «SSAA» y «FFAA». No
    # «federación» en singular ni «selecciones» a secas.
    texto = re.sub(r'\bfederaci(?:ones|ons)(?: autonomi(?:cas|ques))?\b', 'ffaa', texto)
    return re.sub(r'\bssaa\b', 'ffaa', texto)


def palabras(e):
    """Palabras del título que se comparan, sin el año de la cita."""
    return set(nombre_comparable(e['nombre']).split()) - {(e.get('inicio') or '')[:4]}


def parecido(ta, tb):
    return 2 * len(ta & tb) / (len(ta) + len(tb)) if ta and tb else 0


def edades(nombre):
    """Edades «sub N» y «U N» del título: «sub18 i sub16», «Sub 16-18», «sub-18/16», «U20».

    Solo cifras de una o dos posiciones tras «sub» o «u»: distancias, temporadas y
    ordinales no son edades.
    """
    tokens, salida = normalizar(nombre).split(), set()
    for i, t in enumerate(tokens):
        if t not in ('sub', 'u'):
            continue
        for siguiente in tokens[i + 1:]:
            if re.fullmatch(r'\d{1,2}', siguiente):
                salida.add(int(siguiente))
            elif siguiente not in ('y', 'i', 'e', 'sub', 'u'):
                break
    return frozenset(salida)


def grupos_clubes(texto):
    """Letras de grupo del título: «Clubs A ST», «CLUBS A I B», «Clubs Sub12 Masculí “A”», «Grup B».

    `normalizar` omite la «a», que suele ser preposición o artículo («Clubs a
    l'aire lliure»): tras «clubs»/«clubes» o «grup»/«grupo»/«group» solo cuenta
    en mayúscula; en otro sitio de un título de clubes, sola entre comillas.
    Un título sin grupo devuelve un conjunto vacío.
    """
    s = ''.join(c for c in unicodedata.normalize('NFD', texto) if unicodedata.category(c) != 'Mn')
    letra = r'[«"“‘\']?[A-D][»"”’\']?'
    serie = rf'((?:{letra}\s*(?:[iIyYeE]|/|-)\s*)*{letra})(?![\w\'’])'
    grupos = [m[1] for m in re.finditer(rf'\b(?i:grup|grupo|group)\s+{serie}', s)]
    if re.search(r'(?i)\bclub(?:s|es)\b', s):
        grupos += [m[1] for m in re.finditer(rf'\b(?i:club(?:s|es))\s+{serie}', s)]
        grupos += re.findall(r'[«"“‘\']\s*([A-D])\s*[»"”’\']', s)
    return frozenset(g.lower() for texto in grupos for g in re.findall('[A-D]', texto))


@lru_cache(maxsize=1)
def revisiones_identidad():
    datos = json.loads(Path(__file__).with_name('atletismo-conciliaciones.json').read_text(encoding='utf-8'))
    if datos.get('version') != 1:
        raise ValueError('Versión de conciliaciones desconocida')
    from datetime import date
    revisiones, vistas = [], set()
    for r in datos['conciliaciones']:
        refs = {(f, str(i)) for f, i in r['referencias'].items()}
        date.fromisoformat(r['revision']['fecha'])
        if (r['id'] in vistas or len(refs) < 2 or set(r['referencias']) - FUENTES
                or r['conservar'] not in r['referencias']
                or not r['revision'].get('criterio') or not r['revision'].get('evidencias')):
            raise ValueError('Conciliación sin revisión o referencias válidas')
        if any(refs & {(f, str(i)) for f, i in anterior['referencias'].items()} for anterior in revisiones):
            raise ValueError('Referencia en más de una conciliación')
        vistas.add(r['id'])
        revisiones.append(r)
    return revisiones


@lru_cache(maxsize=1)
def separaciones():
    datos = json.loads(Path(__file__).with_name('atletismo-separaciones.json').read_text(encoding='utf-8'))
    if datos.get('version') != 1:
        raise ValueError('Versión de separaciones desconocida')
    vistas, salida = set(), []
    for s in datos['separaciones']:
        # Sin `desde` ni `hasta`, la entrada solo registra la relación entre
        # identidades que nunca se unieron: no hay unión que deshacer.
        deshace = 'desde' in s or 'hasta' in s
        if (s['id'] in vistas or s['referencia']['fuente'] not in FUENTES
                or deshace and (not s.get('desde') or not s.get('hasta') or s['desde'] == s['hasta'])
                or not s.get('contiene', []) + s.get('contenida_en', [])
                or not s['revision'].get('criterio') or not s['revision'].get('evidencias')):
            raise ValueError('Separación sin revisión o relaciones válidas')
        vistas.add(s['id'])
        salida.append(s)
    return salida


def claves(e):
    """Cómo puede citarla una decisión editorial: ID actual y, si la fuente la renumeró, el primero."""
    ids = {str(e['id'])}
    if raiz := (e.get('metadatos') or {}).get('renumerada_de'):
        ids.add(str(raiz))
    return {(e.get('fuente'), i) for i in ids}


def relacion_revisada(a, b):
    """Par ya decidido por una separación: conjunto y parte siguen aparte.

    También de lo que una conciliación revisada identifica con esa otra cita."""
    ka, kb = claves(a), claves(b)
    for s in separaciones():
        propia = (s['referencia']['fuente'], s['referencia']['id'])
        # Casi ningún par toca la separación: descartarlo antes de ampliar sus otras citas.
        enfrente = (kb if propia in ka else set()) | (ka if propia in kb else set())
        if not enfrente:
            continue
        otras = {(f, i) for f, i in s.get('contiene', []) + s.get('contenida_en', [])}
        for r in revisiones_identidad():
            refs = {(f, str(i)) for f, i in r['referencias'].items()}
            if otras & refs and propia not in refs:
                otras |= refs
        if otras & enfrente:
            return s
    return None


def comparar_referencias(a, b):
    comparacion = comparar(a, b)
    ka, kb = claves(a), claves(b)

    def revisa(r):
        refs = {(f, str(i)) for f, i in r['referencias'].items()}
        return not ka & kb and ka & refs and kb & refs

    revision = next((r for r in revisiones_identidad() if revisa(r)), None)
    if revision:
        # La decisión acredita identidad, no la vigencia de fechas o modalidades.
        datos = [] if comparacion['misma_fecha'] else ['fechas diferentes o incompletas']
        ma, mb = modalidades(a), modalidades(b)
        if ma and mb and ma != mb:
            datos.append('modalidades diferentes')
        if comparacion['alcance'] in ('dentro_de', 'diferente'):
            # Una revisión no convierte una inclusión en igualdad.
            datos.append('alcances diferentes en una identidad revisada')
        # Decisión y cálculo por separado: la revisión no borra los motivos.
        return {**comparacion, 'veredicto': comparacion['estado'], 'estado': 'automatica',
                'datos_revisar': datos, 'revision_identidad': revision}
    return comparacion


def sede_literal(e):
    """(ciudad, detalles, país) de los formatos de cada fuente, sin normalizar.

    RFEA: «Zaragoza (i)» es pista cubierta y «Barcelona-SE» lleva la pista. FCA:
    «Ciudad (instalación o provincia)». WA: «recinto, ciudad (PAÍS)» y, en
    Estados Unidos, «ciudad, MA (USA)».
    """
    sitio = e.get('lugar') or {}
    # El municipio explícito es preferible al nombre de una instalación.
    texto = (sitio.get('city') or sitio.get('municipio_literal') or sitio.get('nombre') or '').strip()
    texto, detalles, pais = re.sub(r'\s*\(i\)$', '', texto), [], ''
    if m := re.fullmatch(r'(.+?)[\s-]*\(([A-Z]{3})\)', texto):
        tramos, pais = [t.strip() for t in m[1].split(',')], m[2]
        if len(tramos) > 1 and re.fullmatch('[A-Z]{2}', tramos[-1]):
            detalles.append(tramos.pop())
        texto = tramos.pop()
        detalles += tramos
    if m := re.fullmatch(r'(.+?)\s*\(([^()]*)\)|(.+?)-([A-Z]{2,3})', texto):
        texto = m[1] or m[3]
        detalles.append(m[2] or m[4] or '')
    return texto, detalles, pais


def sede(e):
    ciudad, detalles, pais = sede_literal(e)
    return normalizar(ciudad), normalizar(' '.join(detalles)), pais


def misma_sede(a, b):
    """Misma ciudad sin detalles ni países contradictorios; callar uno no contradice."""
    sa, sb = sede(a), sede(b)
    return bool(sa[0]) and sa[0] == sb[0] and all(not x or not y or x == y for x, y in zip(sa[1:], sb[1:]))


def sede_sin_publicar(e):
    return sede(e)[0] in SEDES_SIN_PUBLICAR


def de_otra_autoridad(e):
    """FCA y FGA declaran si la cita es suya o reflejo de otra autoridad."""
    if e.get('fuente') not in ('fca', 'fga'):
        return True
    return ((e.get('metadatos') or {}).get('fuente') or {}).get('relacion') == 'reflejo'


def sede_pendiente(a, b):
    """Falta por publicar la sede de una y nada en ella contradice a la otra.

    Solo entre citas de ámbito superior al territorial: dos controles locales
    pueden llamarse igual el mismo día, y entonces la sede es lo que los distingue.
    """
    pa, pb = sede(a)[2], sede(b)[2]
    return ((sede_sin_publicar(a) or sede_sin_publicar(b)) and (not pa or not pb or pa == pb)
            and de_otra_autoridad(a) and de_otra_autoridad(b))


def url_competicion(url):
    if not isinstance(url, str):
        return None
    try:
        u = urlsplit(url)
        host = (u.hostname or '').removeprefix('www.')
    except ValueError:
        return None
    rutas = {'atletismorfea.es': '/calendario/campeonato/',
             'atletismo.gal': '/competicions/', 'fcatletisme.cat': '/event/'}
    if u.scheme not in ('http', 'https') or host not in rutas or not u.path.startswith(rutas[host]):
        return None
    # Solo fichas de competiciones; nunca una portada de organizador compartida.
    if not u.path[len(rutas[host]):].strip('/') or u.query or u.username or u.password:
        return None
    return host + u.path.rstrip('/')


def enlaces(e):
    return {u for u in (url_competicion(e.get('url')),
                        url_competicion((e.get('metadatos') or {}).get('web_organizador'))) if u}


def modalidades(e):
    # Tabla común compartida con la publicación; incluye WA.
    return atletismo_modalidades.de(e.get('metadatos'))[0]


def alcance(e):
    # Desconocido no es un valor con el que comparar.
    tipo = ((e.get('metadatos') or {}).get('alcance') or {}).get('tipo')
    return None if tipo == 'desconocido' else tipo


def dias(e):
    return set(((e.get('metadatos') or {}).get('temporalidad') or {}).get('dias') or ())


def relacion_alcance(a, b):
    """Solo dos alcances acreditados pueden contradecirse."""
    ta, tb = alcance(a), alcance(b)
    if not ta or not tb:
        return 'desconocido'
    if ta == tb:
        return 'igual'
    return 'dentro_de' if tb in CONTIENE.get(ta, ()) or ta in CONTIENE.get(tb, ()) else 'diferente'


def comparar(a, b, por_enlace=True):
    """El alcance solo limita: dos acreditados y distintos nunca se unen solos."""
    comparacion = comparar_datos(a, b, por_enlace)
    relacion = relacion_alcance(a, b)
    comparacion['alcance'] = relacion
    if relacion in ('dentro_de', 'diferente') and comparacion['estado'] != 'distintas':
        motivo = 'una cita dentro de la otra' if relacion == 'dentro_de' else 'alcances diferentes'
        comparacion['estado'] = 'revisar'
        comparacion['motivos'] = [*comparacion['motivos'], motivo]
        if 'datos_revisar' in comparacion:
            comparacion['datos_revisar'] = [*comparacion['datos_revisar'], motivo]
    return comparacion


def comparar_datos(a, b, por_enlace):
    enlace = por_enlace and bool(enlaces(a) & enlaces(b))
    fechas = bool(a.get('inicio') and a.get('fin') and
                  (a['inicio'], a['fin']) == (b.get('inicio'), b.get('fin')))
    if fechas and dias(a) and dias(b) and dias(a) != dias(b):
        # Mismos extremos con huecos distintos: un aplazamiento parcial o otra parte.
        fechas = False
    if enlace:
        # Con las mismas fechas, la ficha enlazada identifica la competición:
        # un título más amplio o su traducción no crean otra identidad. Con
        # otras fechas puede ser otra edición o una parte del enlazado, así que
        # no une: separar una unión falsa es mucho más caro que revisar.
        ma, mb = modalidades(a), modalidades(b)
        datos = ([] if fechas else ['fechas diferentes o incompletas'])
        if ma and mb and ma != mb:
            datos.append('modalidades diferentes')
        return {'estado': 'automatica' if fechas else 'revisar', 'enlace_directo': True, 'nombre': None,
                'misma_fecha': fechas, 'misma_sede': misma_sede(a, b),
                'datos_revisar': datos, 'motivos': [] if fechas else ['enlace con fechas diferentes: otra edición o alcance sin acreditar'],
                'version': VERSION}
    solapan = all(e.get('inicio') and e.get('fin') for e in (a, b)) and max(a['inicio'], b['inicio']) <= min(a['fin'], b['fin'])
    if not enlace and not solapan:
        # Dos controles semanales con el mismo título y recinto pueden ser
        # citas distintas. Las actualizaciones de IDs conocidos se comprueban
        # aparte, incluso cuando se trasladan fuera de su ventana anterior.
        return {'estado': 'distintas', 'enlace_directo': False, 'nombre': None,
                'misma_fecha': False, 'misma_sede': None, 'motivos': ['fechas sin solapamiento'], 'version': VERSION}
    ta, tb = palabras(a), palabras(b)
    dice = parecido(ta, tb)
    lugar = misma_sede(a, b)
    numeros_a = {t for t in ta if t.isdigit() or re.fullmatch(r'[ivxlcdm]+', t)} - {(a.get('inicio') or '')[:4]}
    numeros_b = {t for t in tb if t.isdigit() or re.fullmatch(r'[ivxlcdm]+', t)} - {(b.get('inicio') or '')[:4]}
    # Distancia, edición y edades escritas en el título no se borran al comparar.
    numeros = numeros_a == numeros_b
    dimensiones = {'master', 'absoluto', 'masculino', 'femenino', 'mixto', 'individual', 'clubes', 'relevos', 'promocion'}
    categorias = (ta & dimensiones) == (tb & dimensiones)
    # Clubs A y Clubs B solo difieren en una letra: el parecido no basta para distinguirlos.
    ga, gb = grupos_clubes(a['nombre']), grupos_clubes(b['nombre'])
    grupo = not ga or not gb or ga == gb
    distancias = re.findall(r'\b(\d+) (km|m)\b', normalizar(a['nombre'])) == re.findall(r'\b(\d+) (km|m)\b', normalizar(b['nombre']))
    ma, mb = modalidades(a), modalidades(b)
    modalidad = not ma or not mb or ma == mb
    compuesto = any(re.search(r'\([^)]*(?:internacional|campeonato|campionat)|\s[+/]\s', e['nombre'], re.I)
                    for e in (a, b))
    motivos = []
    if not fechas:
        motivos.append('fechas diferentes o incompletas')
    if not lugar:
        motivos.append('sedes diferentes o incompletas')
    if not numeros:
        motivos.append('distancia, edad o edición diferentes')
    if not categorias or not distancias:
        motivos.append('categoría, formato o distancia de distinto alcance')
    if not modalidad:
        motivos.append('modalidades diferentes')
    if not grupo:
        motivos.append('grupos de clubes diferentes')
    if compuesto:
        motivos.append('posible relación entre conjunto y partes')
    # Dos «A Designar» no son la misma sede: es la que falta en las dos.
    sin_sede = sede_sin_publicar(a) or sede_sin_publicar(b)
    automatica = fechas and (sede_pendiente(a, b) if sin_sede else lugar) and numeros and categorias and distancias and modalidad and grupo and not compuesto and len(ta & tb) >= 3 and dice >= .9
    if automatica:
        estado, motivos = 'automatica', []
    elif dice >= .65 and (fechas or lugar):
        estado = 'revisar'
        if not motivos:
            motivos.append('nombre insuficientemente coincidente' if dice < .9 or not sin_sede else SIN_SEDE)
    else:
        estado = 'distintas'
    return {'estado': estado, 'enlace_directo': enlace, 'nombre': round(dice, 4),
            'misma_fecha': fechas, 'misma_sede': lugar, 'motivos': motivos, 'version': VERSION,
            **({'sede_pendiente': True} if automatica and sin_sede else {})}


def contradiccion(a, b, comparacion):
    """Motivo por el que un par en revisión es otra cita, o None.

    Edades explícitas disjuntas, o, con Dice < 0,90, sedes que son municipios
    españoles de provincias distintas. Se aplica en `decidir` e `incidencias`,
    nunca en `comparar`: la huella de los issues guarda su salida entera.
    """
    if comparacion['estado'] != 'revisar' or comparacion['enlace_directo']:
        return None
    ea, eb = edades(a['nombre']), edades(b['nombre'])
    if ea and eb and ea.isdisjoint(eb):
        return 'edades diferentes'
    (ca, _, pa), (cb, _, pb) = sede_literal(a), sede_literal(b)
    if ((comparacion['nombre'] or 0) < .9 and {pa, pb} <= {'', 'ESP'}
            and cargar_territorios().provincias_disjuntas(ca, cb)):
        return 'provincias diferentes'
    return None


def actuales(n):
    salida = []
    if not n:
        return salida
    ultimas = sorted(nucleo.ultimas(n))
    recuento = Counter(n['observaciones'][i]['referencia'] for i in ultimas)
    for i in ultimas:
        o = n['observaciones'][i]
        r = n['referencias'][o['referencia']]
        if r['proveedor'] not in FUENTES or r['tipo_externo'] != 'competicion':
            continue
        b = o['bloques']
        cuando = b['programacion']['cuando']
        salida.append({'fuente': r['proveedor'], 'id': r['id_externo'],
            'nombre': next(iter(b['nombres'].values())), 'url': b.get('url_evento'),
            'inicio': cuando['inicio']['fecha'], 'fin': cuando['fin']['fecha'],
            'estado': b['programacion'].get('programacion', 'desconocido'),
            'lugar': b.get('lugar'), 'metadatos': b.get('atletismo') or {},
            'destino': r['destino'], 'grupo': (b.get('agenda') or {}).get('grupo'),
            'referencia': r['id'], 'lectura_ambigua': recuento[r['id']] > 1})
    # Un ID que la fuente reutilizó para otra cita ya no es alias de la que lo tuvo antes.
    destinos = {(c['fuente'], c['id']): c['destino'] for c in salida}
    for c in salida:
        raiz = (c['fuente'], c['metadatos'].get('renumerada_de'))
        if raiz in destinos and destinos[raiz] != c['destino']:
            c['metadatos'] = {k: v for k, v in c['metadatos'].items() if k != 'renumerada_de'}
    return salida


def reutilizados(n, fuente, eventos):
    """{ID: cita que lo tuvo antes} de los que la fuente da ahora a otra cita.

    FCA renumeró 89505 como 87352 y semanas después publicó otra competición con el
    89505. Solo cuenta un ID ya sustituido, con otra URL, otras fechas y otro nombre:
    una cita aplazada o retitulada conserva su identidad.
    """
    salida = {}
    conocidas = [c for c in actuales(n) if c['fuente'] == fuente]
    destinos = {c['id']: c['destino'] for c in conocidas}
    for c in conocidas:
        for e in eventos:
            i = str(e['id'])
            if (c['metadatos'].get('renumerada_de') == i != c['id'] and destinos.get(i) == c['destino']
                    and e.get('inicio') and e.get('fin') and e.get('url') != c['url']
                    and (e['fin'] < c['inicio'] or c['fin'] < e['inicio'])
                    and parecido(palabras(e), palabras(c)) < .65):
                salida[i] = c
    return salida


def distribucion(fuente, identificador):
    # Nivel II y las fichas mensuales son distribuciones distintas de RFEA.
    return (fuente, str(identificador).startswith('nivel-ii:'))


def decidir(fuente, evento, conocidos):
    candidatos = []
    # La separación aparta la identidad entera, no solo la referencia citada.
    separados = {c['destino']['id'] for c in conocidos if relacion_revisada({**evento, 'fuente': fuente}, c)}
    for c in conocidos:
        if distribucion(c['fuente'], c['id']) == distribucion(fuente, evento['id']):
            continue
        if c['destino']['id'] in separados:
            continue
        comparacion = comparar_referencias({**evento, 'fuente': fuente}, c)
        # Un candidato vetado no cuenta ni bloquea como tercero.
        if comparacion['estado'] != 'distintas' and not contradiccion({**evento, 'fuente': fuente}, c, comparacion):
            candidatos.append({'cita': c, 'comparacion': comparacion})
    directos = [c for c in candidatos if c['comparacion']['enlace_directo']
                or c['comparacion'].get('revision_identidad')]
    if directos:
        # El nombre de un meeting puede aparecer en la ficha de su campeonato.
        # Un enlace o revisión explícitos tienen prioridad sobre los parecidos.
        # Si se contradicen entre sí, conservar ambos candidatos para revisión.
        candidatos = directos
    destinos = {c['cita']['destino']['id'] for c in candidatos}
    automaticos = [c for c in candidatos if c['comparacion']['estado'] == 'automatica']
    # Una sola identidad candidata y ninguna variante ambigua. No elegir el
    # parecido mayor cuando varias competiciones pueden corresponder a la cita.
    if len(destinos) == 1 and automaticos and all(not c['cita']['lectura_ambigua'] and c['cita']['grupo'] for c in candidatos):
        elegido = min(automaticos, key=lambda c: bool(c['comparacion'].get('sede_pendiente')))
        destino = elegido['cita']['destino']
        # Si solo coincide con quien aún no publica la sede, tiene que coincidir también con
        # las demás citas de esa identidad: otra fuente puede haber dicho ya que es otro sitio.
        if elegido['comparacion'].get('sede_pendiente') and any(
                comparar({**evento, 'fuente': fuente}, c)['estado'] != 'automatica' for c in conocidos
                if c['destino'] == destino and distribucion(c['fuente'], c['id']) != distribucion(fuente, evento['id'])):
            return {'estado': 'revisar', 'candidatos': candidatos}
        # Por parecido de nombre, un alias sin grupo no une con una identidad cuyo
        # otro alias, con estas fechas o no, escribe otro grupo. Enlace y revisión mandan.
        grupo = grupos_clubes(evento['nombre'])
        contradicha = grupo and not (elegido['comparacion']['enlace_directo'] or elegido['comparacion'].get('revision_identidad')) \
            and any(grupos_clubes(c['nombre']) not in (frozenset(), grupo) for c in conocidos if c['destino'] == destino)
        if not contradicha and not any(distribucion(c['fuente'], c['id']) == distribucion(fuente, evento['id']) and c['destino'] == destino and c['id'] != str(evento['id'])
                   for c in conocidos):
            return {'estado': 'automatica', **elegido}
    return {'estado': 'revisar' if candidatos else 'nueva', 'candidatos': candidatos}


def sustituidos(n):
    """(fuente, ID) que la fuente renumeró: los sustituye el nuevo, que hereda su identidad."""
    return {(f, i) for f, d in ((n or {}).get('fuentes') or {}).items()
            for i, x in ((d.get('ausencias') or {}).get('ids') or {}).items()
            if (x.get('detalle') or {}).get('renumerada_como')}


def vigentes(n):
    """Un ID renumerado conserva su última lectura: no debe atraer citas con datos ya superados."""
    retirados = sustituidos(n)
    return [c for c in actuales(n) if (c['fuente'], c['id']) not in retirados]


def uniones(citas):
    """Grupos de identidades guardadas que son la misma cita sin ninguna duda.

    La identidad se decide al importar, con lo que las fuentes decían ese día. Aquí se
    vuelve a mirar lo ya guardado con la misma comparación, y más exigencia: todas las
    citas de cada identidad coinciden con todas las de las demás, ninguna fuente aporta
    dos y ninguna otra identidad se parece a una del grupo. Lo demás sigue en revisión.
    """
    grupos, vecinas = defaultdict(list), defaultdict(set)
    for c in citas:
        grupos[c['destino']['id']].append(c)
    enlazadas = {id(c): enlaces(c) for c in citas}

    def estado(a, b):
        if not ((a['inicio'] or '') <= (b['fin'] or '') and (b['inicio'] or '') <= (a['fin'] or '')
                or enlazadas[id(a)] & enlazadas[id(b)]):
            return 'distintas'  # Sin fechas en común ni enlace no hay nada que comparar.
        if distribucion(a['fuente'], a['id']) == distribucion(b['fuente'], b['id']):
            # Nunca se unen, pero un posible duplicado es un tercero que decidir a mano.
            return 'revisar' if posible_duplicado(comparar(a, b, por_enlace=False)) else 'distintas'
        comparacion = comparar(a, b)
        if (comparacion['estado'] == 'distintas' or relacion_revisada(a, b)
                or contradiccion(a, b, comparacion)):
            return 'distintas'
        if any(c['lectura_ambigua'] or not c['grupo'] or c['metadatos'].get('equivalencia_revisada') for c in (a, b)):
            return 'revisar'
        return comparacion['estado']

    for pos, a in enumerate(citas):
        for b in citas[pos + 1:]:
            if a['destino'] != b['destino'] and estado(a, b) != 'distintas':
                vecinas[a['destino']['id']].add(b['destino']['id'])
                vecinas[b['destino']['id']].add(a['destino']['id'])
    salida, recorridas = [], set()
    for inicial in sorted(vecinas):
        if inicial in recorridas:
            continue
        grupo, pila = set(), [inicial]
        while pila:
            x = pila.pop()
            if x not in grupo:
                grupo.add(x)
                pila.extend(vecinas[x])
        recorridas |= grupo
        if all(estado(a, b) == 'automatica' for x, y in combinations(sorted(grupo), 2)
               for a in grupos[x] for b in grupos[y]):
            salida.append([grupos[i] for i in sorted(grupo)])
    return salida


def decidir_lote(n, fuente, eventos):
    conocidos = vigentes(n)
    decisiones = {str(e['id']): decidir(fuente, e, conocidos) for e in eventos}
    destinos = Counter(d['cita']['destino']['id'] for d in decisiones.values() if d['estado'] == 'automatica')
    for d in decisiones.values():
        if d['estado'] == 'automatica' and destinos[d['cita']['destino']['id']] > 1:
            d.update(estado='revisar', candidatos=[{'cita': d['cita'], 'comparacion': d['comparacion']}])
    return decisiones


def posible_duplicado(comparacion):
    """Mismo día, sede y título, sin contradicciones: nada más distingue los dos IDs.

    Una fuente publica a menudo varias citas parecidas el mismo día (jornadas,
    categorías, carreras de un mismo evento) y por eso el umbral es más alto.
    """
    return bool(comparacion['misma_fecha'] and comparacion['misma_sede']
                and (comparacion['nombre'] or 0) >= .9
                and set(comparacion['motivos']) <= {'nombre insuficientemente coincidente', SIN_SEDE})


def id_estable(cita):
    """El primer ID guardado de una cita que la fuente renumeró (atletismo.importar)."""
    return cita['metadatos'].get('renumerada_de') or cita['id']


def incidencias(n):
    """Casos pendientes con clave estable por par.

    Entre fuentes, identidades distintas o discrepancias de una ya compartida.
    Dentro de una fuente, que nunca se une sola, solo lo que parece un duplicado.
    """
    ausentes = {(f, i): x for f, d in n['fuentes'].items() for i, x in (d.get('ausencias') or {}).get('ids', {}).items()}
    # Un ID que la fuente renumeró lo sustituye el nuevo, que hereda la clave del par.
    conocidos = vigentes(n)
    salida = {}
    for pos, a in enumerate(conocidos):
        for b in conocidos[pos + 1:]:
            par = sorted([(c['fuente'], id_estable(c)) for c in (a, b)])
            clave = sha256(nucleo.json_canonico(par).encode()).hexdigest()[:24]
            # Por ID estable: renumerar no invierte el orden ni, con él, la huella del caso.
            citas = sorted([a, b], key=lambda c: (c['fuente'], id_estable(c)))
            if distribucion(a['fuente'], a['id']) == distribucion(b['fuente'], b['id']):
                # Dos lecturas de una referencia no son dos registros, y dentro
                # de una fuente compartir enlace no identifica ni distingue.
                if a['referencia'] == b['referencia']:
                    continue
                # Un ID retirado por la fuente no es un duplicado: la sustituyó otro.
                if {(a['fuente'], a['id']), (b['fuente'], b['id'])} & ausentes.keys():
                    continue
                comparacion = comparar(a, b, por_enlace=False)
                if a['destino'] == b['destino'] or posible_duplicado(comparacion):
                    motivo = ('dos registros de una fuente en la misma identidad' if a['destino'] == b['destino']
                              else 'posible duplicado de la misma fuente')
                    salida[clave] = {'clave': clave, 'citas': citas, 'motivo': motivo,
                                     'comparacion': {**comparacion, 'estado': 'revisar', 'motivos': [motivo]}}
                continue
            if a['destino'] != b['destino'] and relacion_revisada(a, b):
                continue
            comparacion = comparar_referencias(a, b)
            # Dentro de una identidad compartida, el conflicto sigue a la vista.
            if a['destino'] != b['destino'] and contradiccion(a, b, comparacion):
                continue
            if a['destino'] == b['destino'] and comparacion.get('datos_revisar'):
                comparacion = {**comparacion, 'estado': 'revisar', 'motivos': comparacion['datos_revisar']}
            if a['destino'] == b['destino'] and not comparacion['misma_fecha']:
                comparacion = {**comparacion, 'estado': 'revisar', 'motivos': ['discrepancia de fechas en una identidad ya compartida']}
            if comparacion['estado'] == 'distintas':
                continue
            if a['destino'] == b['destino']:
                manual_a = a['metadatos'].get('equivalencia_revisada')
                manual_b = b['metadatos'].get('equivalencia_revisada')
                if comparacion['estado'] == 'automatica' or (manual_a and manual_a == manual_b and comparacion['misma_fecha']):
                    continue
            salida[clave] = {'clave': clave, 'citas': citas,
                             'comparacion': comparacion,
                             'motivo': 'Identidades ya existentes: requieren conciliación explícita'
                                if comparacion['estado'] == 'automatica' else '; '.join(comparacion['motivos'])}
    return [salida[k] for k in sorted(salida)]
