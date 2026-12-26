"""Euroliga, Eurocup y ACB: horas confirmadas, identidad de los clubes y temporada servida."""

from datetime import date
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from agenda import oficial_baloncesto as liga, operacion, proveedores, publicacion, temporadas


MUESTRAS = Path(__file__).with_name('muestras_calendario') / 'oficiales'
OBSERVADO = '2026-12-25T20:00:00+00:00'


def muestra(nombre):
    return json.loads((MUESTRAS / (nombre + '.json')).read_text())


def tarjetas(pagina, proveedor, anterior=None):
    n = proveedores.importar(anterior, proveedor, pagina, OBSERVADO)
    return {e['nombres']['und']: e for e in publicacion.proyectar(n)['eventos']}


def inicio(tarjeta):
    i = tarjeta['programacion']['valor']['cuando']['inicio']
    return i['fecha'], i['precision'], i['instante']


class Euroliga(unittest.TestCase):
    def test_cita_con_instante_sede_y_club_estable(self):
        citas = tarjetas(muestra('euroliga-2026'), 'euroliga')
        e = citas['FC Barcelona — Partizan Mozzart Bet Belgrade']
        self.assertEqual(inicio(e), ('2027-04-16', 'hora', '2027-04-16T18:30:00+00:00'))
        self.assertEqual(e['lugar']['valor'], {'nombre': 'PALAU BLAUGRANA'})
        n = proveedores.importar(None, 'eurocup', muestra('eurocup-2026'), OBSERVADO)
        self.assertEqual({c for e in publicacion.proyectar(n)['entidades'].values() for c in e['codigos']}, {'eurocup'})

    def test_lo_que_no_esta_confirmado_no_se_publica_como_hora_ni_como_dia(self):
        pagina = muestra('euroliga-2026')
        pagina['data'][-1]['confirmedHour'] = False
        nombre = 'FC Barcelona — Partizan Mozzart Bet Belgrade'
        self.assertEqual(inicio(tarjetas(pagina, 'euroliga')[nombre]), ('2027-04-16', 'fecha', None))
        pagina['data'][-1]['confirmedDate'] = False
        self.assertEqual(inicio(tarjetas(pagina, 'euroliga')[nombre]), (None, 'desconocida', None))

    def test_una_plaza_por_decidir_no_crea_equipo_y_al_decidirse_conserva_la_cita(self):
        pagina = muestra('euroliga-2025')
        final = pagina['data'][-1]
        club = dict(final['local']['club'])
        final['local']['club'].update(isVirtual=True, name='Winner SF A', code='WSA')
        a = proveedores.importar(None, 'euroliga', pagina, OBSERVADO)
        nombres = {v for e in a['entidades'].values() for v in e['nombres'].values()}
        self.assertNotIn('Winner SF A', nombres)
        final['local']['club'] = club
        b = proveedores.importar(a, 'euroliga', pagina, '2026-12-26T20:00:00+00:00')
        eventos = lambda n: {e['id'] for e in n['entidades'].values() if e['tipo'] == 'evento'}
        self.assertEqual(eventos(a), eventos(b))

    def test_rondas_y_fin_solo_con_las_eliminatorias_jugadas(self):
        pagina = muestra('euroliga-2025')
        rondas = [(e.get('ronda_torneo') or {}).get('nombre') for e in tarjetas(pagina, 'euroliga').values()]
        self.assertCountEqual(rondas, [None, 'Play-in', 'Eliminatorias', 'Final a cuatro'])
        d = proveedores.describir('euroliga', pagina)
        self.assertEqual((d['referencia'], d['fin'], d['fin_confirmado']), ('2025', '2026-06-30', True))
        pagina['data'][-1]['played'] = False
        self.assertFalse(proveedores.describir('euroliga', pagina)['fin_confirmado'])
        # Una fase regular terminada no es una temporada terminada.
        pagina['data'] = pagina['data'][:1]
        self.assertFalse(proveedores.describir('euroliga', pagina)['fin_confirmado'])

    def test_otra_competicion_o_una_temporada_vacia_no_valen(self):
        for pagina in (muestra('eurocup-2026'), {'data': [], 'total': 0}, {'data': [{}]}):
            with self.assertRaises(ValueError):
                proveedores.describir('euroliga', pagina)


