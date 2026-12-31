"""Secciones que no se recogen: lo que publica un medio y no es noticia.

Cada regla vale solo para sus medios y mira `host/ruta` del enlace, sin `www.`
ni parámetros. Se aplica con la fuente ya elegida, así que no cambia qué fuente
gana. Los enlaces de Google News no enseñan la ruta y pasan siempre.

Lo descartado no se guarda en ningún sitio: antes de añadir una regla, leer los
titulares que quitaría.
"""

import re
from urllib.parse import urlsplit

PRENSA_IBERICA = (
    'diaridegirona.cat', 'diariocordoba.com', 'diariodeibiza.es',
    'diariodemallorca.es', 'elcorreogallego.es', 'elcorreoweb.es', 'eldia.es',
    'elperiodico.com', 'elperiodicodearagon.com', 'elperiodicoextremadura.com',
    'elperiodicomediterraneo.com', 'farodevigo.es', 'informacion.es',
    'laopinioncoruna.es', 'laopiniondemalaga.es', 'laopiniondemurcia.es',
    'laopiniondezamora.es', 'laprovincia.es', 'levante-emv.com', 'lne.es',
    'regio7.cat', 'sport.es', 'superdeporte.es',
)
VOCENTO = (
    'canarias7.es', 'diariosur.es', 'diariovasco.com', 'elcomercio.es',
    'elcorreo.com', 'eldiariomontanes.es', 'elnortedecastilla.es', 'hoy.es',
    'ideal.es', 'larioja.com', 'lasprovincias.es', 'laverdad.es',
)
GRUPO_NOTICIAS = (
    'deia.eus', 'noticiasdealava.eus', 'noticiasdegipuzkoa.eus',
    'noticiasdenavarra.com',
)

# Las secciones de lotería llevan también la cobertura del Gordo y del Niño,
# que sí es noticia: solo se quitan los resultados de los demás sorteos.
# «Bonoloto del día de Navidad» es otro sorteo; ahí «Navidad» es la fecha.
_SORTEO = (r'(?!(?!.*(?:bonoloto|euromillones|primitiva)[^/]*-dia-(?:de-)?navidad)'
           r'.*(?:navidad|nino|pedrea|gordo-(?:de-)?(?:la-)?loteria))')

