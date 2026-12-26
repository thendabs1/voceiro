"""ESPN por meses: una petición por mes con la cobertura de cada día."""

from copy import deepcopy
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from agenda import almacen, espn, operacion, proveedores, publicacion, temporadas
from agenda.control import Repositorio
from agenda.transicion import ampliar
from test_adaptadores_deportivos import muestra
from test_agenda import construir, ficha


AHORA = '2026-11-10T12:00:00Z'
LIMITES = {'startDate': '2026-07-01T04:00Z', 'endDate': '2027-07-01T03:59Z'}


def pagina(*fechas):
    """Copa con un partido por fecha; el mismo orden conserva el mismo ID."""
    p = muestra('espn-copa-del-rey')
    p['leagues'][0]['season'].update(LIMITES)
    base = p['events']
    p['events'] = []
    for e, fecha in zip(base, fechas):
        e = deepcopy(e)
        e['date'] = fecha
        for k in ('date', 'startDate'):
            if k in e['competitions'][0]:
                e['competitions'][0][k] = fecha
        p['events'].append(e)
    return p


class Peticion(unittest.TestCase):
    def pedir(self, coleccion, fecha):
        slug = espn.COLECCIONES[coleccion][1]
        vacia = '{"events": [], "leagues": [{"slug": "%s", "uid": "s:1~l:1"}]}' % slug
        with patch.object(espn.recogida, 'descargar', return_value=vacia) as descargar:
            _, url = espn.recoger(coleccion, fecha)
        self.assertEqual(descargar.call_args.args[0], url)
        return url.partition('?')[2]

    def test_un_dia_conserva_su_url_y_un_mes_pide_el_limite(self):
        self.assertEqual(self.pedir('espn-champions', '2027-01-20'), 'dates=20270120')
        self.assertEqual(self.pedir('espn-champions', '2027-01'), 'dates=202701&limit=1000')

    def test_un_mes_invalido_no_llega_a_la_red(self):
        with patch.object(espn.recogida, 'descargar') as descargar, self.assertRaises(ValueError):
            espn.recoger('espn-champions', '2027-13')
        descargar.assert_not_called()

    def test_nba_tenis_y_f1_siguen_por_dias(self):
        self.assertTrue(proveedores.por_meses('espn-copa-del-rey'))
        for proveedor in ('espn-nba', 'espn-atp', 'espn-wta', 'espn-f1'):
            self.assertFalse(proveedores.por_meses(proveedor))

    def test_el_dia_es_el_de_nueva_york(self):
        self.assertEqual(espn.dia({'date': '2027-01-04T01:00Z'}), '2027-01-03')
        self.assertEqual(espn.dia({'date': '2027-07-04T04:00Z'}), '2027-07-04')


class DiasDelMes(unittest.TestCase):
    def temporada(self, **cambios):
        t = temporadas.nueva('copa-del-rey', '2026', AHORA, seleccion={'year': '2026'})
        return {**t, 'limites_proveedor': LIMITES, **cambios}

    def test_de_hoy_a_fin_de_mes_aunque_solo_venza_un_dia(self):
        dias = temporadas.dias_del_mes(self.temporada(), AHORA, ['2026-11-15'])
        self.assertEqual((dias[0], dias[-1], len(dias)), ('2026-11-10', '2026-11-30', 21))

    def test_un_mes_futuro_empieza_el_dia_uno(self):
        dias = temporadas.dias_del_mes(self.temporada(), AHORA, ['2026-12-03'])
        self.assertEqual((dias[0], dias[-1]), ('2026-12-01', '2026-12-31'))

    def test_no_pasa_de_la_temporada(self):
        t = self.temporada(limites_proveedor={'startDate': '2026-12-05T05:00Z', 'endDate': '2026-12-21T04:59Z'})
        dias = temporadas.dias_del_mes(t, AHORA, ['2026-12-08'])
        self.assertEqual((dias[0], dias[-1]), ('2026-12-05', '2026-12-20'))

    def test_la_sonda_tras_el_final_es_de_un_dia(self):
        t = self.temporada(limites_proveedor={**LIMITES, 'endDate': '2026-11-06T04:59Z'})
        self.assertEqual(temporadas.dias_del_mes(t, AHORA, temporadas.plan_fechas(t, AHORA, [])), ['2026-11-05'])


