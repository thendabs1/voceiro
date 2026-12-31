"""Estadísticas de citas: semanas, huecos, historia y subida, sin red."""
from copy import deepcopy
import contextlib
from datetime import date
import io
import json
import unittest

from agenda import estadisticas as est
from agenda.competiciones import COMPETICIONES
from agenda.lectura import preparar
from agenda.publicacion import proyectar
from test_adaptadores_deportivos import OBSERVADO, importar

LUNES = '2027-01-04'


def lectura(*citas, generado='2027-01-13T10:00:00+00:00', desde='2026-11-29', hasta='2028-01-15', inactivas=()):
    """Cita: (competiciones, primer día, día siguiente al último, facetas de más). ('id', x) le da identificador."""
    p = {'generado': generado, 'desde': desde, 'hasta': hasta, 'eventos': [], 'activos': [], 'facetas': []}
    for n, (codigos, inicio, fin, *extra) in enumerate(citas):
        i = dict(extra).get('id', f'e{n}')
        p['eventos'].append([i, '', 0, '{}', '{}'])
        if i not in inactivas:
            p['activos'].append(['*', inicio, fin, i])
        p['facetas'] += [[i, 'circuito', c] for c in codigos.split()] + [[i, *x] for x in extra if x[0] != 'id']
    return p


