"""Regresiones de extracción y alternativas, sin red ni escrituras de datos."""
import contextlib
import io
import tempfile
import unittest
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

from bs4 import BeautifulSoup

import recolector
from cosecha import catalogo, config, descartes, fechas, fuentes, texto
from medios import google_news_url, todos_los_medios

MEDIO = {'d': 'ejemplo.test', 'n': 'Ejemplo', 'grupo': 'Pruebas',
         'fuentes': [('rss', 'https://ejemplo.test/feed'), ('scrape',), ('gn',)]}
TITULO = 'El municipio aprueba un nuevo presupuesto para el próximo año'


def respuesta(contenido=b'', **extras):
    return SimpleNamespace(status_code=200, content=contenido,
                           text=contenido.decode(), url='https://ejemplo.test/',
                           headers={'content-type': 'text/html'}, **extras)


def items(n):
    return [{'titular': f'{TITULO} {i}', 'enlace': f'https://ejemplo.test/{i}',
             'fecha_pub': ''} for i in range(n)]


class Descartes(unittest.TestCase):
    def test_los_medios_de_las_reglas_estan_en_el_catalogo(self):
        self.assertEqual(set(descartes.DESCARTES) - {m['d'] for m in todos_los_medios()}, set())

    def test_quita_la_seccion_y_deja_la_noticia_parecida(self):
        # (medio, enlace que se quita, enlace parecido que se queda).
        for medio, fuera, dentro in (
            ('lne.es', 'https://recetas.elperiodico.com/flan-de-turron/',
             'https://www.lne.es/gastronomia/2026/12/30/flan-turron-137.html'),
            ('lne.es', 'https://www.lne.es/sociedad/2026/12/24/resultados-primitiva-jueves-24-137.html',
             'https://www.lne.es/sociedad/2026/12/24/primitiva-deja-premio-64-000-euros-137.html'),
            ('informacion.es', 'https://www.informacion.es/ocio/cine/intocable-4512.html',
             'https://www.informacion.es/ocio/cine/2026/12/24/critica-intocable-137.html'),
            ('elcorreo.com', 'https://www.elcorreo.com/loteria/bonoloto/comprobar-bonoloto-hoy-nt.html',
             'https://www.elcorreo.com/loteria/navidad/gordo-desata-locura-aranda-duero-nt.html'),
            ('laverdad.es', 'https://www.laverdad.es/sorteos/once/cupon-once-jueves-nt.html',
             'https://www.laverdad.es/sorteos/loteria-nacional/loteria-nino-2027-nt.html'),
            ('okdiario.com', 'https://okdiario.com/curiosidades/teoria-mafalda-amistades-1',
             'https://okdiario.com/economia/cotizacion-extra-seguridad-social-1'),
            ('rtve.es', 'https://www.rtve.es/rtve/20261229/hitster-despide-ano/17377495.shtml',
             'https://www.rtve.es/noticias/20261229/audiencia-rtve/17377496.shtml'),
            ('lasexta.com', 'https://www.lasexta.com/programas/zapeando/vestido-campanadas_1.html',
             'https://www.lasexta.com/programas/al-rojo-vivo/borrell-carga-trump-cuba_1.html'),
            ('g1.globo.com', 'https://g1.globo.com/pa/para/playlist/videos-jl2-de-sexta-feira-25-de-dezembro-de-2026.ghtml',
             'https://g1.globo.com/ro/rondonia/playlist/confira-as-noticias-que-marcaram-rondonia-em-2026.ghtml'),
            ('g1.globo.com', 'https://g1.globo.com/al/alagoas/edicao/2026/12/10/ab1-de-quinta-feira-10-de-dezembro.ghtml',
             'https://g1.globo.com/ac/acre/playlist/videos-assista-a-retrospectiva-2026-do-acre.ghtml'),
            ('g1.globo.com', 'https://g1.globo.com/to/tocantins/playlist/videos-jornal-do-campo-deste-domingo-13-de-dezembro.ghtml',
             'https://g1.globo.com/mundo/noticia/2026/12/30/video-aviao-militar-ultrapassa-pista.ghtml'),
            ('lasprovincias.es', 'https://www.lasprovincias.es/sorteos/euromillones/euromillones-viernes-dia-navidad-entrega-53-nt.html',
             'https://www.lasprovincias.es/sorteos/loteria-navidad/premios-loteria-navidad-valencia-nt.html'),
            ('lasprovincias.es', 'https://www.lasprovincias.es/sorteos/la-bonoloto/bonoloto-viernes-dia-de-navidad-nt.html',
             'https://www.lasprovincias.es/sorteos/loteria-nacional/premios-loteria-dia-de-navidad-nt.html'),
            ('g1.globo.com', 'https://g1.globo.com/pa/para/playlist/videos-jl2-de-terca-feira-1-de-dezembro-de-2026.ghtml',
             'https://g1.globo.com/pa/para/playlist/videos-incendio-deixa-10-de-feridos.ghtml'),
            ('theofficer.es', 'https://theofficer.es/acciones-de-acs-hoy-ganan-un-069-hasta-8810-euros/',
             'https://theofficer.es/acciones-de-acs-se-disparan-tras-su-contrato/'),
            ('lanacion.com.ar', 'https://www.lanacion.com.ar/loterias/resultados-del-quini-6-nid1/',
             'https://www.lanacion.com.ar/loterias/que-numero-salio-en-el-gordo-de-navidad-nid1/'),
            ('lne.es', 'https://www.lne.es/sociedad/2026/12/29/eurojackpot-once-resultado-sorteo-martes-1.html',
             'https://www.lne.es/sociedad/2026/12/29/resultado-sorteo-viviendas-protegidas-1.html'),
            ('g1.globo.com', 'https://g1.globo.com/sp/previsao-do-tempo/noticia/mutum.ghtml',
             'https://g1.globo.com/sp/noticia/2026/12/29/temporal-em-sao-paulo.ghtml'),
        ):
            with self.subTest(fuera=fuera):
                self.assertTrue(descartes.es_descarte(medio, fuera))
                self.assertFalse(descartes.es_descarte(medio, dentro))

    def test_la_copia_de_un_medio_retirado_conserva_un_nombre(self):
        noticia = {'dominio': 'larazon.es', 'medio': 'La Razón', 'alt': [{'d': 'retirado.test'}]}
        self.assertEqual(catalogo._tabla_medios_slice([noticia])['retirado.test']['n'], 'retirado.test')

    def test_cada_regla_es_solo_de_sus_medios(self):
        self.assertFalse(descartes.es_descarte('ejemplo.test', 'https://ejemplo.test/compras/oferta-1'))
        self.assertFalse(descartes.es_descarte('larazon.es', 'https://news.google.com/rss/articles/compras'))


