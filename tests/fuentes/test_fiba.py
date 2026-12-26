"""FIBA: días sin hora, cruces sin decidir, terceros partidos y edición servida."""

from datetime import date
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from agenda import deporte, oficial_fiba, operacion, proveedores, publicacion, recogida


MUESTRAS = Path(__file__).with_name('muestras_calendario') / 'oficiales'
OBSERVADO = '2026-12-26T12:00:00+01:00'
MUNDIAL, BCL = 'fiba-clasificacion-mundial', 'fiba-bcl'
EUROLIGA, EUROBASKET = 'fiba-euroliga-femenina', 'fiba-eurobasket-femenino'
YEAR = {MUNDIAL: '2027', BCL: '2026', EUROLIGA: '2025', EUROBASKET: '2027'}


def html(proveedor):
    return (MUESTRAS / f'{proveedor}-{YEAR[proveedor]}.html').read_text(encoding='utf-8')


def con(proveedor, cambio):
    """La muestra con `cambio` aplicado a cada partido."""
    partidos = oficial_fiba._partidos(html(proveedor))
    for j in partidos:
        cambio(j)
    trozo = json.dumps('{"games":' + json.dumps(partidos, separators=(',', ':')) + '}')
    return oficial_fiba.leer(f'<script>self.__next_f.push([1,{trozo}])</script>', proveedor)


def tarjetas(datos, proveedor):
    n = proveedores.importar(None, proveedor, datos, OBSERVADO)
    return {e['nombres']['und']: e for e in publicacion.proyectar(n)['eventos']}


def inicio(tarjeta):
    i = tarjeta['programacion']['valor']['cuando']['inicio']
    return i['fecha'], i['hora_local'], i['zona']


class Citas(unittest.TestCase):
    def test_sin_hora_solo_el_dia_y_paises_en_espanol(self):
        citas = tarjetas(oficial_fiba.leer(html(MUNDIAL), MUNDIAL), MUNDIAL)
        self.assertEqual(inicio(citas['Portugal — España']), ('2027-02-26', None, None))
        self.assertEqual(inicio(citas['España — Montenegro']), ('2027-03-01', None, None))
        self.assertEqual(citas['España — Montenegro']['ronda_torneo'],
                         {'codigo': '2nd Round', 'nombre': 'Segunda fase, grupo I'})

    def test_hora_utc_en_la_zona_de_la_sede(self):
        citas = tarjetas(oficial_fiba.leer(html(BCL), BCL), BCL)
        self.assertEqual(inicio(citas['UCAM Murcia — Windrose Giants Antwerp']), ('2027-01-06', '20:30:00', 'Europe/Madrid'))
        self.assertEqual(citas['UCAM Murcia — Windrose Giants Antwerp']['lugar']['valor'],
                         {'nombre': 'Palacio de los Deportes', 'municipio_literal': 'Murcia', 'pais_literal': 'España'})

    def test_el_dia_es_el_de_la_sede_y_sin_fecha_no_se_inventa(self):
        datos = con(EUROBASKET, lambda j: j.update(
            teamA={'organisationId': 138, 'shortName': 'Spain'}, teamB={'organisationId': 22, 'shortName': 'Belgium'}))
        # En UTC son las 21:00 del día anterior.
        self.assertEqual([p['inicio'] for p in datos['partidos']], ['2027-06-16', '2027-06-27'])
        # También al empezar la edición: las 00:30 en Atenas son la víspera en UTC.
        datos = con(BCL, lambda j: j.update(ianaTimeZone='Europe/Athens', gameDateTimeUTC='2027-01-05T22:30:00'))
        self.assertEqual(proveedores.describir(BCL, datos)['inicio'], '2027-01-06')
        datos = con(MUNDIAL, lambda j: j.update(gameDateTime='0001-01-01T00:00:00', statusCode='INIT'))
        e = tarjetas(datos, MUNDIAL)['Portugal — España']['programacion']['valor']
        self.assertEqual((e['cuando']['inicio']['precision'], e['programacion']), ('desconocida', 'desconocido'))

    def test_un_aplazado_ya_resuelto_no_sigue_aplazado(self):
        pendiente = con(BCL, lambda j: j.update(isPostponed=True))
        self.assertEqual({p['aplazado'] for p in pendiente['partidos']}, {True})
        resuelto = con(BCL, lambda j: j.update(isPostponed=True, statusCode='VALID'))
        self.assertEqual({p['aplazado'] for p in resuelto['partidos'] if p['jugado']}, {False})

    def test_sin_marcadores_ni_id_de_temporada(self):
        datos = oficial_fiba.leer(html(EUROLIGA), EUROLIGA)
        self.assertNotRegex(json.dumps(datos), 'core|teamId')
        self.assertIn({'nombre': 'Spar Girona', 'id': '65758'}, [p['visitante'] for p in datos['partidos']])


