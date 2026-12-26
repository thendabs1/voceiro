"""FotMob: horas de relleno, plazas sin decidir, temporada servida y respuesta comprimida."""

from datetime import date
import gzip
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch

from agenda import fotmob, proveedores, publicacion, recogida, temporadas


MUESTRAS = Path(__file__).with_name('muestras_calendario') / 'oficiales'
OBSERVADO = '2026-12-26T12:00:00+01:00'
PRIMERA, SEGUNDA = 'fotmob-primera-federacion', 'fotmob-segunda-federacion'


def pagina(proveedor, year='2026'):
    return fotmob.leer((MUESTRAS / f'{proveedor}-{year}.html').read_text(encoding='utf-8'), proveedor)


def tarjetas(datos, proveedor, observado=OBSERVADO):
    n = proveedores.importar(None, proveedor, datos, observado)
    return {e['nombres']['und']: e for e in publicacion.proyectar(n)['eventos']}


def inicio(tarjeta):
    i = tarjeta['programacion']['valor']['cuando']['inicio']
    return i['fecha'], i['hora_local']


def estado(tarjeta):
    return tarjeta['programacion']['valor']['programacion']


class Horas(unittest.TestCase):
    def test_primera_hora_de_madrid_y_medianoche_utc_solo_dia(self):
        citas = tarjetas(pagina(PRIMERA), PRIMERA)
        # Contrastada con el Diari de Tarragona: domingo 10/01 a las 20:30.
        self.assertEqual(inicio(citas['Real Jaén — Gimnàstic']), ('2027-01-10', '20:30:00'))
        self.assertEqual([inicio(e) for e in citas.values()].count(('2027-05-23', None)), 1)

    def test_segunda_la_hora_que_comparte_la_mayoria_es_relleno_si_falta_mucho(self):
        citas = tarjetas(pagina(SEGUNDA), SEGUNDA)
        self.assertEqual(inicio(citas['SD Amorebieta — Compostela']), ('2027-01-10', '12:00:00'))
        self.assertEqual(inicio(citas['Alcoyano — Valencia B']), ('2027-02-06', None))
        # A las 17:00 como el relleno, pero a menos de diez días: es la hora que fijó la RFEF.
        self.assertEqual(inicio(citas['Coruxo FC — CD Basconia']), ('2027-01-04', '17:00:00'))
        cerca = tarjetas(pagina(SEGUNDA), SEGUNDA, '2027-01-30T12:00:00+01:00')
        self.assertEqual(inicio(cerca['Alcoyano — Valencia B']), ('2027-02-06', '17:00:00'))
        # Los diez días se cuentan en Madrid: a las 00:30 del 27/01, en UTC aún es 26.
        self.assertEqual(inicio(tarjetas(pagina(SEGUNDA), SEGUNDA, '2027-01-26T23:30:00+00:00')['Alcoyano — Valencia B']), ('2027-02-06', '17:00:00'))
        self.assertEqual(inicio(tarjetas(pagina(SEGUNDA), SEGUNDA, '2027-01-26T22:30:00+00:00')['Alcoyano — Valencia B']), ('2027-02-06', None))
        # Jugado, la hora ya no es una previsión.
        datos = pagina(SEGUNDA)
        for p in datos['partidos']:
            p['jugado'] = True
        self.assertNotIn(None, {inicio(e)[1] for e in tarjetas(datos, SEGUNDA).values()})