class Pasada(unittest.TestCase):
    def setUp(self):
        carpeta = tempfile.TemporaryDirectory()
        self.addCleanup(carpeta.cleanup)
        ruta = Path(carpeta.name) / 'calendario.sqlite'
        with almacen.abrir(ruta) as db:
            almacen.guardar(db, ampliar(construir([ficha()])))
        db = sqlite3.connect(ruta, isolation_level=None)
        self.addCleanup(db.close)
        self.repo = Repositorio(db=db)
        self.repo.inicializar()
        t = temporadas.nueva('copa-del-rey', '2026', AHORA, seleccion={'year': '2026'})
        self.id = self.repo.registrar({**t, 'limites_proveedor': LIMITES})['id']

    def pasada(self, meses, ahora=AHORA):
        def recoger(proveedor, *, fecha, **_):
            return deepcopy(meses[fecha]), 'https://ejemplo.test/' + fecha
        with patch.object(proveedores, 'recoger', side_effect=recoger) as llamadas:
            r = operacion.ejecutar_temporada(self.repo, self.repo.obtener(self.id), ahora, forzar=True)
        return r, [c.kwargs['fecha'] for c in llamadas.call_args_list]

    def dias(self):
        return {e['inicio']: e['unidad'] for e in self.repo.eventos(self.id)}

    def test_dos_meses_son_dos_peticiones_y_acreditan_cada_dia(self):
        r, pedidos = self.pasada({'2026-11': pagina('2026-11-01T20:00Z', '2026-11-28T01:00Z'),
                                  '2026-12': pagina()})
        self.assertEqual(pedidos, ['2026-11', '2026-12'])
        self.assertNotEqual(r['estado'], 'fallida')
        unidades = {c['unidad'] for c in self.repo.cobertura(self.id)}
        self.assertEqual((min(unidades), max(unidades), len(unidades)), ('2026-11-10', '2026-12-31', 52))
        # El ya jugado no se importa; el otro va al día de Nueva York.
        self.assertEqual(self.dias(), {'2026-11-28': '2026-11-27'})

    def test_recien_leidos_no_se_vuelven_a_pedir(self):
        vacios = {'2026-11': pagina(), '2026-12': pagina()}
        self.pasada(vacios)
        self.assertEqual(self.pasada(vacios, '2026-11-10T18:00:00Z')[1], [])
        # Al vencer los días cercanos solo se relee su mes.
        self.assertEqual(self.pasada(vacios, '2026-11-11T12:00:00Z')[1], ['2026-11'])

    def test_moverlo_dentro_del_mes_no_es_una_ausencia(self):
        self.pasada({'2026-11': pagina('2026-11-14T20:00Z'), '2026-12': pagina()})
        r, _ = self.pasada({'2026-11': pagina('2026-11-29T20:00Z')}, '2026-11-11T12:00:00Z')
        self.assertEqual(r['incidencias'], [])
        self.assertEqual(self.dias(), {'2026-11-29': '2026-11-29'})

    def test_si_deja_el_mes_queda_marcado(self):
        self.pasada({'2026-11': pagina('2026-11-14T20:00Z'), '2026-12': pagina()})
        r, _ = self.pasada({'2026-11': pagina()}, '2026-11-11T12:00:00Z')
        self.assertNotEqual(r['estado'], 'fallida')
        self.assertIn('ausente_de_su_fecha', [i['tipo'] for i in r['incidencias']])
        self.assertEqual(self.dias(), {'2026-11-14': '2026-11-14'})

    def test_otra_temporada_en_el_mismo_mes_no_tumba_la_lectura(self):
        mezcla = pagina('2026-11-02T20:00Z', '2026-11-20T20:00Z')
        mezcla['events'][0]['season']['year'] = 2025
        r, _ = self.pasada({'2026-11': mezcla, '2026-12': pagina()})
        self.assertNotEqual(r['estado'], 'fallida')
        self.assertEqual(self.dias(), {'2026-11-20': '2026-11-20'})


    def test_la_hora_confirmada_sustituye_al_dia_en_la_misma_cita(self):
        ahora = '2027-02-25T12:00:00Z'
        t = temporadas.nueva('nations-league-femenina', '2027', ahora, seleccion={'year': '2027'})
        self.id = self.repo.registrar({**t, 'limites_proveedor': {'startDate': '2027-02-01T05:00Z', 'endDate': '2027-03-31T03:59Z'}})['id']
        def mes(hora=None):
            p = muestra('espn-nations-league-femenina')
            for e in p['events']:
                c = e['competitions'][0]
                if hora:
                    e['date'] = c['date'] = c['startDate'] = hora
                    c['timeValid'] = True
            return p
        vacios = {f'2027-{m:02}': {**mes(), 'events': []} for m in range(2, 7)}
        r, _ = self.pasada({**vacios, '2027-03': mes()}, ahora)
        self.assertNotEqual(r['estado'], 'fallida')
        antes = self.repo.eventos(self.id)
        self.assertEqual({(e['inicio'], e['unidad']) for e in antes}, {('2027-03-02', '2027-03-02')})
        r, _ = self.pasada({**vacios, '2027-03': mes('2027-03-03T01:00Z')}, '2027-02-26T12:00:00Z')
        self.assertEqual((r['estado'], r['incidencias']), ('activa', []))
        despues = self.repo.eventos(self.id)
        self.assertEqual({e['evento'] for e in despues}, {e['evento'] for e in antes})
        # La 01:00 UTC es aún el día 2 en Nueva York: la cobertura no cambia de día.
        self.assertEqual({(e['inicio'], e['unidad']) for e in despues}, {('2027-03-03', '2027-03-02')})
        inicios = [e['programacion']['valor']['cuando']['inicio']
                   for e in publicacion.proyectar(self.repo.cargar_calendario()['nucleo'], ['espn-futbol'])['eventos']]
        self.assertEqual({(i['precision'], i['instante']) for i in inicios}, {('hora', '2027-03-03T01:00:00+00:00')})


if __name__ == '__main__':
    unittest.main()
