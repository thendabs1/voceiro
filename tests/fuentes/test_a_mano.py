"""Citas revisadas a mano: datos bien formados, sin red y con identidad estable."""

from copy import deepcopy
from datetime import date
import tempfile
import unittest
from unittest.mock import patch

from agenda import a_mano, operacion, proveedores, publicacion, recogida


OBSERVADO = '2026-12-26T12:00:00+01:00'


def citas(proveedor, pagina=None, anterior=None, observado=OBSERVADO):
    n = proveedores.importar(anterior, proveedor, pagina or a_mano.recoger('2027', proveedor)[0], observado)
    return n, sorted(publicacion.proyectar(n)['eventos'], key=lambda e: cuando(e)['fecha'])


def cuando(e):
    return e['programacion']['valor']['cuando']['inicio']


class AMano(unittest.TestCase):
    def test_todo_lo_dado_de_alta_se_importa_y_consta_su_contraste(self):
        self.assertEqual(a_mano.DATOS.keys(), a_mano.LIGAS.keys())
        for proveedor, ediciones in a_mano.DATOS.items():
            for year, datos in ediciones.items():
                with self.subTest(proveedor=proveedor, year=year):
                    pagina, _ = a_mano.recoger(year, proveedor)
                    self.assertEqual(len(citas(proveedor, pagina)[1]), len(datos['eventos']))
                    self.assertTrue(datos['contraste'])
                    self.assertLessEqual(date.fromisoformat(datos['revisado']), date.today())

    def test_dakar_un_dia_por_etapa_sin_hora_ni_traslado_ni_descanso(self):
        _, etapas = citas('dakar')
        dias = [cuando(e)['fecha'] for e in etapas]
        self.assertEqual((min(dias), max(dias), len(dias), len(set(dias))), ('2027-01-09', '2027-01-23', 13, 13))
        self.assertFalse({'2027-01-11', '2027-01-17'} & set(dias))
        self.assertEqual({cuando(e)['hora_local'] for e in etapas}, {None})

    def test_poner_las_finalistas_actualiza_la_misma_cita(self):
        n, antes = citas('supercopa-femenina')
        self.assertEqual([(cuando(e)['fecha'], cuando(e)['hora_local']) for e in antes],
                         [('2027-01-19', '19:00:00'), ('2027-01-20', '19:00:00'), ('2027-01-23', '16:00:00')])
        pagina = deepcopy(a_mano.recoger('2027', 'supercopa-femenina')[0])
        self.assertFalse(proveedores.describir('supercopa-femenina', pagina)['programa_completo'])
        pagina['eventos'][-1]['equipos'] = ['Barcelona', 'Real Madrid']
        _, despues = citas('supercopa-femenina', pagina, n, '2027-01-21T12:00:00+01:00')
        self.assertEqual([e['id'] for e in antes], [e['id'] for e in despues])
        self.assertEqual(despues[-1]['nombres']['und'], 'Barcelona — Real Madrid')
        self.assertTrue(proveedores.describir('supercopa-femenina', pagina)['programa_completo'])

    def test_el_ciclo_entero_no_usa_la_red_y_no_busca_ediciones_sin_alta(self):
        with tempfile.TemporaryDirectory() as d, \
                patch.object(recogida, 'descargar', side_effect=AssertionError('red')), \
                patch.object(a_mano, 'DATOS', {c: {'2027': x['2027']} for c, x in a_mano.DATOS.items()}):
            def pasada(ahora):
                with operacion.abrir(db=d + '/a.db') as repo:
                    r = operacion.ejecutar(repo, ahora, colecciones=list(a_mano.LIGAS), descubrimiento=True)
                    return [x['estado'] for x in r], {t['coleccion']: t['estado'] for t in repo.temporadas()}
            self.assertEqual(pasada('2026-12-26T12:00:00+00:00')[1], dict.fromkeys(a_mano.LIGAS, 'anunciada'))
            for ahora in ('2027-01-15T12:00:00+00:00', '2027-02-20T12:00:00+00:00', '2027-02-28T12:00:00+00:00'):
                resultados, estados = pasada(ahora)
                self.assertNotIn('fallida', resultados)
            self.assertEqual(estados['dakar'], 'cerrada')


if __name__ == '__main__':
    unittest.main()