class SinDecidir(unittest.TestCase):
    def test_sin_equipos_no_hay_citas(self):
        self.assertEqual(len(oficial_fiba._partidos(html(BCL))), 9)
        self.assertEqual({p['fase'] for p in oficial_fiba.leer(html(BCL), BCL)['partidos']}, {'Play-ins'})
        with self.assertRaises(deporte.SinPublicar):
            proveedores.describir(EUROBASKET, oficial_fiba.leer(html(EUROBASKET), EUROBASKET))

    def test_el_tercer_partido_solo_con_la_serie_empatada(self):
        def serie(*marcadores):
            def cambio(j):
                i = 'ABC'.index(j['gameNumber'])
                if j['round']['roundName'] == 'Play-ins' and i < len(marcadores):
                    j.update(statusCode='VALID', teamAScore=marcadores[i][0], teamBScore=marcadores[i][1])
            return len(con(BCL, cambio)['partidos'])
        self.assertEqual(serie(), 2)
        self.assertEqual(serie((80, 70)), 2)
        # El segundo se juega en la otra cancha: gana «A» en los dos, un triunfo cada uno.
        self.assertEqual(serie((80, 70), (80, 70)), 3)
        self.assertEqual(serie((80, 70), (70, 80)), 2)
        self.assertEqual(serie((80, 70), (80, 70), (80, 70)), 3)
        # En la temporada acabada, las series 2-0 ya no traen el tercero.
        self.assertEqual(len(oficial_fiba.leer(html(EUROLIGA), EUROLIGA)['partidos']), 6)


    def test_un_acabado_sin_ganador_claro_no_se_interpreta(self):
        for a, b in ((0, 0), ('100', '90')):
            with self.subTest(a=a), self.assertRaisesRegex(ValueError, 'sin ganador'):
                con(BCL, lambda j: j.update(statusCode='VALID', teamAScore=a, teamBScore=b) if j['gameNumber'] == 'A' else None)

    def test_equipos_vacios_son_otro_formato_y_no_un_sorteo_pendiente(self):
        with self.assertRaisesRegex(ValueError, 'otro formato'):
            con(BCL, lambda j: j.update(teamA={}, teamB={}))
        with self.assertRaisesRegex(ValueError, 'otro formato'):
            con(EUROBASKET, lambda j: j.update(teamA={}))  # El otro lado sigue sin decidir.


