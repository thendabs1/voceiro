"""Estadísticas de citas: semanas, huecos, historia y subida, sin red."""
from copy import deepcopy
import contextlib
import io
import json
import unittest

from agenda import espn_tenis, estadisticas as est, feb
from agenda.competiciones import COMPETICIONES
from agenda.lectura import preparar
from agenda.publicacion import proyectar
from test_calendario_publicacion import AHORA, html_feb, tenis

LUNES = '2027-01-04'


def lectura(*citas, generado='2027-01-13T10:00:00+00:00', desde='2026-11-29'):
    """Cita: (competiciones, primer día, día siguiente al último, facetas de más)."""
    p = {'generado': generado, 'desde': desde, 'activos': [], 'facetas': []}
    for i, (codigos, inicio, fin, *extra) in enumerate(citas):
        p['activos'].append(['*', inicio, fin, f'e{i}'])
        p['facetas'] += [[f'e{i}', 'circuito', c] for c in codigos.split()] + [[f'e{i}', *x] for x in extra]
    return p


def pasada(p, historia=None):
    r = est.contar(p)
    h = est.actualizar(historia, r)
    return h, est.componer(h, r, p['generado'])


def semana(j, grupo, clave, lunes=LUNES):
    i = j['semanas'].index(lunes)
    return j[grupo][clave]['semanas'][i], j[grupo][clave]['dias'][i]


class Recuento(unittest.TestCase):
    def test_varios_dias_cuenta_una_vez_en_cada_semana_que_toca(self):
        _, j = pasada(lectura(('atp', '2027-01-08', '2027-01-13'), ('atp', '2027-01-20', '2027-01-21')))
        self.assertEqual(semana(j, 'competiciones', 'atp'), (1, [0, 0, 0, 0, 1, 1, 1]))
        self.assertEqual(semana(j, 'deportes', 'tenis', '2027-01-11'), (1, [1, 1, 0, 0, 0, 0, 0]))

    def test_tramos_partidos_por_meses_son_una_sola_cita(self):
        p = lectura(('dakar', '2027-01-30', '2027-02-01'))
        p['activos'].append(['*', '2027-02-01', '2027-02-03', 'e0'])
        self.assertEqual(est.contar(p)['competiciones']['dakar']['semanas'],
                         {'2027-01-25': [1, [0, 0, 0, 0, 0, 1, 1]], '2027-02-01': [1, [1, 1, 0, 0, 0, 0, 0]]})

    def test_prueba_de_dos_federaciones_no_se_duplica_en_el_deporte(self):
        _, j = pasada(lectura(('atletismo-fca atletismo-rfea', '2027-01-09', '2027-01-10')))
        self.assertEqual([semana(j, 'competiciones', c)[0] for c in ('atletismo-fca', 'atletismo-rfea')], [1, 1])
        self.assertEqual(semana(j, 'deportes', 'atletismo')[0], 1)

    def test_fuera_cursos_actos_y_fechas_pendientes(self):
        p = lectura(('', '2027-01-05', '2027-06-30', ('tema', 'deportes')),
                    ('atletismo-fga', '2027-01-09', '2027-01-10', ('actividad', 'formacion')),
                    ('atletismo-fga', '2027-01-09', '2027-01-10', ('actividad', 'control')),
                    ('primera', '', ''))
        r = est.contar(p)
        self.assertEqual({c: x['por_venir'] for c, x in r['competiciones'].items()}, {'atletismo-fga': 0})
        self.assertEqual(r['deportes'].keys(), {'atletismo'})
        self.assertEqual(r['deportes']['atletismo']['semanas'][LUNES][0], 1)

    def test_solo_los_dias_de_madrid(self):
        p = lectura(('nba', '2027-01-09', '2027-01-10'))
        p['activos'] = [['Europe/Madrid', '2027-01-09', '2027-01-10', 'e0'], ['Atlantic/Canary', '2027-01-08', '2027-01-09', 'e0']]
        self.assertEqual(est.contar(p)['competiciones']['nba']['semanas'], {LUNES: [1, [0, 0, 0, 0, 0, 1, 0]]})

    def test_hoy_es_el_de_madrid(self):
        self.assertEqual(est.contar(lectura(generado='2027-01-12T23:30:00+00:00'))['hoy'], '2027-01-13')

    def test_todo_deporte_del_catalogo_tiene_unidad(self):
        self.assertEqual({x['deporte'] for x in COMPETICIONES.values()}, est.UNIDADES.keys())

    def test_lectura_real_descuenta_las_canceladas(self):
        n = feb.importar(espn_tenis.importar(None, tenis(), 'wta', AHORA), html_feb(), AHORA)
        publica = proyectar(n, sorted(n['fuentes']), AHORA)
        def cuentas(datos):
            r = est.contar(preparar(datos))
            return {c: (sum(s[0] for s in x['semanas'].values()), x['fuentes']) for c, x in r['competiciones'].items()}
        antes = cuentas(publica)
        # Un torneo en dos semanas. El importador directo de la FEB no asigna competición: no cuenta.
        self.assertEqual(antes, {'wta': (2, {'espn-wta'})})
        cancelada = deepcopy(publica)
        for e in cancelada['eventos']:
            e['programacion']['valor']['programacion'] = 'cancelado'
        self.assertEqual(cuentas(cancelada), {})