class Extraccion(unittest.TestCase):
    def setUp(self):
        # Cualquier petición que no esté simulada debe fallar inmediatamente.
        self.red = patch.object(fuentes.SESSION, 'get', side_effect=AssertionError('Red no permitida'))
        self.red.start()
        self.addCleanup(self.red.stop)

    def test_rss_y_atom_conservan_titulo_enlace_y_instante(self):
        for xml in (
            f'<rss><channel><item><title>{TITULO}</title><link>https://ejemplo.test/a</link>'
            '<pubDate>Tue, 20 Oct 2026 10:00:00 GMT</pubDate></item></channel></rss>',
            f'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>{TITULO}</title>'
            '<link href="https://ejemplo.test/a"/><updated>2026-10-20T10:00:00Z</updated></entry></feed>',
        ):
            with self.subTest(xml=xml[:20]):
                extraidos = fuentes._parse_feed(xml.encode())
                self.assertEqual(len(extraidos), 1)
                self.assertEqual(extraidos[0]['titular'], TITULO)
                self.assertEqual(extraidos[0]['enlace'], 'https://ejemplo.test/a')
                self.assertEqual(datetime.fromisoformat(extraidos[0]['fecha_pub']).timestamp(),
                                 datetime.fromisoformat('2026-10-20T10:00:00+00:00').timestamp())

    def _hora_leida(self, medio, fuente, contenido):
        with patch.object(fuentes.SESSION, 'get', return_value=respuesta(contenido.encode())):
            return fuentes._probar_fuente(medio, fuente)[0][0]['fecha_pub']

    def test_la_zona_del_catalogo_manda_sobre_la_que_declara_el_feed(self):
        # (hora del feed, zona del medio, hora de Madrid que da el artículo).
        for escrita, zona, esperada in (
            ('Tue, 29 Dec 2026 13:51:32 +0100', 'Atlantic/Canary', '2026-12-29T14:51:32+01:00'),
            ('Tue, 29 Dec 2026 09:42:24 +0100', 'UTC', '2026-12-29T10:42:24+01:00'),
            ('Fri, 23 Oct 2026 09:42:24 +0200', 'UTC', '2026-10-23T11:42:24+02:00'),
            ('2026-12-31T06:21:00Z', 'Atlantic/Azores', '2026-12-31T08:21:00+01:00'),
            ('2026-10-23T06:21:00Z', 'Atlantic/Azores', '2026-10-23T08:21:00+02:00'),
            ('Wed, 30 Dec 2026 18:40:00 +0200', 'Europe/Madrid', '2026-12-30T18:40:00+01:00'),
            ('Wed, 30 Dec 2026 12:28:24 CET', 'Europe/Madrid', '2026-12-30T12:28:24+01:00'),
            ('2026-12-30 13:25:00', 'Europe/Madrid', '2026-12-30T13:25:00+01:00'),
        ):
            with self.subTest(escrita=escrita, zona=zona):
                xml = (f'<rss><channel><item><title>{TITULO}</title><link>https://ejemplo.test/a</link>'
                       f'<pubDate>{escrita}</pubDate></item></channel></rss>')
                self.assertEqual(self._hora_leida({**MEDIO, 'zonas': {'rss': zona}},
                                                  ('rss', 'https://ejemplo.test/feed'), xml), esperada)

    def test_la_zona_es_de_un_tipo_de_fuente_y_no_pasa_a_la_siguiente(self):
        html = (f'<article><h2><a href="/noticias/un-nuevo-presupuesto-municipal-123">{TITULO}</a></h2>'
                '<time datetime="2026-12-30 23:59">x</time></article>')
        mexico = {**MEDIO, 'zonas': {'scrape': 'America/Mexico_City'}}
        self.assertEqual(self._hora_leida(mexico, ('scrape',), html), '2026-12-31T06:59:00+01:00')
        # Fuera de la lectura no queda nada puesto, tampoco si falla.
        self.assertEqual(fechas._rss_date_to_iso('2026-12-30 23:59'), '2026-12-31T00:59:00+01:00')
        with patch.object(fuentes, '_scrape', side_effect=ValueError), self.assertRaises(ValueError):
            fuentes._probar_fuente(mexico, ('scrape',))
        self.assertEqual(fechas._rss_date_to_iso('2026-12-30 23:59'), '2026-12-31T00:59:00+01:00')
        self.assertEqual(self._hora_leida({**MEDIO, 'zonas': {'rss': 'America/Mexico_City'}}, ('scrape',), html),
                         '2026-12-31T00:59:00+01:00')
        self.assertEqual(self._hora_leida(MEDIO, ('scrape',), html), '2026-12-31T00:59:00+01:00')

    def test_feed_recupera_xml_si_feedparser_no_extrae(self):
        xml = f'<rss><channel><item><title>{TITULO}</title><link>https://ejemplo.test/a</link></item></channel></rss>'
        with patch.object(fuentes.feedparser, 'parse', return_value=SimpleNamespace(entries=[])):
            self.assertEqual(fuentes._parse_feed(xml.encode())[0]['titular'], TITULO)

    def test_feed_con_solo_el_dia_no_inventa_hora(self):
        xml = (f'<rss><channel><item><title>{TITULO}</title><link>https://ejemplo.test/a</link>'
               '<pubDate>2026-10-23</pubDate></item></channel></rss>')
        item = fuentes._parse_feed(xml.encode())[0]
        self.assertEqual((item['fecha_pub'], item['dia_pub']), ('', '2026-10-23'))
        sitemap = (b'<urlset xmlns:n="http://www.google.com/schemas/sitemap-news/0.9">'
                   b'<url><loc>https://ejemplo.test/b</loc><n:news><n:title>' + TITULO.encode()
                   + b'</n:title><n:publication_date>2026-10-22</n:publication_date>'
                   b'</n:news></url></urlset>')
        item = fuentes._parse_news_sitemap(sitemap)[0]
        self.assertEqual((item['fecha_pub'], item['dia_pub']), ('', '2026-10-22'))

    def test_time_con_solo_el_dia_y_la_hora_en_un_atributo(self):
        # publico.es: el texto dice el día; la hora va en data-timestamp.
        tarjeta = BeautifulSoup(
            '<article><p><time data-timestamp="1792844175"><a href="/a">24/10/2026</a>'
            '</time></p><h2><a href="/a">Titular</a></h2></article>', 'lxml')
        self.assertEqual(fechas._extract_item_date(tarjeta.h2), '2026-10-24T14:16:15+02:00')
        solo_dia = BeautifulSoup(
            '<article><time>24/10/2026</time><h2><a href="/a">Titular</a></h2></article>', 'lxml')
        self.assertEqual(fechas._extract_item_date(solo_dia.h2), '2026-10-24')

    def test_dias_localizados_y_con_zona_no_inventan_hora(self):
        # <time> de 2Playbook y pubDate de Galicia Digital.
        for raw, dia in (('6 de octubre de 2026', '2026-10-06'),
                         ('24 octubre, 2026', '2026-10-24'),
                         ('2026-10-23 +0200', '2026-10-23')):
            with self.subTest(raw=raw):
                xml = (f'<rss><channel><item><title>{TITULO}</title>'
                       f'<link>https://ejemplo.test/a</link><pubDate>{raw}</pubDate>'
                       '</item></channel></rss>')
                it = fuentes._parse_feed(xml.encode())[0]
                self.assertEqual((it['fecha_pub'], it['dia_pub']), ('', dia))
                tarjeta = BeautifulSoup(
                    f'<article><time>{raw}</time><h2><a href="/a">{TITULO}</a>'
                    '</h2></article>', 'lxml')
                self.assertEqual(fechas._extract_item_date(tarjeta.h2), dia)

    def test_encabezado_dentro_del_enlace_sin_texto_ni_fecha_de_otra_tarjeta(self):
        # SINC y El Heraldo usan <a><h2>; el resumen queda fuera del titular.
        html = (f'<div><article><a href="/noticia-del-presupuesto-municipal">'
                f'<h2>{TITULO}</h2><p>Texto del resumen</p></a></article>'
                '<article><time datetime="2026-10-23T09:00:00Z"></time>'
                f'<h2><a href="/otra-noticia-del-municipio">{TITULO} dos</a>'
                '</h2></article></div>')
        with patch.object(fuentes.SESSION, 'get', return_value=respuesta(html.encode())):
            extraidos, estado = fuentes._scrape(MEDIO)
        self.assertEqual(estado, 'ok')
        self.assertEqual(len(extraidos), 2)
        self.assertEqual(extraidos[0]['fecha_pub'], '2026-10-23T11:00:00+02:00')
        sin_fecha = next(it for it in extraidos if not it['fecha_pub'])
        self.assertEqual(sin_fecha['titular'], TITULO)
        self.assertEqual(sin_fecha['enlace'],
                         'https://ejemplo.test/noticia-del-presupuesto-municipal')

    def test_feed_xml_prefiere_publicacion_a_actualizacion(self):
        xml = (f'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>{TITULO}</title>'
               '<link href="https://ejemplo.test/a"/><updated>2026-10-21T18:00:00Z</updated>'
               '<published>2026-10-20T10:00:00Z</published></entry></feed>')
        with patch.object(fuentes.feedparser, 'parse', return_value=SimpleNamespace(entries=[])):
            fecha = fuentes._parse_feed(xml.encode())[0]['fecha_pub']
        self.assertEqual(datetime.fromisoformat(fecha).timestamp(),
                         datetime.fromisoformat('2026-10-20T10:00:00+00:00').timestamp())

    def test_titulares_con_etiquetas_inline_en_rss_y_sitemap(self):
        rss = (b'<rss><channel><item><title>Un \xc2\xab&lt;span lang="gl"&gt;'
               b'grup\xc3\xbasculo de radicais&lt;/span&gt;\xc2\xbb herido</title>'
               b'<link>https://ejemplo.test/a</link></item></channel></rss>')
        sitemap = (b'<urlset xmlns:n="http://www.google.com/schemas/sitemap-news/0.9">'
                   b'<url><loc>https://ejemplo.test/b</loc><n:news><n:title>'
                   b'O esp\xc3\xadrito do &lt;em&gt;Desassossego&lt;/em&gt; de Pessoa'
                   b'</n:title></n:news></url></urlset>')
        self.assertEqual(fuentes._parse_feed(rss)[0]['titular'],
                         'Un «grupúsculo de radicais» herido')
        self.assertEqual(fuentes._parse_news_sitemap(sitemap)[0]['titular'],
                         'O espírito do Desassossego de Pessoa')
        self.assertEqual(texto._limpiar_cdata('3 &lt; 5 &amp; 8 &gt; 6'),
                         '3 < 5 & 8 > 6')

    def test_html_de_bloqueo_no_es_feed(self):
        self.assertEqual(fuentes._parse_feed(b'<html><title>Access denied</title></html>'), [])

    def test_sitemap_indice_elige_news_y_ordena_noticias(self):
        indice = b'<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://ejemplo.test/pages.xml</loc></sitemap><sitemap><loc>https://ejemplo.test/news.xml</loc></sitemap></sitemapindex>'
        noticias = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:n="http://www.google.com/schemas/sitemap-news/0.9">'
        for dia in ('19', '20'):
            noticias += f'<url><loc>https://ejemplo.test/{dia}</loc><n:news><n:title>{TITULO}</n:title><n:publication_date>2026-10-{dia}T10:00:00Z</n:publication_date></n:news></url>'
        noticias += '</urlset>'
        with patch.object(fuentes.SESSION, 'get', side_effect=[respuesta(indice), respuesta(noticias.encode())]) as get:
            extraidos, estado = fuentes._news_sitemap(MEDIO, 'https://ejemplo.test/sitemap.xml')
        self.assertEqual(estado, 'ok')
        self.assertEqual(get.call_args.args[0], 'https://ejemplo.test/news.xml')
        self.assertEqual([it['enlace'] for it in extraidos], ['https://ejemplo.test/20', 'https://ejemplo.test/19'])

    def test_scrape_deduplica_filtra_otro_dominio_y_completa_fecha_jsonld(self):
        url = 'https://ejemplo.test/nuevo-presupuesto-del-municipio'
        html = f'''<h2><a href="/nuevo-presupuesto-del-municipio">{TITULO}</a></h2>
        <a href="/nuevo-presupuesto-del-municipio">{TITULO}</a>
        <h2><a href="https://otro.test/noticia">{TITULO}</a></h2>
        <h2><a href="/contacto">Contacta con nuestra redacción</a></h2>
        <script type="application/ld+json">{{"@graph":[{{"@type":"NewsArticle","url":"{url}","datePublished":"2026-10-20T10:00:00Z"}}]}}</script>'''
        with patch.object(fuentes.SESSION, 'get', return_value=respuesta(html.encode())):
            extraidos, estado = fuentes._scrape(MEDIO)
        self.assertEqual(estado, 'ok')
        self.assertEqual(len(extraidos), 1)
        self.assertEqual(extraidos[0]['enlace'], url)
        self.assertEqual(extraidos[0]['fecha_pub'], '2026-10-20T12:00:00+02:00')

    def test_wp_prefiere_fecha_gmt_tambien_en_invierno(self):
        r = respuesta()
        r.json = lambda: [{'title': {'rendered': 'Presupuesto &amp; cuentas'},
                           'link': 'https://ejemplo.test/a', 'date': '2026-01-20T11:00:00',
                           'date_gmt': '2026-01-20T10:00:00'}]
        with patch.object(fuentes.SESSION, 'get', return_value=r):
            extraidos, estado = fuentes._wp_api(MEDIO)
        self.assertEqual(estado, 'ok')
        self.assertEqual(extraidos[0]['titular'], 'Presupuesto & cuentas')
        self.assertEqual(extraidos[0]['fecha_pub'], '2026-01-20T11:00:00+01:00')

    def test_google_news_busca_en_el_dominio_o_en_una_seccion(self):
        self.assertIn('q=site%3Aejemplo.test+presupuesto&', google_news_url('ejemplo.test', 'es', 'presupuesto'))
        self.assertIn('q=site%3Aejemplo.test%2Fnews&', google_news_url('ejemplo.test', 'es', 'site:ejemplo.test/news'))

    def test_google_news_descarta_ajenos_y_antiguos(self):
        reciente = datetime.now(config.TZ_MADRID).isoformat()
        base = items(1)[0]
        candidatos = [{**base, 'fecha_pub': reciente, 'source_url': 'https://ejemplo.test'},
                      {**base, 'fecha_pub': reciente, 'source_url': 'https://otroejemplo.test'},
                      {**base, 'fecha_pub': '2000-01-01T00:00:00Z', 'source_url': 'https://ejemplo.test'}]
        with patch.object(fuentes.SESSION, 'get', return_value=respuesta()), patch.object(fuentes, '_parse_gn_feed', return_value=candidatos):
            extraidos, estado = fuentes._google_news(MEDIO)
        self.assertEqual(estado, 'ok')
        self.assertEqual(extraidos, candidatos[:1])

    def test_fallo_http_o_timeout_queda_en_estado(self):
        for respuesta_o_error, esperado in ((SimpleNamespace(status_code=403), 'HTTP 403'),
                                            (TimeoutError('sin respuesta'), 'TimeoutError')):
            with self.subTest(estado=esperado):
                with patch.object(fuentes.SESSION, 'get', side_effect=[respuesta_o_error]):
                    self.assertEqual(fuentes._rss(MEDIO, 'https://ejemplo.test/feed'), (None, esperado))

    def test_relay_codifica_url_completa(self):
        url = 'https://ejemplo.test/feed?a=1&b=2'
        with patch.object(fuentes.SESSION, 'get', return_value=SimpleNamespace(status_code=403)) as get:
            fuentes._probar_fuente(MEDIO, ('rss', url, 'relay'))
        self.assertEqual(get.call_args.args[0], config.DENO_RELAY_BASE + fuentes.quote(url, safe=''))

    def test_relay_es_firma_la_url_y_no_se_usa_sin_configurar(self):
        fuente = ('rss', 'https://ejemplo.test/feed?a=1&b=2', 'relay-es')
        with patch.object(fuentes.SESSION, 'get', return_value=SimpleNamespace(status_code=403)) as get:
            with patch.multiple(fuentes, RELAY_ES_URL='', RELAY_ES_CLAVE=''):
                self.assertEqual(fuentes._probar_fuente(MEDIO, fuente), (None, 'sin relay-es'))
            get.assert_not_called()
            with patch.multiple(fuentes, RELAY_ES_URL='https://relay.test', RELAY_ES_CLAVE='clave-de-prueba'), \
                    patch.object(fuentes.time, 'time', return_value=1800000000):
                self.assertEqual(fuentes._probar_fuente(MEDIO, fuente), (None, 'HTTP 403'))
        self.assertEqual(get.call_args.args[0], 'https://relay.test/?u=' + fuentes.quote(fuente[1], safe=''))
        # La misma firma que comprueba tests/workers/relay-es.test.mjs.
        self.assertEqual(get.call_args.kwargs['headers'], {'x-ts': '1800000000', 'x-firma': 'cfc5b5f79a97dd3a2c3ae035272d3a6fe79c57acdee966452d85e6c38a5663f9'})

    def test_fallback_tras_fallo_y_pocos_hasta_fuente_suficiente(self):
        with patch.object(fuentes, '_probar_fuente', side_effect=[(None, 'HTTP 403'), (items(2), 'ok'), (items(5), 'ok')]) as probar:
            _, noticias, fuente, intentos = fuentes.obtener_titulares(MEDIO)
        self.assertEqual(probar.call_count, 3)
        self.assertEqual(len(noticias), 5)
        self.assertEqual(fuente, 'Google News')
        self.assertEqual(intentos, 'RSS:HTTP 403 > Scraping:2 > Google News:ok')

    def test_no_consulta_alternativas_si_primera_es_suficiente(self):
        with patch.object(fuentes, '_probar_fuente', return_value=(items(5), 'ok')) as probar:
            self.assertEqual(fuentes.obtener_titulares(MEDIO)[2], 'RSS')
        self.assertEqual(probar.call_count, 1)

    def test_si_todas_son_escasas_conserva_la_mayor(self):
        with patch.object(fuentes, '_probar_fuente', side_effect=[(items(2), 'ok'), (items(3), 'ok'), (None, 'vacío')]):
            _, noticias, fuente, _ = fuentes.obtener_titulares(MEDIO)
        self.assertEqual(len(noticias), 3)
        self.assertEqual(fuente, 'Scraping')

    def test_las_secciones_descartadas_no_cambian_la_fuente_elegida(self):
        medio = {**MEDIO, 'd': 'larazon.es'}
        entradas = [{**i, 'enlace': f'https://www.larazon.es/{s}/pieza-{n}.html?utm=1'}
                    for n, (i, s) in enumerate(zip(items(5), ['compras'] * 4 + ['economia']))]
        with patch.object(fuentes, '_probar_fuente', return_value=(entradas, 'ok')) as probar:
            _, noticias, fuente, intentos = fuentes.obtener_titulares(medio)
        self.assertEqual([n['enlace'] for n in noticias], [entradas[4]['enlace']])
        self.assertEqual((fuente, intentos, probar.call_count), ('RSS', 'RSS:ok', 1))

    def test_una_pasada_solo_de_descartes_no_es_un_fallo_de_la_fuente(self):
        # El recolector da por buena la pasada si hay fuente, aunque no haya noticias.
        entradas = [{**i, 'enlace': f'https://www.larazon.es/compras/{n}'} for n, i in enumerate(items(5))]
        with patch.object(fuentes, '_probar_fuente', return_value=(entradas, 'ok')):
            _, noticias, fuente, _, _, error, _ = fuentes._timed_obtener({**MEDIO, 'd': 'larazon.es'})
        self.assertEqual((noticias, fuente, error), ([], 'RSS', ''))

    def test_el_recolector_anota_como_buena_la_pasada_solo_de_descartes(self):
        medios = [{**MEDIO, 'd': d} for d in ('filtrado.test', 'caido.test')]
        pasadas = {'filtrado.test': (medios[0], [], 'RSS', 0, 5, '', 'RSS:ok'),
                   'caido.test': (medios[1], [], '', 0, 5, '', 'RSS:HTTP 403')}
        antes = '2026-01-01T00:00:00+01:00'
        previo = {'noticias': [], 'generado': antes,
                  'ultimo_exito_por_medio': {'filtrado.test': antes, 'caido.test': antes}}
        with tempfile.TemporaryDirectory() as tmp, \
                patch.multiple(config, DATOS_DIR=tmp, INVENTARIO_PATH=tmp + '/inventario.json', GRUPOS_INCLUIDOS=None), \
                patch.object(recolector, 'todos_los_medios', return_value=medios), \
                patch.object(fuentes, '_timed_obtener', side_effect=lambda m: pasadas[m['d']]), \
                patch.object(recolector.historico, 'cargar_historico_payload', return_value=previo), \
                patch.object(recolector.historico, 'guardar_state') as estado, \
                patch.object(recolector, 'publicacion', _FICHEROS_ESCRITOS=set()), \
                patch.object(recolector, 'r2', **{'subir_a_r2.return_value': (0, 0, 0)}), \
                patch.object(recolector, 'turso') as turso, \
                patch.object(recolector, 'generar_html'), \
                contextlib.redirect_stdout(io.StringIO()) as salida:
            recolector.main()
        filas = {r['dominio']: r for r in turso._turso_setup_runs.call_args.args[0]}
        self.assertEqual((filas['filtrado.test']['ok'], filas['filtrado.test']['n_items']), (True, 0))
        self.assertFalse(filas['caido.test']['ok'])
        marcas = estado.call_args.args[1]
        self.assertGreater(marcas['filtrado.test'], antes)
        self.assertEqual(marcas['caido.test'], antes)
        self.assertRegex(salida.getvalue(), r'RSS: +1 medios')

    def test_un_enlace_roto_no_se_lleva_los_demas(self):
        entradas = items(5)
        entradas[2]['enlace'] = 'https://[roto/compras/oferta'
        with patch.object(fuentes, '_probar_fuente', return_value=(entradas, 'ok')):
            noticias = fuentes._timed_obtener({**MEDIO, 'd': 'larazon.es'})[1]
        self.assertEqual(len(noticias), 5)

    def test_todas_fallidas_no_inventa_noticias(self):
        with patch.object(fuentes, '_probar_fuente', return_value=(None, 'vacío')):
            _, noticias, fuente, intentos = fuentes.obtener_titulares(MEDIO)
        self.assertEqual(noticias, [])
        self.assertIsNone(fuente)
        self.assertEqual(intentos, 'RSS:vacío > Scraping:vacío > Google News:vacío')
