"""Catálogo único: agenda/competiciones.json."""

import unittest

from agenda import cadencias, deportes, proveedores
from agenda.competiciones import COMPETICIONES, TEMPORADAS


CAMPOS = {'nombre', 'corto', 'siglas', 'deporte', 'espn', 'torneo', 'selecciones', 'feb', 'calendario', 'consultas'}
CALENDARIO = {'fuente', 'reserva', 'cadencia', 'horizonte', 'temporadas'}
CONSULTAS = {'resultados': {'espn', 'openf1', 'motogp', 'euroliga', 'acb'}, 'partido': {'espn'}, 'clasificacion': {'espn'}}


class Catalogo(unittest.TestCase):
    def test_campos_y_consultas_conocidos(self):
        for codigo, x in COMPETICIONES.items():
            with self.subTest(codigo):
                self.assertFalse(x.keys() - CAMPOS)
                self.assertFalse(x['calendario'].keys() - CALENDARIO)
                self.assertTrue(x['nombre'] and x['siglas'] and x['deporte'])
                for tipo, fuente in x['consultas'].items():
                    self.assertIn(fuente, CONSULTAS[tipo])
                    self.assertTrue(fuente != 'espn' or x.get('espn'))

    def test_siglas_e_identificadores_sin_repetir(self):
        for valores in ([x['siglas'] for x in COMPETICIONES.values()],
                        [x['espn'] for x in COMPETICIONES.values() if 'espn' in x],
                        [x['feb']['id'] for x in COMPETICIONES.values() if 'feb' in x]):
            self.assertEqual(len(valores), len(set(valores)))

    def test_cada_fuente_y_reserva_tiene_quien_la_recoja(self):
        for codigo, x in TEMPORADAS.items():
            with self.subTest(codigo):
                self.assertIn(x['cadencia'], cadencias.PERFILES)
                for proveedor in filter(None, (x['fuente'], x.get('reserva'))):
                    self.assertTrue(proveedor in deportes.COLECCIONES or proveedor in proveedores.OFICIALES, proveedor)


if __name__ == '__main__':
    unittest.main()
