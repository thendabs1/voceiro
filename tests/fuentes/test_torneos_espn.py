"""Copas, europeas y selecciones de ESPN: registros, nombres y límites."""

import json
from pathlib import Path
import re
import unittest
from unittest.mock import patch

from agenda import cadencias, espn, proveedores, publicacion, temporadas
from test_adaptadores_deportivos import importar, muestra


NUEVAS = {'supercopa': 'esp.super_cup', 'copa-de-la-reina': 'esp.copa_de_la_reina', 'europa-league': 'uefa.europa',
          'conference-league': 'uefa.europa.conf', 'champions-femenina': 'uefa.wchampions',
          'nations-league': 'uefa.nations', 'mundial-femenino': 'fifa.wwc', 'europeo-sub21': 'uefa.euro_u21',
          'europa-cup-femenina': 'uefa.w.europa', 'nations-league-femenina': 'uefa.w.nations',
          'clasificacion-eurocopa': 'uefa.euroq'}
REGISTRO = Path(__file__).parents[2] / 'shared' / 'consultas' / 'registro.js'


def tarjetas(coleccion):
    return publicacion.proyectar(importar('espn-' + coleccion))


def nombres(coleccion):
    return [e['nombres']['und'] for e in tarjetas(coleccion)['eventos']]


class Registro(unittest.TestCase):
    def test_cada_torneo_esta_en_todos_los_registros_con_su_codigo(self):
        for coleccion, liga in NUEVAS.items():
            with self.subTest(coleccion):
                proveedor = 'espn-' + coleccion
                self.assertEqual(temporadas.CATALOGO[coleccion][1:], (proveedor, 'fecha'))
                self.assertEqual(proveedores.principal(coleccion), proveedor)
                self.assertEqual(proveedores.fuente_nucleo(proveedor), 'espn-futbol')
                self.assertTrue(proveedores.por_meses(proveedor))
                self.assertEqual(cadencias.COLECCIONES[coleccion], 'calendario')
                self.assertEqual(espn.COLECCIONES[proveedor], ('soccer', liga))
                p = tarjetas(coleccion)
                self.assertEqual({c for e in p['entidades'].values() for c in e.get('codigos', ())}, {coleccion})
                self.assertTrue(all(e['ronda_torneo'].get('nombre') for e in p['eventos']))

    def test_noventa_dias_son_como_mucho_cuatro_meses(self):
        for coleccion in NUEVAS:
            t = temporadas.nueva(coleccion, '2026', '2026-12-25T12:00:00Z')
            meses = {d[:7] for d in temporadas.plan_fechas(t, '2026-12-25T12:00:00Z', [])}
            self.assertLessEqual(len(meses), 4)


class Nombres(unittest.TestCase):
    def test_los_paises_salen_en_espanol(self):
        self.assertIn('Chipre — Macedonia del Norte', nombres('nations-league'))
        self.assertIn('Italia — Finlandia', nombres('europeo-sub21'))
        self.assertIn('Eslovenia — Turquía', nombres('nations-league-femenina'))
        self.assertIn('Por determinar — Macedonia del Norte', nombres('clasificacion-eurocopa'))

    def test_una_plaza_sin_decidir_no_crea_equipo(self):
        p = tarjetas('europeo-sub21')
        self.assertIn('Por determinar — Por determinar', nombres('europeo-sub21'))
        self.assertFalse([e for e in p['entidades'].values() if 'TBD' in str(e['nombres'])])
        self.assertEqual(espn.equipo({'displayName': 'TBD Home', 'uid': 's:600~t:131556', 'id': '131556'}, 'esp.super_cup'),
                         ('Por determinar', None))

    def test_un_club_conserva_su_nombre(self):
        self.assertEqual(espn.equipo({'displayName': 'Spain U21', 'uid': 'x'}, 'esp.1'), ('Spain U21', 'x'))

    def test_la_tabla_es_la_misma_que_usa_el_worker(self):
        bloque = re.search(r'const PAISES = \{(.*?)\};', REGISTRO.read_text(), re.S).group(1)
        pares = re.findall(r"(?:'([^']+)'|(\w+)): '([^']+)'", bloque)
        self.assertEqual({a or b: c for a, b, c in pares}, espn.PAISES)

    def test_solo_las_selecciones_piden_espanol(self):
        for coleccion, idioma in (('nations-league', True), ('europa-league', False)):
            with patch.object(espn.recogida, 'descargar', return_value=json.dumps(muestra('espn-' + coleccion))) as pedir:
                espn.recoger('espn-' + coleccion, '2027-03')
            self.assertEqual('lang=es' in pedir.call_args.args[0], idioma)