def despues(*citas, dia='2027-01-20', desde='2026-12-06', **k):
    return lectura(*citas, generado=dia + 'T10:00:00+00:00', desde=desde, **k)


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
        self.assertEqual(semana(j, 'competiciones', 'atp'), (1, [None] * 4 + [1, 1, 1]))
        self.assertEqual(semana(j, 'deportes', 'tenis', '2027-01-11'), (1, [1, 1, 0, 0, 0, 0, 0]))
        self.assertEqual(semana(j, 'deportes', 'tenis', '2027-01-18'), (1, [0, 0, 1] + [None] * 4))

    def test_tramos_partidos_por_meses_son_una_sola_cita(self):
        p = lectura(('dakar', '2027-01-30', '2027-02-01'))
        p['activos'].append(['*', '2027-02-01', '2027-02-03', 'e0'])
        _, j = pasada(p)
        self.assertEqual(semana(j, 'competiciones', 'dakar', '2027-01-25'), (1, [0, 0, 0, 0, 0, 1, 1]))
        self.assertEqual(semana(j, 'competiciones', 'dakar', '2027-02-01'), (1, [1, 1] + [None] * 5))
        self.assertEqual(j['competiciones']['dakar']['por_venir'], 1)

    def test_prueba_de_dos_federaciones_no_se_duplica_en_el_deporte(self):
        _, j = pasada(lectura(('atletismo-fca atletismo-rfea', '2027-01-09', '2027-01-10')))
        self.assertEqual([semana(j, 'competiciones', c)[0] for c in ('atletismo-fca', 'atletismo-rfea')], [1, 1])
        self.assertEqual(semana(j, 'deportes', 'atletismo')[0], 1)

    def test_fuera_cursos_actos_y_fechas_pendientes(self):
        p = lectura(('', '2027-01-05', '2027-06-30', ('tema', 'deportes')),
                    ('atletismo-fga', '2027-01-09', '2027-01-10', ('actividad', 'formacion')),
                    ('atletismo-fga', '2027-01-09', '2027-01-10', ('actividad', 'control')),
                    ('primera', '', ''))
        _, j = pasada(p)
        self.assertEqual({c: x['por_venir'] for c, x in j['competiciones'].items()}, {'atletismo-fga': 0})
        self.assertEqual(j['deportes'].keys(), {'atletismo'})
        self.assertEqual(semana(j, 'deportes', 'atletismo')[0], 1)

    def test_solo_los_dias_de_madrid(self):
        p = lectura(('nba', '2027-01-09', '2027-01-10'))
        p['activos'] = [['Europe/Madrid', '2027-01-09', '2027-01-10', 'e0'], ['Atlantic/Canary', '2027-01-08', '2027-01-09', 'e0']]
        self.assertEqual(est.contar(p)['citas']['e0']['dias'], {'2027-01-09'})

    def test_hoy_es_el_de_madrid(self):
        self.assertEqual(est.contar(lectura(generado='2027-01-12T23:30:00+00:00'))['hoy'], '2027-01-13')

    def test_todo_deporte_del_catalogo_tiene_unidad(self):
        self.assertEqual({x['deporte'] for x in COMPETICIONES.values()}, est.UNIDADES.keys())

    def test_fuera_de_los_limites_publicos_no_cuenta(self):
        # Los tramos llegan hasta fin de mes; la API, no.
        _, j = pasada(lectura(('primera', '2026-11-02', '2026-11-03'), ('atp', '2026-11-27', '2026-12-01'),
                              ('atp', '2028-01-13', '2028-01-20'), ('atp', '2028-01-15', '2028-01-16')))
        self.assertEqual(j['competiciones'].keys(), {'atp'})
        self.assertEqual([j['competiciones']['atp'][k] for k in ('desde', 'hasta', 'por_venir')],
                         ['2026-11-29', '2028-01-14', 1])

    def test_torneo_real_y_su_cancelacion(self):
        publica = proyectar(importar('espn-wta'), ['espn-wta'], OBSERVADO)
        torneo, = publica['eventos']
        cuando = torneo['programacion']['valor']['cuando']
        h, j = pasada(preparar(publica))
        wta = j['competiciones']['wta']
        self.assertEqual((wta['desde'], wta['hasta']), (cuando['inicio']['fecha'], cuando['fin']['fecha']))
        self.assertEqual({n for n in wta['semanas'] if n}, {1})
        self.assertEqual(sum(n or 0 for d in wta['dias'] if d for n in d),
                         (date.fromisoformat(wta['hasta']) - date.fromisoformat(wta['desde'])).days + 1)
        self.assertEqual(wta['fuentes'].keys(), {'espn-wta'})
        torneo['programacion']['valor']['programacion'] = 'cancelado'
        r = est.contar(preparar(publica))
        self.assertEqual((r['citas'], r['inactivas']), ({}, {torneo['id']}))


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

    def test_semana_acabada_no_pone_ceros_despues_de_la_ultima(self):
        _, j = pasada(lectura(('primera', LUNES, '2027-01-05')))
        self.assertEqual(semana(j, 'competiciones', 'primera'), (1, [1] + [None] * 6))
        self.assertEqual(semana(j, 'deportes', 'futbol'), (1, [1] + [None] * 6))

    def test_un_paron_sin_calendario_no_se_rellena_con_ceros(self):
        h, _ = pasada(lectura(Historia.PARTIDO))
        _, j = pasada(despues(('primera', '2027-03-20', '2027-03-21'), dia='2027-03-10', desde='2027-01-24'), h)
        self.assertEqual(j['competiciones']['primera']['semanas'][:9], [None] * 6 + [0, 1, None])
        # Entre dos temporadas: el calendario nuevo se conoció el día 20.
        h, _ = pasada(lectura(('f2', '2026-12-04', '2026-12-07')))
        _, j = pasada(despues(('f2', '2026-12-04', '2026-12-07'), ('f2', '2027-01-30', '2027-01-31')), h)
        self.assertEqual(j['semanas'][0], '2026-12-07')
        self.assertEqual(j['competiciones']['f2']['semanas'][:9], [None] * 6 + [0, 1, None])
        self.assertEqual(semana(j, 'competiciones', 'f2', '2027-01-18')[1], [None, None, 0, 0, 0, 0, 0])

    def test_un_cero_que_se_conocia_se_conserva(self):
        h, _ = pasada(lectura(('acb', '2027-01-09', '2027-01-10'), ('acb', '2027-01-30', '2027-01-31')))
        _, j = pasada(despues(('acb', '2027-01-30', '2027-01-31'), ('acb', '2027-01-09', '2027-01-10'), dia='2027-01-27', desde='2026-12-13'), h)
        self.assertEqual(semana(j, 'competiciones', 'acb', '2027-01-18'), (0, [0] * 7))