class Pasadas(unittest.TestCase):
    def pasadas(self, *pasos):
        """Cada paso (hora, página) en la misma base: estados de la pasada y citas publicadas."""
        salida = []
        with tempfile.TemporaryDirectory() as d:
            for ahora, datos in pasos:
                with patch.object(proveedores, 'recoger', return_value=(datos, 'https://x')), \
                        operacion.abrir(db=d + '/a.db') as repo:
                    r = operacion.ejecutar(repo, ahora, colecciones=['bcl'], descubrimiento=not salida)
                    n = (repo.cargar_calendario() or {}).get('nucleo')
                    salida.append(([x['estado'] for x in r], len(publicacion.proyectar(n)['eventos']) if n else 0))
        return salida

    def serie(self, *marcadores, sin_tercero=False):
        def cambio(j):
            i = 'ABC'.index(j['gameNumber'])
            if j['round']['roundName'] == 'Play-ins' and i < len(marcadores):
                j.update(statusCode='VALID', teamAScore=marcadores[i][0], teamBScore=marcadores[i][1])
        datos = con(BCL, cambio)
        if sin_tercero:
            self.assertTrue(datos['sobran'])
            datos['sobran'] = []
        return datos

    def test_corregir_un_empate_a_uno_retira_el_tercero_y_vuelve_si_hace_falta(self):
        empate, resuelta = ((80, 70), (80, 70)), ((80, 70), (70, 80))
        pasos = self.pasadas(('2027-01-08T12:00:00+00:00', self.serie(*empate)), ('2027-01-09T12:00:00+00:00', self.serie(*resuelta)),
            # FIBA acaba borrándolo: sigue retirado y no cuenta como ausente.
            ('2027-01-12T12:00:00+00:00', self.serie(*resuelta, sin_tercero=True)), ('2027-01-15T12:00:00+00:00', self.serie(*empate)))
        self.assertEqual([n for _, n in pasos], [3, 2, 2, 3])
        self.assertNotIn('fallida', sum((e for e, _ in pasos), []))

    def test_otra_ausencia_sigue_siendo_un_fallo(self):
        empate = self.serie((80, 70), (80, 70))
        # El segundo vuelve a «sin jugar»: eso no acredita que el tercero sobre.
        dudosa = self.pasadas(('2027-01-08T12:00:00+00:00', empate), ('2027-01-09T12:00:00+00:00', self.serie((80, 70))))
        self.assertEqual(dudosa[1], (['fallida'], 3))
        recortada = {**empate, 'partidos': empate['partidos'][:-1]}
        pasos = self.pasadas(('2027-01-08T12:00:00+00:00', empate), ('2027-01-09T12:00:00+00:00', recortada))
        self.assertEqual(pasos[1], (['fallida'], 3))

    def test_un_fin_imposible_falla_solo_en_su_competicion(self):
        datos = oficial_fiba.leer(html(BCL), BCL)
        datos.update(fin='', cerrada=True, partidos=[{**p, 'jugado': True} for p in datos['partidos']])
        self.assertEqual(self.pasadas(('2027-01-08T12:00:00+00:00', datos)), [(['fallida'], 0)])


class Edicion(unittest.TestCase):
    def test_pide_comprimido_y_comprueba_edicion_y_torneo(self):
        with patch.object(recogida, 'descargar', return_value=html(EUROLIGA)) as pedir:
            _, url = proveedores.recoger(EUROLIGA, temporada='2025')
            self.assertEqual(url, 'https://www.fiba.basketball/en/events/euroleague-women-25-26/games')
            self.assertEqual(pedir.call_args.args[1], {'Accept-Encoding': 'gzip'})
            with self.assertRaisesRegex(ValueError, 'otra temporada'):
                proveedores.recoger(EUROLIGA, temporada='2026')
            with self.assertRaisesRegex(ValueError, 'otra competición'):
                proveedores.recoger(BCL, temporada='2025')
            with self.assertRaisesRegex(ValueError, 'sin dar de alta'):
                proveedores.recoger(EUROBASKET, temporada='2029')
        for mala in ('<html></html>', '<script>self.__next_f.push([1,"\\"games\\":[{\\"gameId\\":1}]"])</script>'):
            with self.assertRaises(ValueError):
                oficial_fiba.leer(mala, BCL)

    def test_acaba_cuando_fiba_cierra_el_torneo(self):
        d = proveedores.describir(EUROLIGA, oficial_fiba.leer(html(EUROLIGA), EUROLIGA))
        self.assertEqual((d['referencia'], d['etiqueta'], d['fin'], d['fin_confirmado']), ('2025', '2025/26', '2026-04-19', True))
        d = proveedores.describir(BCL, oficial_fiba.leer(html(BCL), BCL))
        self.assertEqual((d['referencia'], d['fin'], d['fin_confirmado']), ('2026', None, False))
        self.assertEqual(proveedores.describir(MUNDIAL, oficial_fiba.leer(html(MUNDIAL), MUNDIAL))['etiqueta'], '2027')

    def test_que_anos_se_buscan(self):
        self.assertEqual(proveedores.ediciones(MUNDIAL), {'2027'})
        self.assertIsNone(proveedores.ediciones(BCL))
        self.assertEqual(proveedores.primer_ano(BCL, date(2027, 1, 5)), 2026)


if __name__ == '__main__':
    unittest.main()