class SinHora(unittest.TestCase):
    """`timeValid: false`: la hora es de relleno; el día, solo donde se ha contrastado."""

    def inicio(self, liga, **partido):
        partido = {'date': '2027-03-02T20:00Z', 'timeValid': False, **partido}
        return espn.comienzo({'date': partido['date']}, partido, liga)['inicio']

    def test_la_nations_femenina_publica_el_dia_y_no_la_hora(self):
        for e in tarjetas('nations-league-femenina')['eventos']:
            inicio = e['programacion']['valor']['cuando']['inicio']
            self.assertEqual((inicio['fecha'], inicio['precision']), ('2027-03-02', 'fecha'))
            self.assertIsNone(inicio['instante'])

    def test_con_hora_confirmada_se_publica_el_instante(self):
        self.assertEqual(self.inicio('uefa.w.nations', timeValid=True)['precision'], 'hora')

    def test_en_las_demas_o_sin_la_marca_queda_sin_fecha(self):
        for liga in ('esp.w.1', 'uefa.nations'):
            self.assertEqual(self.inicio(liga)['precision'], 'desconocida')
        self.assertEqual(self.inicio('uefa.w.nations', timeValid=None)['precision'], 'desconocida')


class Plan(unittest.TestCase):
    """Con los límites que declara ESPN, no con una temporada inventada."""

    def dias(self, coleccion, ahora):
        alcance = proveedores.describir('espn-' + coleccion, muestra('espn-' + coleccion))
        t = temporadas.nueva(coleccion, alcance['referencia'], ahora, seleccion=alcance['seleccion'])
        return temporadas.plan_fechas({**t, 'limites_proveedor': alcance['limites_proveedor']}, ahora, [])

    def test_la_nations_femenina_se_planifica_desde_su_primer_dia(self):
        dias = self.dias('nations-league-femenina', '2026-12-26T12:00:00Z')
        self.assertEqual((dias[0], dias[-1]), ('2027-02-01', '2027-03-25'))

    def test_la_clasificacion_entra_a_90_dias_y_sigue_en_2028(self):
        self.assertEqual(self.dias('clasificacion-eurocopa', '2026-12-26T12:00:00Z'), [])
        self.assertEqual(self.dias('clasificacion-eurocopa', '2026-12-28T12:00:00Z')[0], '2027-03-26')
        dias = self.dias('clasificacion-eurocopa', '2028-03-01T12:00:00Z')
        self.assertEqual((dias[0], dias[-1]), ('2028-03-01', '2028-03-28'))


class Limites(unittest.TestCase):
    """ESPN declara límites que dejan fuera partidos de su propia lista."""

    def plan(self, coleccion, ahora):
        alcance = proveedores.describir('espn-' + coleccion, muestra('espn-' + coleccion))
        t = temporadas.nueva(coleccion, alcance['referencia'], ahora, seleccion=alcance['seleccion'])
        return temporadas.plan_fechas({**t, 'limites_proveedor': alcance['limites_proveedor']}, ahora, [])

    def test_la_supercopa_de_febrero_entra_en_el_plan(self):
        dias = self.plan('supercopa', '2026-12-25T12:00:00Z')
        self.assertTrue({'2027-02-02', '2027-02-03', '2027-02-06'} <= set(dias))

    def test_el_mundial_femenino_se_pide_desde_su_primer_partido(self):
        self.assertIn('2027-06-24', self.plan('mundial-femenino', '2027-05-01T12:00:00Z'))

    def test_las_demas_conservan_los_limites_de_espn(self):
        season = muestra('espn-europa-league')['leagues'][0]['season']
        self.assertEqual(espn.limites(season, 'uefa.europa'), {k: season[k] for k in ('startDate', 'endDate')})


if __name__ == '__main__':
    unittest.main()