class Historia(unittest.TestCase):
    PARTIDO = ('primera', '2027-01-09', '2027-01-10', ('fuente', 'fotmob'), ('id', 'x'))

    def citas(self, h, codigo='primera', lunes=LUNES):
        return h['competiciones'][codigo]['semanas'].get(lunes, [None])[0]

    def test_llega_a_la_semana_actual_y_no_cambia_la_recibida(self):
        h, _ = pasada(lectura(self.PARTIDO, ('primera', '2027-01-12', '2027-01-13'), ('primera', '2027-01-23', '2027-01-24')))
        self.assertEqual({s: v[0] for s, v in h['competiciones']['primera']['semanas'].items()}, {LUNES: 1, '2027-01-11': 1})
        copia = deepcopy(h)
        pasada(despues(self.PARTIDO), h)
        self.assertEqual(h, copia)

    def test_aplazada_o_cancelada_despues_de_acabar_la_semana(self):
        h, _ = pasada(lectura(self.PARTIDO))
        movido = ('primera', '2027-01-16', '2027-01-17', *self.PARTIDO[3:])
        h2, j = pasada(despues(movido), h)
        self.assertEqual([self.citas(h2), self.citas(h2, lunes='2027-01-11')], [0, 1])
        self.assertEqual(semana(j, 'deportes', 'futbol')[0], 0)
        otro = ('primera', '2027-01-23', '2027-01-24')
        h2, j = pasada(despues(self.PARTIDO, otro, inactivas={'x'}), h)
        self.assertEqual((self.citas(h2), semana(j, 'deportes', 'futbol')[0]), (0, 0))
        # Adelantado a una semana que ya había acabado.
        h2, _ = pasada(despues(('primera', '2026-12-30', '2026-12-31', *self.PARTIDO[3:])), h)
        self.assertEqual([self.citas(h2), self.citas(h2, lunes='2026-12-28')], [0, 1])

    def test_congela_las_semanas_que_la_lectura_ya_no_trae_enteras(self):
        h, _ = pasada(lectura(self.PARTIDO, ('primera', '2027-01-10', '2027-01-11')))
        fijo = deepcopy(h['competiciones']['primera']['semanas'][LUNES])
        h, _ = pasada(despues(self.PARTIDO, ('primera', '2027-02-27', '2027-02-28'), dia='2027-02-19', desde='2027-01-05'), h)
        self.assertEqual(h['competiciones']['primera']['semanas'][LUNES], fijo)
        self.assertEqual(h['deportes']['futbol']['semanas'][LUNES], fijo)
        self.assertEqual(min(h['citas']), '2027-01-11')

    def test_si_la_fuente_deja_de_servirla_no_se_pierde(self):
        fca, rfea = ('fuente', 'fca'), ('fuente', 'rfea')
        h, _ = pasada(lectura(('atletismo-fca atletismo-rfea', '2027-01-09', '2027-01-10', fca, rfea, ('id', 'dos')),
                              ('atletismo-fca', '2027-01-10', '2027-01-11', fca, ('id', 'c')),
                              ('atletismo-rfea', '2027-01-08', '2027-01-09', rfea, ('id', 'r'))))
        self.assertEqual(h['deportes']['atletismo']['semanas'][LUNES][0], 3)
        solo = [('atletismo-rfea', '2027-01-09', '2027-01-10', rfea, ('id', 'dos')),
                ('atletismo-rfea', '2027-01-08', '2027-01-09', rfea, ('id', 'r'))]
        for quedan in (solo, [('primera', '2027-01-23', '2027-01-24')]):
            # Dos pasadas: lo conservado se vuelve a conservar.
            h2, _ = pasada(lectura(*quedan), h)
            h2, j = pasada(lectura(*quedan), h2)
            self.assertEqual(semana(j, 'competiciones', 'atletismo-fca'), (2, [None] * 5 + [1, 1]))
            self.assertEqual(semana(j, 'deportes', 'atletismo'), (3, [None] * 4 + [1, 1, 1]))
            self.assertEqual(j['competiciones']['atletismo-fca']['hasta'], '2027-01-10')

    def test_lo_que_desaparece_y_lo_nuevo_suman_en_el_deporte(self):
        h, _ = pasada(lectura(*[('primera', '2027-01-09', '2027-01-10', ('id', i)) for i in 'ab']))
        _, j = pasada(despues(*[('segunda', '2027-01-10', '2027-01-11', ('id', i)) for i in 'cde']), h)
        self.assertEqual(semana(j, 'deportes', 'futbol'), (5, [None] * 5 + [2, 3]))

    def test_cambio_de_proveedor_no_cuenta_dos_veces(self):
        def de(fuente, *dias):
            return [('primera', f'2027-01-{d:02}', f'2027-01-{d + 1:02}', ('fuente', fuente), ('id', f'{fuente}{d}')) for d in dias]
        h, _ = pasada(lectura(*de('laliga', 7, 8, 9)))
        self.assertEqual(self.citas(pasada(lectura(*de('fotmob', 7, 8, 9)), h)[0]), 3)
        # El nuevo solo trae una parte de lo ya jugado: vale la lista completa.
        self.assertEqual(self.citas(pasada(lectura(*de('fotmob', 9)), h)[0]), 3)
        # La misma fuente retira dos: es una corrección.
        self.assertEqual(self.citas(pasada(lectura(*de('laliga', 9)), h)[0]), 1)

    def test_al_dejar_de_verse_no_inventa_ceros(self):
        h, _ = pasada(lectura(self.PARTIDO, ('primera', '2027-01-16', '2027-01-17'), ('primera', '2027-02-20', '2027-02-21')))
        _, j = pasada(despues(('acb', '2027-01-23', '2027-01-24'), dia='2027-01-27', desde='2026-12-13'), h)
        self.assertEqual(semana(j, 'competiciones', 'primera', '2027-01-11'), (1, [0, 0, 0, 0, 0, 1, 0]))
        self.assertIsNone(semana(j, 'competiciones', 'primera', '2027-01-18')[0])

    def test_se_nota_cuando_entra_una_fuente_o_una_competicion(self):
        h, _ = pasada(lectura(self.PARTIDO))
        otro = ('primera', '2027-01-16', '2027-01-17', ('fuente', 'laliga'))
        _, j = pasada(despues(self.PARTIDO, otro, ('segunda', '2027-01-09', '2027-01-10', ('fuente', 'fotmob'))), h)
        self.assertEqual(j['historia_desde'], '2027-01-13')
        self.assertEqual(j['competiciones']['primera']['alta'], '2027-01-13')
        self.assertEqual(j['competiciones']['primera']['fuentes'], {'fotmob': '2027-01-13', 'laliga': '2027-01-20'})
        self.assertEqual(j['competiciones']['segunda']['alta'], '2027-01-20')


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
        self.publicar(despues(('acb', '2027-02-27', '2027-02-28'), dia='2027-02-24', desde='2027-01-10'), cliente)
        h = json.loads(cliente.objetos[est.JSON_HISTORIA])
        self.assertEqual((h['desde'], h['competiciones']['primera']['semanas'][LUNES][0]), ('2027-01-13', 1))

    def test_ante_una_historia_o_una_lectura_rara_no_escribe(self):
        cliente = R2Falso()
        self.publicar(lectura(Historia.PARTIDO), cliente)
        buena = cliente.objetos[est.JSON_HISTORIA]
        cortada = json.loads(buena)
        cortada['competiciones']['primera']['semanas'][LUNES] = [1]
        malas = [b'null', b'', b'{}', b'[]', buena[:-9], b'{"version":1}', json.dumps(cortada).encode(),
                 json.dumps({**json.loads(buena), 'version': 2}).encode()]
        for mala in malas:
            with self.subTest(mala=mala[:30]):
                cliente.objetos[est.JSON_HISTORIA] = mala
                cliente.orden.clear()
                self.assertIn('::warning::', self.publicar(lectura(Historia.PARTIDO), cliente))
                self.assertEqual((cliente.orden, cliente.objetos[est.JSON_HISTORIA]), ([], mala))
        cliente.objetos[est.JSON_HISTORIA] = buena
        self.assertIn('ninguna cita', self.publicar(despues(), cliente))
        # Falta la historia, pero ya se había publicado.
        del cliente.objetos[est.JSON_HISTORIA]
        self.assertIn('falta', self.publicar(lectura(Historia.PARTIDO), cliente))
        self.assertEqual(cliente.orden, [])

    def test_si_no_se_puede_leer_la_historia_no_se_pisa(self):
        cliente = R2Falso('InternalError')
        self.assertIn('::warning::', self.publicar(lectura(Historia.PARTIDO), cliente))
        self.assertEqual(cliente.orden, [])


if __name__ == '__main__':
    unittest.main()