class Citas(unittest.TestCase):
    def test_cancelado_aplazado_y_sin_marcadores(self):
        citas = tarjetas(pagina(SEGUNDA), SEGUNDA)
        self.assertEqual(estado(citas['SD Tarazona — CE Manresa']), 'cancelado')
        self.assertEqual(estado(citas['Alcoyano — Valencia B']), 'programado')
        # Supuesto: no hay ninguna muestra real de un aplazado sin fecha nueva.
        self.assertEqual(fotmob._estado({'cancelled': True, 'reason': {'longKey': 'postponed'}}), 'aplazado')
        self.assertNotRegex(json.dumps(pagina(SEGUNDA)), 'scoreStr|RedCards')

    def test_una_plaza_por_decidir_no_crea_cita_ni_equipo(self):
        datos = json.loads(json.dumps(pagina(PRIMERA, '2025')))
        for nombre in ('Winner SF 1', 'Loser SF 1', '1B', 'Belgium/Germany', 'TBD'):
            self.assertIsNone(fotmob._equipo({'name': nombre, 'id': '1983'})['id'], nombre)
        self.assertEqual(fotmob._equipo({'name': 'Celta Fortuna', 'id': '161743'})['id'], '161743')
        antes = len(tarjetas(datos, PRIMERA))
        datos['partidos'][-1]['local'] = {'nombre': 'Winner SF 1', 'id': None}
        self.assertEqual(len(tarjetas(datos, PRIMERA)), antes - 1)

    def test_grupo_y_ronda(self):
        rondas = {(e.get('ronda_torneo') or {}).get('nombre') for e in tarjetas(pagina(PRIMERA, '2025'), PRIMERA).values()}
        self.assertEqual(rondas, {'Grupo 1', 'Semifinales', 'Final'})
        self.assertEqual({(e.get('ronda_torneo') or {}).get('nombre') for e in tarjetas(pagina(PRIMERA), PRIMERA).values()}, {None})

    def test_un_equipo_es_el_mismo_en_las_dos_ligas(self):
        n = proveedores.importar(None, PRIMERA, pagina(PRIMERA), OBSERVADO)
        n = proveedores.importar(n, SEGUNDA, pagina(SEGUNDA), OBSERVADO)
        self.assertEqual(set(n['fuentes']), {'fotmob'})
        self.assertEqual({c for e in publicacion.proyectar(n)['entidades'].values() for c in e['codigos']},
                         {'primera-federacion', 'segunda-federacion'})


class Temporada(unittest.TestCase):
    def test_pide_comprimido_y_comprueba_el_ano_y_la_liga(self):
        html = (MUESTRAS / f'{SEGUNDA}-2026.html').read_text(encoding='utf-8')
        with patch.object(recogida, 'descargar', return_value=html) as pedir:
            _, url = proveedores.recoger(SEGUNDA, temporada='2026')
            self.assertEqual(url, 'https://www.fotmob.com/es/leagues/9138/fixtures?season=2026-2027')
            self.assertEqual(pedir.call_args.kwargs['maximo'], fotmob.MAX_BYTES)
            # FotMob contesta con la temporada en curso a la que aún no existe.
            with self.assertRaisesRegex(ValueError, 'otra temporada'):
                proveedores.recoger(SEGUNDA, temporada='2027')
            with self.assertRaisesRegex(ValueError, 'otra competición'):
                proveedores.recoger(PRIMERA, temporada='2026')
        for mala in ('<html></html>', '<script id="__NEXT_DATA__">{"props": {}}</script>'):
            with self.assertRaises(ValueError):
                fotmob.leer(mala, PRIMERA)

    def test_fin_solo_con_la_final_del_ascenso_jugada(self):
        d = proveedores.describir(PRIMERA, pagina(PRIMERA, '2025'))
        self.assertEqual((d['referencia'], d['fin'], d['fin_confirmado']), ('2025', '2026-06-30', True))
        datos = pagina(PRIMERA, '2025')
        datos['partidos'] = datos['partidos'][:1]
        self.assertFalse(proveedores.describir(PRIMERA, datos)['fin_confirmado'])
        self.assertFalse(proveedores.describir(PRIMERA, pagina(PRIMERA))['fin_confirmado'])

    def test_en_enero_busca_la_que_empezo_en_verano(self):
        self.assertEqual(proveedores.primer_ano(PRIMERA, date(2027, 1, 5)), 2026)
        self.assertEqual(temporadas.CATALOGO['segunda-federacion'][1:], (SEGUNDA, 'temporada'))


class Comprimida(unittest.TestCase):
    def test_descomprime_y_el_tope_cuenta_lo_descomprimido(self):
        def respuesta(texto):
            r = io.BytesIO(gzip.compress(texto.encode()))
            r.headers = {'content-encoding': 'gzip'}
            return r
        with patch.object(recogida, 'urlopen', side_effect=lambda *a, **k: respuesta('Ñ' * 100)):
            self.assertEqual(recogida.descargar('https://www.fotmob.com/x'), 'Ñ' * 100)
            with self.assertRaisesRegex(ValueError, 'demasiado grande'):
                recogida.descargar('https://www.fotmob.com/x', maximo=50)


if __name__ == '__main__':
    unittest.main()