class Huecos(unittest.TestCase):
    def test_sin_calendario_es_null_y_sin_citas_es_cero(self):
        _, j = pasada(lectura(('primera', '2027-01-04', '2027-01-05'), ('primera', '2027-01-25', '2027-01-26')))
        self.assertEqual(len(j['semanas']), 28)
        self.assertEqual(j['semanas'][6], '2027-01-11')
        self.assertEqual(j['competiciones']['primera']['semanas'][4:11], [None, 1, 0, 0, 1, None, None])
        self.assertEqual((j['competiciones']['primera']['desde'], j['competiciones']['primera']['hasta']), (LUNES, '2027-01-25'))
        # Publicado hasta el lunes: del martes en adelante no se sabe.
        self.assertEqual(semana(j, 'competiciones', 'primera', '2027-01-25'), (1, [1] + [None] * 6))

    def test_desde_que_se_sigue_lo_anterior_a_la_primera_es_cero(self):
        _, j = pasada(lectura(('motogp', '2027-02-05', '2027-02-08')))
        self.assertEqual(j['competiciones']['motogp']['semanas'][4:11], [None, None, 0, 0, 0, 1, None])

    def test_acabada_y_por_venir(self):
        _, j = pasada(lectura(('f2', '2026-12-04', '2026-12-07'), ('f1', '2027-01-13', '2027-01-14')))
        self.assertEqual((j['competiciones']['f2']['por_venir'], j['competiciones']['f1']['por_venir']), (0, 1))
        self.assertEqual(j['competiciones']['f2']['hasta'], '2026-12-06')
        self.assertEqual(j['deportes']['motor']['competiciones'], ['f1', 'f2'])