_REGLAS = (
    # Grupos de cabeceras
    (PRENSA_IBERICA, (
        r'^recetas\.elperiodico\.com/',
        r'^expertoanimal\.elperiodico\.com/',
        r'^estaticos-cdn\.prensaiberica\.es/',   # PDF adjuntos
        r'/sociedad/.*(?:resultados-(?:gordo-)?primitiva|sorteo-bonoloto'
        r'|sorteo-euromillones|sorteo-gordo-primitiva|eurodreams-resultado'
        r'|cupon-(?:diario-)?once|(?:bonoloto|primitiva|once'
        r'|euromillones|loteria-nacional)[^/]*-resultado-sorteo)',
        r'/ocio/cine/[^/]+-\d+\.html$',          # fichas; las críticas llevan fecha
        r'^[^/]+/(?:esquelas|necrologiques|humor)/',
        r'/es/(?:noticias/)?shopping/',
        r'^elcorteingles\.es/',
    )),
    (VOCENTO, (
        r'^[^/]+/de-tiendas/',
        r'^[^/]+/contentfactory/',
        r'^[^/]+/suplementos/brandedcontent/',
    )),
    (GRUPO_NOTICIAS, (
        r'^[^/]+/servicios/esquelas/',
        r'^[^/]+/(?:servicios|opinion)/humor/',
        r'^[^/]+/buzz-on/',
        r'^' + _SORTEO + r'[^/]+/servicios/sorteos/',
    )),

    # Horóscopos y sorteos
    (('okdiario.com', 'elpais.com.uy', 'diariocritico.com', 'abc.es',
      'abc.com.py', 'lanacion.com.ar', 'vozpopuli.com'),
     (r'^[^/]+/horoscopos?/', r'^[^/]+/recreo/horoscopo-')),
    (('clarin.com', 'cartacapital.com.br'), (r'^[^/]+/astrologia/',)),
    (('elcorreo.com', 'lasprovincias.es'), (r'^[^/]+/sociedad/horoscopos?/',)),
    (('oglobo.globo.com',), (r'^[^/]+/cultura/horoscopo/',)),
    (('elcomercio.pe',), (r'/vida-social/horoscopo-',)),
    (('atlantico.net', 'elcomercio.es', 'elespectador.com', 'elheraldo.hn',
      'elnortedecastilla.es', 'elperiodico.com', 'hoy.es', 'prensalibre.com',
      'que.es'), (r'/horoscopo-',)),
    (('folha.uol.com.br',), (r'/astrologia/',)),
    (('elnuevoherald.com',), (r'/walter-mercado/',)),
    (('clarin.com',), (r'^' + _SORTEO + r'[^/]+/loterias-y-quinielas/',)),
    (('elcorreo.com',),
     (r'^' + _SORTEO + r'[^/]+/loteria/(?:bonoloto|primitiva|euromillones|la-once)/',)),
    (('elcomercio.es', 'lasprovincias.es', 'laverdad.es'),
     (r'^' + _SORTEO + r'[^/]+/sorteos/',)),
    (('abc.es', 'antena3.com', 'elcorreo.com', 'estadao.com.br',
      'huffingtonpost.es', 'larazon.es', 'vozpopuli.com'),
     (r'^' + _SORTEO + r'[^/]+/(?:.*/)?loterias?/.*(?:bonoloto|primitiva|euromillon'
      r'|\bonce\b|triplex|loteria-nacional|resultados-sorteos|sueldazo|resultado-da-)',)),
    (('elpais.com.uy',), (r'^[^/]+/informacion/servicios/.*(?:quiniela|5-de-oro)',)),
    (('elpais.com.uy',), (r'/numeros-ganadores-(?:de-mega-millions|del-powerball)-',)),
    (('elespectador.com',), (r'/resultados-de-loterias-y-chances',)),
    (('g1.globo.com',), (r'/loterias/.*-hoje-resultado-do-concurso-',)),
    (('infobae.com',),
     (r'/espana/.*/[^/]*(?:super-once|triplex-de-la-once|cupon-diario-de-la-once)',)),
    (('lanacion.com.ar',), (r'^' + _SORTEO + r'[^/]+/loterias/',)),

    # Compras, cupones y apuestas
    (('elindependiente.com',), (r'^[^/]+/de-tiendas/',)),
    (('larazon.es',), (r'^[^/]+/(?:compras|lr-content)/',)),
    (('xataka.com',), (r'^[^/]+/seleccion/',)),
    (('abc.es',), (r'^[^/]+/(?:favorito|contentfactory)/',)),
    (('as.com',), (r'^[^/]+/(?:showroom|branded-content)/',)),
    (('edition.cnn.com',), (r'^[^/]+/cnn-underscored/',)),
    (('mundodeportivo.com',), (r'^[^/]+/elrecomendador/',)),
    (('eleconomista.es',), (r'^[^/]+/(?:compras|branded-content)/',)),
    (('okdiario.com',), (r'^[^/]+/(?:okshopping|curiosidades)/',)),
    (('marca.com',), (r'^[^/]+/regalos-promociones/',)),
    (('nbcnews.com',), (r'^[^/]+/select/shopping/',)),
    (('muyinteresante.okdiario.com',), (r'^[^/]+/bazar/',)),
    (('revistamongolia.com',), (r'^tienda\.',)),
    (('foxnews.com',), (r'^[^/]+/(?:deals|outkick-betting)/',)),
    (('estadao.com.br',), (r'/guia-de-compras/',)),
    (('eluniversal.com.mx',), (r'^[^/]+/descubre-y-compra/',)),
    (('laopiniondezamora.es', 'lne.es'), (r'/manana-esperan-colas-kilometricas-',)),

    # Patrocinado
    (('g1.globo.com',),
     (r'/especial-publicitario/', r'/guia-de-compras/', r'/previsao-do-tempo/')),
    (('oglobo.globo.com',), (r'^[^/]+/patrocinado/',)),
    (('20minutos.es', 'theobjective.com', 'vozpopuli.com'), (r'^[^/]+/branded-content/',)),
    (('premiumtimesng.com',), (r'^[^/]+/promoted/',)),
    (('heraldo.es',), (r'^[^/]+/branded/',)),
    (('eldebate.com',), (r'^[^/]+/ed-branded/',)),
    (('elnortedecastilla.es',), (r'^[^/]+/promocionales/',)),
    (('elpais.com.uy',), (r'^[^/]+/enlaces-patrocinados/',)),
    (('elobservador.com.uy',), (r'^[^/]+/brand-studio/',)),
    (('clarin.com',), (r'^[^/]+/brandstudio/',)),
    (('elheraldo.hn',), (r'^[^/]+/brandedcontent/',)),
    (('ilmessaggero.it',), (r'^[^/]+/partner/',)),
    (('latercera.com',), (r'^[^/]+/(?:branded|publirreportajes)/',)),
    (('politico.eu',), (r'^[^/]+/sponsored-content/',)),
    (('elcomercio.pe', 'gestion.pe', 'rpp.pe'), (r'/publirreportaje/',)),

    # Lo demás que no es noticia
    (('atlantico.net',), (r'^[^/]+/vigo/esquelas-',)),
    (('pontevedraviva.com',), (r'/necroloxicas/',)),
    (('segre.com',), (r'/esqueles/',)),
    # Viñetas: sin la imagen, el titular no dice nada.
    (('berria.eus',), (r'/zaldieroa/',)),
    (('haaretz.com', 'newyorker.com'), (r'/daily-cartoon',)),
    (('larazon.es',), (r'/opinion/vineta-',)),
    # Portada del periódico en papel
    (('diaridetarragona.com',), (r'/portada-diari-',)),
    (('diariodevalladolid.es',), (r'^[^/]+/portadas/',)),
    (('elperiodico.com',), (r'/portada-periodico-',)),
    (('eluniversal.com.mx',), (r'^[^/]+/portada-impresa/',)),
    (('ituser.es',), (r'^[^/]+/portada-',)),
    (('sport.es',), (r'/portada-sport-',)),
    # Informativos locales completos, un vídeo por edición y día
    (('g1.globo.com',),
     (r'/edicao/\d{4}/\d\d/\d\d/',
      r'/playlist/videos-.*-\d{1,2}-de-(?:janeiro|fevereiro|marco|abril|maio'
      r'|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:-de-\d{4})?\.ghtml$')),
    # Fichas automáticas, cartelera y capítulos de series
    (('theofficer.es',), (r'/acciones-de-[^/]*-hoy-[^/]*-\d+-(?:hasta|a)-\d',)),
    (('rpp.pe',), (r'/cartelera-cine-en-lima-',)),
    (('elperiodico.com',), (r'/tele/yotele/.*-avance-(?:capitulo|semanal)',)),
    (('ilmessaggero.it',), (r'/schede/[^/]*_anticipazioni_(?:\d|settimana)',)),
    (('observador.pt',), (r'^[^/]+/programas/noticiario/',)),   # boletín de cada hora
    (('newyorker.com',), (r'^[^/]+/puzzles-and-games-dept/',)),
    (('estadao.com.br',), (r'^[^/]+/jogos/',)),
    (('expresso.pt',), (r'/jogos/palavras-cruzadas/',)),
    (('elcomercio.pe',), (r'/reto-matematico-',)),
    (('elnacional.cat',), (r'/sudoku-\d',)),
    (('rtve.es',), (r'^[^/]+/rtve/',)),                         # promoción propia
    (('lasexta.com',), (r'^[^/]+/programas/(?:arusitys|zapeando)/',)),
)


def _por_dominio():
    patrones = {}
    for dominios, rutas in _REGLAS:
        for d in dominios:
            patrones.setdefault(d, []).extend(rutas)
    return {d: re.compile('|'.join(rutas)) for d, rutas in patrones.items()}


DESCARTES = _por_dominio()


def es_descarte(dominio, enlace):
    """¿Va este enlace a una sección que no recogemos de este medio?"""
    patron = DESCARTES.get(dominio)
    if patron is None:
        return False
    try:
        partes = urlsplit(enlace)
    except ValueError:   # enlace roto: que no se lleve por delante los demás
        return False
    return bool(patron.search(partes.netloc.lower().removeprefix('www.') + partes.path))
