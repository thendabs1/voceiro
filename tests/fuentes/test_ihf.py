"""Mundial de balonmano (IHF): hora local, cruces por decidir y edición completa."""

from pathlib import Path
import unittest
from unittest.mock import patch

from agenda import oficial_ihf, operacion, proveedores, publicacion, temporadas


MUESTRAS = Path(__file__).with_name('muestras_calendario') / 'oficiales'
OBSERVADO = '2026-12-25T20:00:00+00:00'


def descargar(url):
    if url.endswith('/groups-rankings'):
        return (MUESTRAS / 'ihf-grupos.html').read_text()
    archivo = MUESTRAS / ('ihf-' + url.rsplit('/', 1)[1] + '.html')
    return archivo.read_text() if archivo.exists() else '<!doctype html>'


def recoger():
    with patch.object(oficial_ihf.recogida, 'descargar', side_effect=descargar) as pedir, \
            patch.object(oficial_ihf.time, 'sleep') as pausa:
        pagina, url = oficial_ihf.recoger('2027')
    return pagina, [c.args[0].rsplit('/', 1)[1] for c in pedir.call_args_list], pausa.call_count


def tarjetas(pagina=None):
    n = oficial_ihf.importar(None, pagina or recoger()[0], OBSERVADO)
    return {e['nombres']['und']: e for e in publicacion.proyectar(n)['eventos']}


class Lectura(unittest.TestCase):
    def test_los_grupos_en_una_pagina_y_despues_dia_a_dia_con_pausa(self):
        pagina, pedidas, pausas = recoger()
        self.assertEqual(pedidas[0], 'groups-rankings')
        self.assertEqual((pedidas[1], pedidas[-1]), ('2027-01-19', '2027-01-31'))
        self.assertEqual(pausas, len(pedidas) - 1)
        self.assertEqual(len(pagina['partidos']), 12 + 2 + 3 + 4)

    def test_la_hora_z_es_la_local_de_la_sede(self):
        inicio = tarjetas()['España — Turquía']['programacion']['valor']['cuando']['inicio']
        self.assertEqual((inicio['fecha'], inicio['hora_local'], inicio['zona']), ('2027-01-14', '18:00:00', 'Europe/Berlin'))
        self.assertEqual(inicio['instante'], '2027-01-14T18:00:00+01:00')

    def test_las_00_00_son_dia_sin_hora(self):
        inicio = tarjetas()['3.º E — 2.º F']['programacion']['valor']['cuando']['inicio']
        self.assertEqual((inicio['fecha'], inicio['precision'], inicio['instante']), ('2027-01-20', 'fecha', None))

    def test_grupo_ronda_y_sede(self):
        e = tarjetas()['España — Turquía']
        self.assertEqual(e['ronda_torneo'], {'codigo': 'Preliminary round Group C', 'nombre': 'Primera fase, grupo C'})
        finales = {e['ronda_torneo']['nombre'] for e in publicacion.proyectar(
            oficial_ihf.importar(None, recoger()[0], OBSERVADO))['eventos'] if e.get('ronda_torneo')}
        self.assertTrue({'Final', 'Tercer puesto', 'Cuartos', 'Puestos 5 a 6'} <= finales, finales)

    def test_un_cruce_por_decidir_no_crea_equipo(self):
        n = oficial_ihf.importar(None, recoger()[0], OBSERVADO)
        equipos = {v for e in n['entidades'].values() if e['tipo'] == 'participante' for v in e['nombres'].values()}
        self.assertIn('Alemania', equipos)
        self.assertFalse({x for x in equipos if 'determinar' in x or '.º' in x})

    def test_el_cruce_decidido_conserva_la_cita(self):
        pagina, _, _ = recoger()
        a = oficial_ihf.importar(None, pagina, OBSERVADO)
        cruce = next(p for p in pagina['partidos'] if p['local']['nombre'] == 'E3')
        cruce['local'] = {'nombre': 'Spain', 'id': '122'}
        b = oficial_ihf.importar(a, pagina, '2027-01-19T08:00:00+00:00')
        eventos = lambda n: {e['id'] for e in n['entidades'].values() if e['tipo'] == 'evento'}
        self.assertEqual(eventos(a), eventos(b))

    def test_una_repeticion_en_grupos_y_dia_no_duplica(self):
        with patch.object(oficial_ihf.recogida, 'descargar', side_effect=lambda u: descargar(u)
                          + (descargar(oficial_ihf.WEB + '/2027-01-20') if u.endswith('rankings') else '')), \
                patch.object(oficial_ihf.time, 'sleep'):
            pagina, _ = oficial_ihf.recoger('2027')
        self.assertEqual(len(pagina['partidos']), 21)


class Temporada(unittest.TestCase):
    def test_solo_se_descubren_ediciones_dadas_de_alta(self):
        self.assertEqual(temporadas.CATALOGO['mundial-balonmano'][1:], ('ihf', 'temporada'))
        self.assertEqual(proveedores.ediciones('ihf'), {'2027'})
        self.assertIsNone(proveedores.ediciones('wta'))
        with self.assertRaises(ValueError):
            oficial_ihf.recoger('2026')

    def test_el_descubrimiento_no_pide_un_ano_sin_mundial(self):
        class Repo:
            pedidos = []
            def descubrimiento(self, c): return None
            def temporadas(self, c=None): return []
            def comenzar_descubrimiento(self, *a): raise RuntimeError('pide')
        with self.assertRaisesRegex(RuntimeError, 'pide'):
            operacion.descubrir(Repo(), 'mundial-balonmano', '2026-12-25T12:00:00Z')
        self.assertEqual(operacion.descubrir(Repo(), 'mundial-balonmano', '2028-02-01T12:00:00Z'), (None, None))

    def test_la_espera_de_una_anunciada_no_se_salta_el_estreno(self):
        d = oficial_ihf.describir(recoger()[0])
        for ahora, proxima in (('2026-12-25T12:00:00Z', '2027-01-01T12:00'), ('2027-01-08T12:00:00Z', '2027-01-13T00:00')):
            t = temporadas.nueva('mundial-balonmano', '2027', ahora)
            r = temporadas.exitosa(t, ahora, d)
            self.assertEqual((r['estado'], r['proxima_revision'][:16]), ('anunciada', proxima))

    def test_acredita_el_calendario_entero_y_el_programa_solo_con_horas(self):
        pagina, _, _ = recoger()
        d = oficial_ihf.describir(pagina)
        self.assertEqual((d['inicio'], d['fin'], d['fin_confirmado']), ('2027-01-13', '2027-01-31', True))
        self.assertFalse(d['programa_completo'])
        for p in pagina['partidos']:
            p['fecha'] = p['fecha'].replace('T00:00', 'T18:00')
        self.assertTrue(oficial_ihf.describir(pagina)['programa_completo'])


if __name__ == '__main__':
    unittest.main()
