"""Fechas y noticias de tarjetas concretas, sin herencias entre artículos."""
import json
import unittest
from unittest.mock import patch

from cosecha import config, fechas, fuentes, texto
from test_recolector import TITULO, respuesta


class Tarjetas(unittest.TestCase):
    def extraer(self, dominio, html):
        with patch.object(fuentes.SESSION, 'get', return_value=respuesta(html.encode())):
            items, estado = fuentes._scrape({'d': dominio, 'n': dominio})
        self.assertEqual(estado, 'ok')
        return {i['enlace']: i for i in items}

    def test_crtvg_asocia_titulo_enlace_y_dia_y_excluye_navegacion(self):
        html = f'''<p>01/01/2000</p>
        <a href="/portal-transparencia-institucional">Portal de transparencia institucional</a>
        <div class="journal-content-article" data-analytics-asset-title="{TITULO}">
          <div><p>24/10/2026</p><p>Resumen de la noticia</p></div>
          <div><a href="/-/nova-emisi%C3%B3n-da-television">Ver noticia</a></div>
        </div>
        <div class="journal-content-article" data-analytics-asset-title="{TITULO} dos">
          <p>23/10/2026</p><a href="/-/segunda-noticia-da-television">Ver noticia</a>
        </div>
        <div class="journal-content-article" data-analytics-asset-title="{TITULO} tres">
          <a href="/-/tercera-noticia-sin-dia">Ver noticia</a>
        </div>'''
        items = self.extraer('crtvg.gal', html)
        self.assertEqual(len(items), 3)
        a = items['https://crtvg.gal/-/nova-emisi%C3%B3n-da-television']
        self.assertEqual((a['titular'], a['fecha_pub'], a['dia_pub']),
                         (TITULO, '', '2026-10-24'))
        self.assertEqual(items['https://crtvg.gal/-/segunda-noticia-da-television']['dia_pub'],
                         '2026-10-23')
        self.assertEqual(items['https://crtvg.gal/-/tercera-noticia-sin-dia']['dia_pub'], '')

    def test_un_enlace_mal_escrito_no_se_lleva_los_demas_de_la_portada(self):
        casos = (
            ('ejemplo.test', '/noticia-buena-del-dia', '<a href="{}">{}</a>'),
            ('ejemplo.test', '/buena', '<h2><a href="{}">{}</a></h2>'),
            ('xinhuanet.com', '/20261024/abc123/c.html', '<a href="{}">{}</a>'),
            ('elviejotopo.com', '/topoexpress/buena',
             '<header class="article-header"><h4><a href="{}">{}</a></h4></header>'),
        )
        for dominio, buena, plantilla in casos:
            for roto in ('https://[enlace]/noticia-rota-del-dia', '//[enlace/noticia-rota-del-dia'):
                with self.subTest(dominio=dominio, buena=buena, roto=roto):
                    html = plantilla.format(roto, TITULO) + plantilla.format(buena, TITULO)
                    self.assertEqual(list(self.extraer(dominio, html)), [f'https://{dominio}{buena}'])

    def fechadas(self, dominio, html):
        with patch.object(fuentes.SESSION, 'get', return_value=respuesta(html.encode())):
            items, _ = fuentes._probar_fuente({'d': dominio, 'n': dominio},
                                              ('scrape', f'https://{dominio}/novas', 'fechadas'))
        return {i['enlace'].rsplit('/', 1)[-1]: (i['titular'], i['fecha_pub'], i['dia_pub']) for i in items or []}

    def test_fechadas_solo_admite_enlaces_con_su_propio_dia(self):
        html = f'''<nav><a href="/menu">Normas, plans e estratexias</a></nav>
        <ul><li><span>30 de decembro de 2025</span><a href="/n/a">{TITULO} ata o 30 de xuño de 2027</a></li>
        <li><a href="/n/b"><h3>{TITULO} dos</h3><p>Resumo</p></a><p>12/11/2025</p></li>
        <li><time datetime="2025-10-02T09:00:00">hai tempo</time><a href="/n/c">{TITULO} tres</a></li>
        <li><a href="/n/d">{TITULO} sen día propio</a></li>
        <li><span>1 xan. 2199</span><a href="/n/e">{TITULO} dun acto futuro</a></li>
        </ul>'''
        self.assertEqual(self.fechadas('concello.gal', html), {
            'a': (f'{TITULO} ata o 30 de xuño de 2027', '', '2025-12-30'),
            'b': (f'{TITULO} dos', '', '2025-11-12'),
            'c': (f'{TITULO} tres', '', '2025-10-02')})

    def test_fechadas_no_toma_el_dia_de_un_contenedor_con_varias_noticias(self):
        html = f'''<div>30/12/2025 <a href="/n/a">{TITULO}</a><a href="/n/b">{TITULO} dos</a></div>'''
        self.assertEqual(self.fechadas('concello.gal', html), {})
        # Tampoco si la otra tiene un titular demasiado corto para entrar.
        html = f'<div>30/12/2025 <a href="/n/a">Pleno municipal</a><a href="/n/b">{TITULO}</a></div>'
        self.assertEqual(self.fechadas('concello.gal', html), {})

    def test_fechadas_no_confunde_el_dia_de_un_acto_con_el_de_publicacion(self):
        largo = 'O concello lembra que o prazo de inscrición quedou aberto o 03/02/2025 na sede electrónica.'
        html = f'''<li><span>30/12/2025</span><a href="/n/a">15/01/2199 {TITULO}</a></li>
        <li><a href="/n/b"><h3>{TITULO} dos</h3><p>O acto será o 15/01/2199</p></a><i>29/12/2025</i></li>
        <li><a href="/n/c"><h3>{TITULO} tres</h3><p>{largo}</p></a><i>28/12/2025</i></li>'''
        html += f'''<li><a href="/n/d">{TITULO} catro</a><i>15/01/2199 | 27/12/2025</i></li>
        <li><h3><a href="/n/e">{TITULO} <b>Balance do 12/03/2025</b></a></h3><i>26/12/2025</i></li>
        <li><h3><a href="/n/f">{TITULO} do <time datetime="2025-03-12">12 de marzo</time></a></h3><i>25/12/2025</i></li>
        <li><a href="/n/g">{TITULO} sete</a><a href="/n/g#comentarios">Comentarios</a><i>24/12/2025</i></li>'''
        self.assertEqual({k: v[2] for k, v in self.fechadas('concello.gal', html).items()},
                         {k: f'2025-12-{d}' for k, d in zip('abcdefg', range(30, 23, -1))})

    def test_fechadas_no_toma_la_seccion_por_noticia(self):
        html = f'''<li><p><a href="/temas/accion">Acción social e igualdad</a> | 30 de diciembre de 2025</p>
        <a href="/w/a">{TITULO}</a></li>'''
        self.assertEqual(self.fechadas('junta.es', html), {'a': (TITULO, '', '2025-12-30')})

    def test_fechadas_encuentra_el_dia_en_la_segunda_aparicion(self):
        html = f'''<div><a href="/n/a">{TITULO}</a></div><p><a href="/x/z">{TITULO} fixo</a></p>
        <ul><li>30/12/2025 <a href="/n/a">{TITULO}</a></li></ul>'''
        self.assertEqual({k: v[2] for k, v in self.fechadas('concello.gal', html).items()}, {'a': '2025-12-30'})

    def test_dia_en_texto_en_gallego_catalan_y_abreviado(self):
        for texto, dia in {'Publicado o 3 de xaneiro de 2026': '2026-01-03', '4 xuñ. 2026': '2026-06-04',
                           '5 de xullo de 2026': '2026-07-05', "2 d'octubre de 2026": '2026-10-02',
                           '28 des. 2026': '2026-12-28', '21 Dec, 2026': '2026-12-21',
                           '29  de  diciembre  de  2026': '2026-12-29', 'Temporada 2026-27': '',
                           '31/02/2026': '', '10 novidades de 2026': '', '12 de marzoide de 2026': '',
                           '12/03-2026': '', '1 de setembro de 2026': '2026-09-01'}.items():
            with self.subTest(texto=texto):
                self.assertEqual(fechas._dia_en_texto(texto), dia)

    def test_feeds_con_fecha_enganosa(self):
        def leer(dominio, *raws):
            xml = '<rss version="2.0"><channel>' + ''.join(
                f'<item><title>{TITULO} {i}</title><link>https://{dominio}/{i}</link><pubDate>{r}</pubDate></item>'
                for i, r in enumerate(raws)) + '</channel></rss>'
            with patch.object(fuentes.SESSION, 'get', return_value=respuesta(xml.encode())):
                items, _ = fuentes._rss({'d': dominio, 'n': dominio}, f'https://{dominio}/rss')
            return [(i['fecha_pub'], i['dia_pub']) for i in items]
        medianoche, tarde = 'Wed, 30 Dec 2026 00:00:00 +0100', 'Wed, 30 Dec 2026 17:05:00 +0100'
        self.assertEqual(leer('carm.es', medianoche, tarde),
                         [('', '2026-12-30'), ('2026-12-30T17:05:00+01:00', '')])
        self.assertEqual(leer('otro.es', medianoche), [('2026-12-30T00:00:00+01:00', '')])
        self.assertEqual(leer('culturagalega.gal', 'Thu, 01 Jan 1970 00:00:00 +0100', '1970-01-01', tarde),
                         [('', ''), ('', ''), ('2026-12-30T17:05:00+01:00', '')])

    def test_feed_sin_esquelas(self):
        xml = '<rss version="2.0"><channel>' + ''.join(
            f'<item><title>{TITULO}</title><link>https://www.diaridesabadell.com/{r}</link></item>'
            for r in ('obituaris/llista-de-difunts/obituari-x', 'ca/noticia/a')) + '</channel></rss>'
        with patch.object(fuentes.SESSION, 'get', return_value=respuesta(xml.encode())):
            items, _ = fuentes._rss({'d': 'diaridesabadell.com', 'n': 'x'}, 'https://www.diaridesabadell.com/feed_rss/')
        self.assertEqual([i['enlace'] for i in items], ['https://www.diaridesabadell.com/ca/noticia/a'])

    def test_listado_fechado_por_los_dos_relays(self):
        url, html = 'https://concello.gal/novas', f'<li>30/12/2025 <a href="/n/a">{TITULO}</a></li>'.encode()
        for via in ('relay', 'relay-es'):
            with self.subTest(via=via), patch.object(fuentes, 'RELAY_ES_URL', 'https://madrid.test'), \
                    patch.object(fuentes, 'RELAY_ES_CLAVE', 'clave'), \
                    patch.object(fuentes.SESSION, 'get', return_value=respuesta(html)) as pedir:
                items, _ = fuentes._probar_fuente({'d': 'concello.gal', 'n': 'x'}, ('scrape', url, 'fechadas', via))
                self.assertEqual([(i['enlace'], i['dia_pub']) for i in items], [('https://concello.gal/n/a', '2025-12-30')])
                destino = pedir.call_args.args[0]
                self.assertTrue(destino.startswith('https://madrid.test/' if via == 'relay-es' else config.DENO_RELAY_BASE))
                self.assertEqual('x-firma' in (pedir.call_args.kwargs['headers'] or {}), via == 'relay-es')
        with patch.object(fuentes, 'RELAY_ES_URL', ''):
            self.assertEqual(fuentes._probar_fuente({'d': 'concello.gal', 'n': 'x'}, ('scrape', url, 'fechadas', 'relay-es')),
                             (None, 'sin relay-es'))

    def test_viejo_topo_dia_de_firma_sin_autor_categoria_ni_otra_tarjeta(self):
        html = f'''<div>
        <header class="article-header"><p class="byline">
          <a href="/categoria/">Españas</a> 24 octubre, 2026 <a href="/autor/">Firma</a>
          </p><h4><a href="/topoexpress/noticia-del-presupuesto">{TITULO}</a></h4></header>
        <header class="article-header"><p class="byline"><a>23 octubre, 2026</a></p>
          <h4><a href="/topoexpress/otra-noticia-del-presupuesto">{TITULO} dos</a></h4></header>
        <header class="article-header"><h4><a href="/libro/novedad-del-catalogo">{TITULO} libro</a></h4></header>
        </div>'''
        items = self.extraer('elviejotopo.com', html)
        self.assertEqual(len(items), 2)
        a = items['https://elviejotopo.com/topoexpress/noticia-del-presupuesto']
        self.assertEqual((a['fecha_pub'], a['dia_pub']), ('', '2026-10-24'))
        self.assertEqual(items['https://elviejotopo.com/topoexpress/otra-noticia-del-presupuesto']['dia_pub'], '')

    def test_fusion_fecha_propia_prioriza_primera_publicacion_y_respeta_url(self):
        ruta = '/politica/noticia-del-presupuesto'
        estado = {'coleccion': {
            'publish_date': '2026-10-24T15:00:00Z',
            'items': [
                {'type': 'story', 'canonical_url': ruta,
                 'first_publish_date': '2026-10-23T10:00:00Z',
                 'publish_date': '2026-10-24T12:00:00Z',
                 'last_updated_date': '2026-10-24T14:00:00Z'},
                {'type': 'story', 'canonical_url': '/politica/otra-noticia-del-presupuesto',
                 'publish_date': '2026-10-22T10:00:00Z'},
                {'type': 'story', 'canonical_url': 'https://otro.test/politica/tercera-noticia',
                 'publish_date': '2026-10-21T10:00:00Z'},
                {'type': 'story', 'canonical_url': '/politica/tercera-noticia',
                 'last_updated_date': '2026-10-24T14:00:00Z'},
            ]}}
        html = (f'<h2><a href="{ruta}">{TITULO}</a></h2>'
                f'<h2><a href="/politica/otra-noticia-del-presupuesto">{TITULO} dos</a></h2>'
                f'<h2><a href="/politica/tercera-noticia">{TITULO} tres</a></h2>'
                f'<script>var Fusion = {{}}; Fusion.contentCache = {json.dumps(estado)};'
                'throw new Error("No ejecutar JavaScript");</script>')
        items = self.extraer('estadao.com.br', html)
        self.assertEqual(items['https://estadao.com.br' + ruta]['fecha_pub'],
                         '2026-10-23T12:00:00+02:00')
        self.assertEqual(items['https://estadao.com.br/politica/otra-noticia-del-presupuesto']['fecha_pub'],
                         '2026-10-22T12:00:00+02:00')
        self.assertEqual(items['https://estadao.com.br/politica/tercera-noticia']['fecha_pub'], '')

    def test_fusion_roto_no_impide_extraer_titulares(self):
        html = (f'<h2><a href="/politica/noticia-del-presupuesto">{TITULO}</a></h2>'
                '<script>Fusion.contentCache = JSON.parse("otro formato");</script>')
        items = self.extraer('estadao.com.br', html)
        self.assertEqual(next(iter(items.values()))['fecha_pub'], '')

    def test_praza_excluye_referencias_y_temas_sin_perder_fecha_propia(self):
        html = f'''<header class="article-summary-header">
          <h2 class="article-summary-headline"><a href="/politica/noticia-reciente">{TITULO}</a></h2>
          <time datetime="2026-10-24T10:00:00Z"></time>
          <div><h3 class="ref-title"><a href="/politica/referencia-de-archivo">{TITULO} archivo</a></h3></div>
        </header><h2><a href="/temas/tema-del-presupuesto">{TITULO} tema</a></h2>
        <header class="article-opinion-summary-header">
          <h2 class="article-opinion-summary-headline"><a href="/opinion/articulo-reciente">{TITULO} opinión</a></h2>
          <time datetime="2026-10-23T10:00:00Z"></time>
        </header>'''
        items = self.extraer('praza.gal', html)
        self.assertEqual(len(items), 2)
        self.assertEqual(items['https://praza.gal/politica/noticia-reciente']['fecha_pub'],
                         '2026-10-24T12:00:00+02:00')
        self.assertEqual(items['https://praza.gal/opinion/articulo-reciente']['fecha_pub'],
                         '2026-10-23T12:00:00+02:00')

    def test_orain_acepta_host_oficial_y_excluye_portales_sin_dia(self):
        html = f'''<h2><a href="https://orain.eus/eu/aktualitatea/2026/10/24/noticia-del-dia/">{TITULO}</a></h2>
        <h2><a href="https://orain.eus/eu/politika/hauteskundeak/">{TITULO} portal</a></h2>
        <h2><a href="https://orain.eus.otro.test/2026/10/24/noticia-del-dia/">{TITULO} ajeno</a></h2>'''
        items = self.extraer('eitb.eus', html)
        self.assertEqual(len(items), 1)
        self.assertEqual(next(iter(items.values()))['dia_url'], '2026-10-24')
        self.assertFalse(texto._es_valido(TITULO, 'https://orain.eus/noticia', 'ejemplo.test'))

    def test_infobae_solo_conserva_su_edicion_de_espana(self):
        espana = 'https://www.infobae.com/espana/2026/12/31/noticia-del-dia-en-espana/'
        html = (f'<h2><a href="{espana}">{TITULO}</a></h2>'
                f'<h2><a href="/mexico/2026/12/31/noticia-del-dia-en-mexico/">{TITULO} México</a></h2>'
                f'<a href="/america/2026/12/31/noticia-del-dia-en-america/">{TITULO} América</a>')
        self.assertEqual(list(self.extraer('infobae.com', html)), [espana])

    def test_xinhua_inglesa_admite_ruta_numerica_y_descarta_navegacion_y_ajenos(self):
        url = 'https://english.news.cn/20261024/abc123/c.html'
        html = (f'<a href="{url}">{TITULO}</a><a href="{url}"><img/></a>'
                f'<a href="https://english.news.cn/section/world.htm">{TITULO} sección</a>'
                f'<a href="https://otro.test/20261024/abc123/c.html">{TITULO} ajeno</a>')
        items = self.extraer('xinhuanet.com', html)
        self.assertEqual(list(items), [url])
        self.assertEqual(items[url]['dia_url'], '2026-10-24')
        self.assertEqual(items[url]['fecha_pub'], '')

    def test_rss_galicia_digital_excluye_dia_futuro_y_conserva_dia_sin_hora(self):
        xml = '<rss><channel>'
        for dia in ('2205-12-23 +0200', '2026-10-23 +0200'):
            xml += (f'<item><title>{TITULO}</title><link>https://www.galiciadigital.com/noticia.1.php</link>'
                    f'<pubDate>{dia}</pubDate></item>')
        xml += '</channel></rss>'
        with patch.object(fuentes.SESSION, 'get', return_value=respuesta(xml.encode())):
            items, estado = fuentes._rss({'d': 'galiciadigital.com', 'n': 'Galicia Digital'}, 'https://www.galiciadigital.com/_feed/index.rss')
        self.assertEqual(estado, 'ok')
        self.assertEqual(len(items), 1)
        self.assertEqual((items[0]['fecha_pub'], items[0]['dia_pub']), ('', '2026-10-23'))


if __name__ == '__main__':
    unittest.main()
