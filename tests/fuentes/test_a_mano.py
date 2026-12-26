"""Citas revisadas a mano: datos bien formados, sin red y con identidad estable."""

from copy import deepcopy
from datetime import date
import json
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
        self.assertEqual(a_mano.cargar().keys(), a_mano.LIGAS.keys())
        for proveedor, ediciones in a_mano.cargar().items():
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
        # Equipos y hora fijados aquí: el fichero real cambia al saberse las finalistas.
        pagina = deepcopy(a_mano.recoger('2027', 'supercopa-femenina')[0])
        pagina['eventos'][-1].update(equipos=['Por determinar'] * 2, inicio='2027-01-23T16:00:00+01:00')
        n, antes = citas('supercopa-femenina', pagina)
        self.assertEqual((cuando(antes[-1])['fecha'], cuando(antes[-1])['hora_local']), ('2027-01-23', '16:00:00'))
        self.assertFalse(proveedores.describir('supercopa-femenina', pagina)['programa_completo'])
        pagina['eventos'][-1].update(equipos=['Barcelona', 'Real Madrid'], inicio='2027-01-23T18:30:00+01:00')
        _, despues = citas('supercopa-femenina', pagina, n, '2027-01-21T12:00:00+01:00')
        self.assertEqual([e['id'] for e in antes], [e['id'] for e in despues])
        self.assertEqual(despues[-1]['nombres']['und'], 'Barcelona — Real Madrid')
        self.assertEqual(cuando(despues[-1])['hora_local'], '18:30:00')
        self.assertTrue(proveedores.describir('supercopa-femenina', pagina)['programa_completo'])

    def test_el_ciclo_entero_no_usa_la_red_y_no_busca_ediciones_sin_alta(self):
        with tempfile.TemporaryDirectory() as d, \
                patch.object(recogida, 'descargar', side_effect=AssertionError('red')), \
                patch.object(a_mano, 'cargar', return_value={c: {'2027': x['2027']} for c, x in a_mano.cargar().items()}):
            def pasada(ahora):
                with operacion.abrir(db=d + '/a.db') as repo:
                    r = operacion.ejecutar(repo, ahora, colecciones=list(a_mano.LIGAS), descubrimiento=True)
                    return [x['estado'] for x in r], {t['coleccion']: t['estado'] for t in repo.temporadas()}
            self.assertEqual(pasada('2026-12-26T12:00:00+00:00')[1], dict.fromkeys(a_mano.LIGAS, 'anunciada'))
            for ahora in ('2027-01-15T12:00:00+00:00', '2027-02-20T12:00:00+00:00', '2027-02-28T12:00:00+00:00'):
                resultados, estados = pasada(ahora)
                self.assertNotIn('fallida', resultados)
            self.assertEqual(estados['dakar'], 'cerrada')

    def pasadas(self, *pasos):
        """Cada paso (hora, datos del fichero) en la misma base; un ValueError hace de fichero roto."""
        salida = []
        with tempfile.TemporaryDirectory() as d:
            for ahora, datos in pasos:
                leer = {'side_effect': datos} if isinstance(datos, Exception) else {'return_value': datos}
                with patch.object(a_mano, 'cargar', **leer), operacion.abrir(db=d + '/a.db') as repo:
                    r = operacion.ejecutar(repo, ahora, colecciones=list(a_mano.LIGAS), descubrimiento=True)
                    n = (repo.cargar_calendario() or {}).get('nucleo')
                    salida.append(([x['estado'] for x in r], publicacion.proyectar(n)['eventos'] if n else []))
        return salida

    def test_una_correccion_antes_de_empezar_sale_al_dia_siguiente(self):
        datos = {c: {'2027': x['2027']} for c, x in a_mano.cargar().items()}
        nuevos = deepcopy(datos)
        nuevos['dakar']['2027']['eventos'][0]['inicio'] = '2027-01-08'
        _, (_, eventos) = self.pasadas(('2026-12-26T12:00:00+00:00', datos), ('2026-12-27T12:00:00+00:00', nuevos))
        self.assertIn('2027-01-08', [cuando(e)['fecha'] for e in eventos])

    def test_lo_anulado_se_marca_y_quitarlo_sigue_fallando(self):
        datos = {'dakar': {'2027': a_mano.cargar()['dakar']['2027']}, 'supercopa-femenina': {}}
        anulada, quitada = deepcopy(datos), deepcopy(datos)
        anulada['dakar']['2027']['eventos'][8]['estado'] = 'cancelado'
        del quitada['dakar']['2027']['eventos'][8]
        (_, antes), (estados, despues), (sin, _) = self.pasadas(('2027-01-18T00:00:00+00:00', datos),
            ('2027-01-19T00:00:00+00:00', anulada), ('2027-01-20T00:00:00+00:00', quitada))
        self.assertNotIn('fallida', estados)
        self.assertEqual(len(antes), len(despues))
        self.assertEqual([e['nombres']['und'] for e in despues if e['programacion']['valor']['programacion'] == 'cancelado'],
                         ['Dakar — ' + datos['dakar']['2027']['eventos'][8]['nombre']])
        self.assertIn('fallida', sin)

    def test_un_fichero_roto_falla_solo_aqui(self):
        for roto in (json.JSONDecodeError('coma', '', 0), KeyError('dakar'), FileNotFoundError('a_mano.json')):
            (estados, _), = self.pasadas(('2026-12-26T12:00:00+00:00', roto))
            self.assertEqual(estados, ['fallida'] * 2)

    def test_una_errata_no_se_publica(self):
        for proveedor, cambio in (('supercopa-femenina', {'equipos': 'RM'}), ('supercopa-femenina', {'equipos': ['Barcelona', '']}),
                                  ('supercopa-femenina', {'inicio': '2027-01-19'}), ('supercopa-femenina', {'ronda': None}),
                                  ('dakar', {'inicio': '2027-01-09T10:00:00+01:00'}), ('dakar', {'inicio': '2027-13-09'}),
                                  ('dakar', {'estado': 'anulado'}), ('dakar', {'estdao': 'cancelado'}),
                                  ('supercopa-femenina', {'equipos': [1, 2]})):
            with self.subTest(cambio=cambio), self.assertRaises(ValueError):
                pagina = deepcopy(a_mano.recoger('2027', proveedor)[0])
                pagina['eventos'][0].update(cambio)
                a_mano.validar(pagina, proveedor)


if __name__ == '__main__':
    unittest.main()
