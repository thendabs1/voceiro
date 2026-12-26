"""Catálogo único: agenda/competiciones.json."""

import unittest

from agenda import cadencias, deportes, espn, proveedores
from agenda.competiciones import COMPETICIONES, TEMPORADAS


CAMPOS = {'nombre', 'corto', 'siglas', 'deporte', 'espn', 'torneo', 'selecciones', 'feb', 'calendario', 'consultas'}
CALENDARIO = {'fuente', 'reserva', 'cadencia', 'horizonte', 'temporadas'}
CONSULTAS = {'resultados', 'partido', 'clasificacion'}
# Fuera de ESPN, cada una tiene su lector en workers/deno-buscar/src/consultas: declararla aquí no basta.
CON_LECTOR = {'openf1': {'f1'}, 'motogp': {'motogp', 'moto2', 'moto3'}, 'euroliga': {'euroliga', 'eurocup'}, 'acb': {'acb'}}


class Catalogo(unittest.TestCase):
    def test_campos_y_consultas_conocidos(self):
        for codigo, x in COMPETICIONES.items():
            with self.subTest(codigo):
                self.assertFalse(x.keys() - CAMPOS)
                self.assertFalse(x['calendario'].keys() - CALENDARIO)
                self.assertTrue(x['nombre'] and x['siglas'] and x['deporte'])
                for tipo, fuente in x['consultas'].items():
                    self.assertIn(tipo, CONSULTAS)
                    if fuente == 'espn':
                        self.assertTrue(x.get('espn'))
                    else:
                        self.assertEqual(tipo, 'resultados')
                        self.assertIn(codigo, CON_LECTOR[fuente])

    def test_siglas_e_identificadores_sin_repetir(self):
        for valores in ([x['siglas'] for x in COMPETICIONES.values()],
                        [x['espn'] for x in COMPETICIONES.values() if 'espn' in x],
                        [x['feb']['id'] for x in COMPETICIONES.values() if 'feb' in x]):
            self.assertEqual(len(valores), len(set(valores)))

    def test_lo_que_recoge_espn_se_publica_con_el_codigo_del_catalogo(self):
        for codigo, x in espn.EN_ESPN.items():
            liga = x['espn'].split('/')[1]
            if codigo not in ('primera', 'segunda'):  # Hoy, reserva: conservan su slug.
                self.assertEqual(espn.CODIGOS.get(liga, liga), codigo)

    def test_cada_fuente_y_reserva_tiene_quien_la_recoja(self):
        for codigo, x in TEMPORADAS.items():
            with self.subTest(codigo):
                self.assertIn(x['cadencia'], cadencias.PERFILES)
                for proveedor in filter(None, (x['fuente'], x.get('reserva'))):
                    self.assertTrue(proveedor in deportes.COLECCIONES or proveedor in proveedores.OFICIALES, proveedor)


if __name__ == '__main__':
    unittest.main()