class Acb(unittest.TestCase):
    def test_hora_utc_y_club_en_lugar_del_equipo_de_la_temporada(self):
        n = proveedores.importar(None, 'acb', muestra('acb-2026'), OBSERVADO)
        citas = {e['nombres']['und']: e for e in publicacion.proyectar(n)['eventos']}
        self.assertEqual(inicio(citas['Surne Bilbao — Kids&Us Manresa']), ('2026-09-26', 'hora', '2026-09-26T16:00:00+00:00'))
        equipos = {r['id_externo'] for r in n['referencias'].values() if r['tipo_externo'] == 'equipo'}
        self.assertTrue({'4', '10'} <= equipos, equipos)
        self.assertFalse(equipos & {'4475', '4471'})
        self.assertEqual(n['fuentes']['acb']['url'], 'https://acb.com/es/calendario')

    def test_la_jornada_sin_horario_no_publica_su_fecha_de_relleno(self):
        pagina = muestra('acb-2026')
        ultima = pagina['rounds'][-1]['matches'][0]
        self.assertEqual((ultima['matchStatus'], ultima['startDateTime'][:10]), ('NOT_SCHEDULED', '2027-05-21'))
        citas = tarjetas(pagina, 'acb')
        self.assertEqual(sum(inicio(e)[0] is None for e in citas.values()), 2)
        ultima['matchStatus'] = 'POSTPONED'
        self.assertIn('aplazado', {e['programacion']['valor']['programacion'] for e in tarjetas(pagina, 'acb').values()})

    def test_solo_sirve_la_temporada_en_curso(self):
        texto = json.dumps(muestra('acb-2026'))
        with patch.object(liga.recogida, 'descargar', return_value=texto):
            self.assertEqual(proveedores.recoger('acb', temporada='2026')[1], liga.ACB.format(1))
            with self.assertRaisesRegex(ValueError, 'otra temporada'):
                proveedores.recoger('acb', temporada='2027')


class CopaAcb(unittest.TestCase):
    def copa(self):
        # La Supercopa real, con el número de la Copa: es la única copa cargada en la API.
        pagina = muestra('acb-supercopa-2026')
        pagina['selectedFilters']['competition'] = 2
        return pagina

    def test_rondas_por_subfase_y_plaza_por_decidir(self):
        pagina = self.copa()
        final = pagina['rounds'][-1]['matches'][0]
        final['homeTeamId'] = None
        citas = tarjetas(pagina, 'copa-acb')
        self.assertCountEqual([e['ronda_torneo']['nombre'] for e in citas.values()], ['Semifinales', 'Semifinales', 'Final'])
        self.assertEqual(sum(n.startswith('Por determinar — ') for n in citas), 1)
        with self.assertRaisesRegex(ValueError, 'otra competición'):
            proveedores.describir('copa-acb', muestra('acb-supercopa-2026'))

    def test_vacia_hasta_el_sorteo_espera_una_semana_sin_contar_error(self):
        vacia = {**self.copa(), 'teams': [], 'rounds': []}
        with tempfile.TemporaryDirectory() as tmp, operacion.abrir(db=Path(tmp) / 'a.db') as repo:
            def pasada(pagina, cuando):
                with patch.object(liga.recogida, 'descargar', return_value=json.dumps(pagina)) as pedir:
                    r = operacion.ejecutar(repo, cuando, colecciones=['copa-acb'], descubrimiento=True)
                return r, pedir
            r, pedir = pasada(vacia, '2026-12-28T12:00:00+00:00')
            self.assertEqual(pedir.call_args.args[0], 'https://api2.acb.com/api/seasondata/Calendar/season-calendar?competitionId=2')
            self.assertEqual((r[0]['estado'], r[0]['motivo']), ('omitida', 'aún sin publicar'))
            self.assertEqual(operacion.pendientes(repo, descubrimiento=True), [])
            self.assertEqual(pasada(vacia, '2026-12-30T12:00:00+00:00')[0], [])
            r, _ = pasada(self.copa(), '2027-01-11T12:00:00+00:00')
            self.assertEqual((r[0]['estado'], r[0]['citas']), ('activa', 3))

    def test_un_formato_roto_si_cuenta_como_fallo(self):
        with tempfile.TemporaryDirectory() as tmp, operacion.abrir(db=Path(tmp) / 'a.db') as repo:
            with patch.object(liga.recogida, 'descargar', return_value='{}'):
                r = operacion.ejecutar(repo, '2026-12-28T12:00:00+00:00', colecciones=['copa-acb'], descubrimiento=True)
            self.assertEqual(r[0]['estado'], 'fallida')


class Descubrimiento(unittest.TestCase):
    def test_en_enero_aun_se_encuentra_la_temporada_que_empezo_en_otono(self):
        self.assertEqual(proveedores.primer_ano('acb', date(2027, 1, 5)), 2026)
        self.assertEqual(proveedores.primer_ano('acb', date(2027, 7, 1)), 2027)
        self.assertEqual(proveedores.primer_ano('wta', date(2027, 1, 5)), 2027)

        class Repo:
            def descubrimiento(self, c): return None
            def temporadas(self, c=None): return []
            def comenzar_descubrimiento(self, *a): return {}
            def terminar_descubrimiento(self, *a, **k): pass
        for coleccion in ('euroliga', 'eurocup', 'acb'):
            self.assertEqual(temporadas.CATALOGO[coleccion][1:], (coleccion, 'temporada'))
            with patch.object(proveedores, 'recoger', side_effect=ValueError('fin')) as pedir:
                operacion.descubrir(Repo(), coleccion, '2027-01-05T12:00:00Z')
            self.assertEqual(pedir.call_args.kwargs['temporada'], '2026')


if __name__ == '__main__':
    unittest.main()