class Historia(unittest.TestCase):
    PARTIDO = ('primera', '2027-01-09', '2027-01-10', ('fuente', 'fotmob'))

    def test_guarda_solo_semanas_acabadas_y_no_cambia_la_recibida(self):
        h, _ = pasada(lectura(self.PARTIDO, ('primera', '2027-01-12', '2027-01-13')))
        self.assertEqual(h['competiciones']['primera']['semanas'], {LUNES: [1, [0, 0, 0, 0, 0, 1, 0]]})
        copia = deepcopy(h)
        pasada(lectura(self.PARTIDO, self.PARTIDO, generado='2027-01-20T10:00:00+00:00', desde='2026-12-06'), h)
        self.assertEqual(h, copia)

    def test_corrige_lo_reciente_y_congela_lo_antiguo(self):
        h, _ = pasada(lectura(self.PARTIDO, self.PARTIDO))
        h, _ = pasada(lectura(self.PARTIDO, generado='2027-01-20T10:00:00+00:00', desde='2026-12-06'), h)
        self.assertEqual(h['competiciones']['primera']['semanas'][LUNES][0], 1)
        # La semana empieza antes de lo que la lectura conserva entero: podría faltar algo.
        h, _ = pasada(lectura(self.PARTIDO, self.PARTIDO, self.PARTIDO, ('primera', '2027-02-27', '2027-02-28'),
                              generado='2027-02-19T10:00:00+00:00', desde='2027-01-05'), h)
        self.assertEqual(h['competiciones']['primera']['semanas'][LUNES][0], 1)
        self.assertEqual(h['deportes']['futbol']['semanas'][LUNES][0], 1)
        self.assertEqual(h['competiciones']['primera']['semanas']['2027-02-08'][0], 0)

    def test_si_la_fuente_deja_de_servirla_no_se_pierde(self):
        dos = ('atletismo-fca atletismo-rfea', '2027-01-09', '2027-01-10')
        h, _ = pasada(lectura(dos, ('atletismo-fca', '2027-01-10', '2027-01-11'), ('atletismo-rfea', '2027-01-08', '2027-01-09')))
        self.assertEqual(h['deportes']['atletismo']['semanas'][LUNES][0], 3)
        solo = ('atletismo-rfea', '2027-01-09', '2027-01-10')
        for sin_fca in (lectura(solo, ('atletismo-rfea', '2027-01-08', '2027-01-09')), lectura()):
            h2, j = pasada(sin_fca, h)
            self.assertEqual(semana(j, 'competiciones', 'atletismo-fca'), (2, [0, 0, 0, 0, 0, 1, 1]))
            self.assertEqual(semana(j, 'deportes', 'atletismo'), (3, [0, 0, 0, 0, 1, 1, 1]))
            self.assertEqual(j['competiciones']['atletismo-fca']['hasta'], '2027-01-10')

    def test_se_nota_cuando_entra_una_fuente_o_una_competicion(self):
        h, _ = pasada(lectura(self.PARTIDO))
        otro = ('primera', '2027-01-16', '2027-01-17', ('fuente', 'laliga'))
        _, j = pasada(lectura(self.PARTIDO, otro, ('segunda', '2027-01-09', '2027-01-10', ('fuente', 'fotmob')),
                              generado='2027-01-20T10:00:00+00:00', desde='2026-12-06'), h)
        self.assertEqual(j['historia_desde'], '2027-01-13')
        self.assertEqual(j['competiciones']['primera']['alta'], '2027-01-13')
        self.assertEqual(j['competiciones']['primera']['fuentes'], {'fotmob': '2027-01-13', 'laliga': '2027-01-20'})
        self.assertEqual(j['competiciones']['segunda']['alta'], '2027-01-20')

    def test_historia_de_otra_version_se_rechaza(self):
        with self.assertRaises(ValueError):
            est.actualizar({'version': 2}, est.contar(lectura()))


class ErrorR2(Exception):
    def __init__(self, codigo):
        super().__init__(codigo)
        self.response = {'Error': {'Code': codigo}}


class R2Falso:
    def __init__(self, fallo=None):
        self.objetos, self.fallo, self.orden = {}, fallo, []

    def get_object(self, Bucket, Key):
        if self.fallo or Key not in self.objetos:
            raise ErrorR2(self.fallo or 'NoSuchKey')
        return {'Body': io.BytesIO(self.objetos[Key])}

    def put_object(self, Bucket, Key, Body, **_):
        self.orden.append(Key)
        self.objetos[Key] = Body


class Subida(unittest.TestCase):
    def publicar(self, p, cliente):
        salida = io.StringIO()
        with contextlib.redirect_stdout(salida):
            est.publicar(p, cliente)
        return salida.getvalue()

    def test_la_historia_se_lee_se_amplia_y_va_antes(self):
        cliente = R2Falso()
        self.publicar(lectura(Historia.PARTIDO), cliente)
        self.assertEqual(cliente.orden, [est.JSON_HISTORIA, est.JSON_PUBLICO])
        self.publicar(lectura(generado='2027-02-24T10:00:00+00:00', desde='2027-01-10'), cliente)
        h = json.loads(cliente.objetos[est.JSON_HISTORIA])
        self.assertEqual((h['desde'], h['competiciones']['primera']['semanas'][LUNES][0]), ('2027-01-13', 1))

    def test_si_no_se_puede_leer_la_historia_no_se_pisa(self):
        cliente = R2Falso('InternalError')
        self.assertIn('::warning::', self.publicar(lectura(Historia.PARTIDO), cliente))
        self.assertEqual(cliente.orden, [])


if __name__ == '__main__':
    unittest.main()
