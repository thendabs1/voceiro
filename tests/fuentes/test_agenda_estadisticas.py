"""Estadísticas de citas: semanas, huecos, historia y subida, sin red."""
from copy import deepcopy
import contextlib
from datetime import date, timedelta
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
    """Cita: (competiciones, primer día, día siguiente al último, facetas de más).

    ('id', x) le da identificador. Sin ('fuente', x), cada competición trae la suya.
    """
    p = {'generado': generado, 'desde': desde, 'hasta': hasta, 'eventos': [], 'activos': [], 'facetas': []}
    for n, (codigos, inicio, fin, *extra) in enumerate(citas):
        i = dict(extra).get('id', f'e{n}')
        if 'fuente' not in dict(extra):
            extra += [('fuente', f'fuente-{c}') for c in codigos.split()]
        p['eventos'].append([i, '', 0, '{}', '{}'])
        if i not in inactivas:
            p['activos'].append(['*', inicio, fin, i])
        p['facetas'] += [[i, 'circuito', c] for c in codigos.split()] + [[i, *x] for x in extra if x[0] != 'id']
    return p


def el(dia, *citas, **k):
    """La lectura de ese día, que llega 45 atrás."""
    return lectura(*citas, generado=dia + 'T10:00:00+00:00', desde=mas(dia, -45), **k)


def mas(dia, n):
    return (date.fromisoformat(dia) + timedelta(days=n)).isoformat()


def un_dia(codigos, dia, *extra):
    return (codigos, dia, mas(dia, 1), *extra)


def pasada(p, historia=None):
    r = est.contar(p)
    h = est.actualizar(historia, r)
    j = est.componer(h, r, p['generado'])
    # `desde` y `hasta` abarcan siempre todos los días con dato.
    for x in [*j['deportes'].values(), *j['competiciones'].values()]:
        dias = [mas(s, i) for s, w in zip(j['semanas'], x['dias']) for i, n in enumerate(w or ()) if n is not None]
        assert not dias or x['desde'] <= min(dias) and max(dias) <= x['hasta'], (x['desde'], x['hasta'], dias)
    return h, j


def semana(j, grupo, clave, lunes=LUNES):
    i = j['semanas'].index(lunes)
    return j[grupo][clave]['semanas'][i], j[grupo][clave]['dias'][i]


def cerradas(h, deporte='futbol', codigo=None):
    """{lunes: citas} de lo ya cerrado."""
    return {s: (x[deporte]['competiciones'].get(codigo, [None]) if codigo else x[deporte]['total'])[0]
            for s, x in h['semanas'].items() if deporte in x}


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
        self.assertEqual(semana(j, 'competiciones', 'dakar', '2027-01-25'), (1, [None] * 5 + [1, 1]))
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
        self.assertEqual(est.contar(p)['citas'], {'nba': {'e0': {'2027-01-09'}}})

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
                         ['2026-11-30', '2028-01-14', 1])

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
        # Cancelado no cuenta, pero la fuente sigue estando.
        self.assertEqual((r['citas'], r['fuentes']), ({}, {'wta': {'espn-wta': ''}}))


class Huecos(unittest.TestCase):
    def test_sin_calendario_es_null_y_sin_citas_es_cero(self):
        _, j = pasada(lectura(('primera', '2027-01-04', '2027-01-05'), ('primera', '2027-01-25', '2027-01-26')))
        self.assertEqual(len(j['semanas']), 28)
        self.assertEqual(j['semanas'][6], '2027-01-11')
        self.assertEqual(j['competiciones']['primera']['semanas'][4:11], [None, 1, 0, 0, 1, None, None])
        self.assertEqual((j['competiciones']['primera']['desde'], j['competiciones']['primera']['hasta']), (LUNES, '2027-01-25'))
        # Publicado hasta el lunes: del martes en adelante no se sabe.
        self.assertEqual(semana(j, 'competiciones', 'primera', '2027-01-25'), (1, [1] + [None] * 6))

    def test_antes_de_la_primera_cita_no_se_sabe(self):
        _, j = pasada(lectura(('motogp', '2027-02-05', '2027-02-08')))
        self.assertEqual(j['competiciones']['motogp']['semanas'][5:11], [None] * 4 + [1, None])
        self.assertEqual(semana(j, 'competiciones', 'motogp', '2027-02-01'), (1, [None] * 4 + [1, 1, 1]))

    def test_el_deporte_no_sabe_mas_que_sus_competiciones(self):
        # Entre el final de una y el principio de otra no hay ceros.
        _, j = pasada(lectura(un_dia('f2', LUNES), un_dia('f1', '2027-01-30')))
        self.assertEqual(j['deportes']['motor']['semanas'][4:10], [None, 1, None, None, 1, None])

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
        h, _ = pasada(lectura(un_dia('primera', '2027-01-09')))
        _, j = pasada(el('2027-03-10', un_dia('primera', '2027-03-20')), h)
        self.assertEqual(j['competiciones']['primera']['semanas'][:9], [None] * 7 + [1, None])
        # Tampoco si la lectura empieza justo donde acaba lo cerrado: aquel domingo ya no se conocía.
        _, j = pasada(el('2027-02-25', un_dia('primera', '2027-03-20')), h)
        self.assertEqual(j['competiciones']['primera']['semanas'][:11], [None] * 9 + [1, None])


    def test_un_paron_mas_largo_que_la_lectura_enlaza_con_lo_cerrado(self):
        def f1(hoy):
            return [x for x in (un_dia('f1', '2026-12-06'), un_dia('f1', '2027-03-07')) if x[1] >= mas(hoy, -45)]
        h, _ = pasada(el('2026-12-30', *f1('2026-12-30')))
        dos_meses, _ = pasada(el('2027-03-03', *f1('2027-03-03')), h)
        for hoy in (mas('2026-12-30', 7 * n) for n in range(1, 10)):
            h, j = pasada(el(hoy, *f1(hoy)), h)
        self.assertEqual((hoy, semana(j, 'competiciones', 'f1', '2027-02-22')), ('2027-03-03', (0, [0] * 7)))
        self.assertEqual(j['deportes']['motor']['semanas'][:9], [0] * 6 + [1, None, None])
        # Dos meses sin leer: lo de en medio no se sabe.
        self.assertEqual(cerradas(dos_meses, 'motor'), {'2026-11-30': 1, '2026-12-07': 0, '2026-12-14': 0, '2026-12-21': 0})


class Historia(unittest.TestCase):
    """LUNES acaba el domingo 10 de enero: se cierra el miércoles 13."""
    PARTIDO = un_dia('primera', '2027-01-09', ('id', 'x'))
    OTROS = (un_dia('primera', '2026-12-05'), un_dia('primera', '2027-04-10'))

    def test_se_cierra_a_los_tres_dias_y_no_cambia_la_recibida(self):
        h, _ = pasada(el('2027-01-12', self.PARTIDO))
        self.assertEqual(cerradas(h), {})
        copia = deepcopy(h)
        h2, _ = pasada(el('2027-01-13', self.PARTIDO), h)
        self.assertEqual(h2['semanas'], {LUNES: {'futbol': {
            'total': [1, [None] * 5 + [1, None]], 'competiciones': {'primera': [1, [None] * 5 + [1, None]]}}}})
        self.assertEqual(h, copia)

    def test_la_primera_vez_cierra_todo_lo_acabado_que_alcanza_entero(self):
        # La lectura empieza el domingo 29 de noviembre: su semana no llega entera.
        h, _ = pasada(lectura(un_dia('primera', '2026-11-29'), self.PARTIDO, un_dia('primera', '2027-01-16')))
        self.assertEqual(cerradas(h), {'2026-11-30': 0, '2026-12-07': 0, '2026-12-14': 0,
                                       '2026-12-21': 0, '2026-12-28': 0, LUNES: 1})

    def test_la_semana_que_la_lectura_alcanza_a_medias_es_null(self):
        # Domingo 17 de enero: se enseña desde el lunes 30 y la lectura empieza el jueves 3.
        h, j = pasada(el('2027-01-17', un_dia('primera', '2026-12-05'), self.PARTIDO))
        self.assertEqual((j['semanas'][0], j['deportes']['futbol']['semanas'][:2]), ('2026-11-30', [None, 0]))
        self.assertNotIn('2026-11-30', cerradas(h))

    def test_cancelada_o_movida_antes_del_cierre_se_corrige(self):
        h, _ = pasada(el('2027-01-12', self.PARTIDO, *self.OTROS))
        movida = un_dia('primera', '2027-01-16', ('id', 'x'))
        h2, j = pasada(el('2027-01-13', movida, *self.OTROS), h)
        self.assertEqual([semana(j, g, c, s)[0] for g, c in (('competiciones', 'primera'), ('deportes', 'futbol'))
                          for s in (LUNES, '2027-01-11')], [0, 1, 0, 1])
        self.assertEqual(cerradas(h2)[LUNES], 0)
        h2, _ = pasada(el('2027-01-13', self.PARTIDO, *self.OTROS, inactivas={'x'}), h)
        self.assertEqual(cerradas(h2)[LUNES], 0)

    def test_cerrada_no_se_toca(self):
        # El límite aceptado: lo que se cancele, se mueva o aparezca después no la corrige.
        h, _ = pasada(el('2027-01-13', self.PARTIDO, *self.OTROS))
        nueva = un_dia('segunda', '2027-01-10')
        for citas, fuera in (((un_dia('primera', '2027-01-23', ('id', 'x')), *self.OTROS), ()),
                             ((self.PARTIDO, *self.OTROS), {'x'}), ((self.PARTIDO, nueva, *self.OTROS), ()),
                             ((nueva,), ()), ((un_dia('acb', '2027-01-30'),), ())):
            h2, j = pasada(el('2027-01-20', *citas, inactivas=fuera), h)
            self.assertEqual(h2['semanas'][LUNES]['futbol'], h['semanas'][LUNES]['futbol'])
            self.assertEqual([semana(j, *x)[0] for x in (('deportes', 'futbol'), ('competiciones', 'primera'))], [1, 1])

    def test_el_total_se_cuenta_de_una_vez(self):
        h, _ = pasada(lectura(un_dia('atletismo-fca atletismo-rfea', '2027-01-09'), un_dia('atletismo-fca', '2027-01-10'),
                              un_dia('atletismo-rfea', '2027-01-08')))
        self.assertEqual([cerradas(h, 'atletismo', c)[LUNES] for c in ('atletismo-fca', 'atletismo-rfea', None)], [2, 2, 3])
        # Lo que entra antes del cierre suma con lo que había.
        citas = [un_dia('primera', '2027-01-09')] * 2 + [un_dia('segunda', '2027-01-10')] * 3
        h, _ = pasada(el('2027-01-12', *citas[:2]))
        self.assertEqual(cerradas(pasada(el('2027-01-13', *citas), h)[0]), {LUNES: 5})

    def test_si_falta_una_fuente_el_deporte_espera(self):
        def de(fuente, n):
            return [un_dia('primera', d, ('fuente', fuente)) for d in ['2027-01-09'] * n + ['2027-01-30']]
        acb = un_dia('acb', '2027-01-09')
        for en_a, en_b in ((3, 1), (3, 4)):
            a, b = de('a', en_a), de('b', en_b)
            h, _ = pasada(el('2027-01-12', *a, *b, acb))
            for dia in ('2027-01-13', '2027-01-14', '2027-01-15'):  # También el segundo día y los siguientes.
                h, _ = pasada(el(dia, *a, acb), h)
                self.assertEqual((cerradas(h), cerradas(h, 'baloncesto')), ({}, {LUNES: 1}))
            h, _ = pasada(el('2027-01-16', *a, *b, acb), h)
            self.assertEqual(cerradas(h), {LUNES: en_a + en_b})

    def test_si_falta_una_fuente_los_dias_sin_citas_no_son_cero(self):
        a = [un_dia('primera', d, ('fuente', 'a')) for d in (LUNES, '2027-01-11', '2027-02-10')]
        resto = [*a, un_dia('segunda', LUNES), un_dia('segunda', '2027-02-10')]
        h, _ = pasada(el('2027-01-12', *resto, un_dia('primera', '2027-01-09', ('fuente', 'b')), un_dia('primera', '2027-05-01', ('fuente', 'b'))))
        for dia, cerrada in (('2027-01-13', False), ('2027-02-09', True)):  # Abierta, y cerrada a los 30 días.
            h, j = pasada(el(dia, *resto), h)
            self.assertEqual(LUNES in cerradas(h), cerrada)
            self.assertEqual(semana(j, 'competiciones', 'primera'), (1, [1] + [None] * 6))
            self.assertEqual(semana(j, 'competiciones', 'segunda'), (1, [1] + [0] * 6))
            self.assertEqual(semana(j, 'deportes', 'futbol'), (2, [2] + [None] * 6))
            self.assertIsNone(semana(j, 'competiciones', 'primera', '2027-01-18')[0])

    def test_una_fuente_con_todo_cancelado_deja_de_esperarse(self):
        mayo = un_dia('primera', '2027-05-01', ('fuente', 'b'), ('id', 'x'))
        for otra in ('primera', 'segunda'):
            citas = [un_dia(otra, '2027-01-09', ('fuente', 'a')), un_dia(otra, '2027-04-10', ('fuente', 'a'))]
            h, _ = pasada(el('2027-01-10', *citas, mayo))
            h, _ = pasada(el('2027-01-11', *citas, mayo, inactivas={'x'}), h)
            h, j = pasada(el('2027-01-13', *citas), h)
            self.assertEqual(cerradas(h), {LUNES: 1})

    def test_avisa_una_vez_si_una_semana_pendiente_se_pierde(self):
        segunda = [un_dia('segunda', '2027-01-10'), un_dia('segunda', '2027-04-10')]
        dias = ['2027-01-13', '2027-02-08', '2027-02-22', '2027-02-23']
        # Con parte del deporte y un parón de pasadas; y sin nada del deporte, con pasada a los 30 días.
        for quedan, dias in ((segunda, dias), ([un_dia('acb', '2027-02-20')], [*dias[:2], '2027-02-10', *dias[2:]])):
            h, _ = pasada(el('2027-01-12', self.PARTIDO, un_dia('primera', '2027-04-10'), *segunda))
            salidas = []
            for dia in dias:
                with contextlib.redirect_stdout(io.StringIO()) as salida:
                    h, _ = pasada(el(dia, *quedan), h)
                salidas.append(salida.getvalue().count(f'::warning::[agenda] Estadísticas: futbol, semana del {LUNES}'))
            self.assertEqual((salidas, LUNES in cerradas(h)), ([0] * (len(dias) - 2) + [1, 0], False))

    def test_si_falta_una_competicion_o_el_deporte_entero_espera(self):
        segunda, acb = un_dia('segunda', '2027-01-10'), un_dia('acb', '2027-01-09')
        h, _ = pasada(el('2027-01-12', self.PARTIDO, segunda, acb))
        for quedan in ([segunda, acb], [acb]):
            h2, _ = pasada(el('2027-01-13', *quedan), h)
            self.assertEqual(cerradas(h2), {})
            self.assertEqual(cerradas(pasada(el('2027-01-14', self.PARTIDO, segunda, acb), h2)[0]), {LUNES: 2})

    def test_una_fuente_que_no_vuelve_no_bloquea_mas_de_treinta_dias(self):
        def de(fuente):
            return [un_dia('primera', d, ('fuente', fuente)) for d in ('2027-01-09', '2027-01-10', '2027-05-01')]
        h, _ = pasada(el('2027-01-12', *de('laliga')))
        h, j = pasada(el('2027-02-08', *de('fotmob')), h)
        self.assertEqual((cerradas(h), semana(j, 'deportes', 'futbol')[0]), ({}, 2))  # Se enseña lo de hoy, sin duplicar.
        self.assertEqual(cerradas(pasada(el('2027-02-09', *de('fotmob')), h)[0]), {LUNES: 2})

    def test_una_competicion_acabada_no_bloquea(self):
        citas = [un_dia('f2', '2026-12-06'), un_dia('f1', '2026-12-06'), un_dia('f1', '2027-03-07')]
        h, _ = pasada(lectura(*citas))
        h, _ = pasada(el('2027-01-20', *citas), h)
        h, _ = pasada(el('2027-01-27', un_dia('f1', '2027-01-18'), citas[2]), h)
        self.assertEqual(cerradas(h, 'motor')['2027-01-18'], 1)

    def test_lo_abierto_sale_solo_de_la_lectura_de_hoy(self):
        # La semana en curso y `por_venir` no se contradicen, y lo cerrado sigue igual.
        acb = un_dia('acb', '2027-01-23')
        h, _ = pasada(el('2027-01-13', *self.OTROS, un_dia('primera', '2027-01-16'), acb))
        h, j = pasada(el('2027-01-14', acb), h)
        x = j['competiciones']['primera']
        self.assertEqual((x['por_venir'], semana(j, 'competiciones', 'primera', '2027-01-11')), (0, (None, None)))
        self.assertEqual((semana(j, 'competiciones', 'primera'), x['hasta']), ((0, [0] * 7), '2027-01-10'))

    def test_se_nota_cuando_entra_una_fuente_o_una_competicion(self):
        p = un_dia('primera', '2027-01-09', ('fuente', 'fotmob'))
        h, _ = pasada(lectura(p))
        _, j = pasada(el('2027-01-20', p, un_dia('primera', '2027-01-16', ('fuente', 'laliga')), un_dia('segunda', '2027-01-16')), h)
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
        self.publicar(el('2027-02-24', un_dia('acb', '2027-02-20')), cliente)
        h = json.loads(cliente.objetos[est.JSON_HISTORIA])
        self.assertEqual((h['desde'], cerradas(h), cerradas(h, 'baloncesto')), ('2027-01-13', {LUNES: 1}, {'2027-02-15': 1}))

    def test_ante_una_historia_o_una_lectura_rara_no_escribe(self):
        cliente = R2Falso()
        # Sin citas no hay nada que escribir, tampoco la primera vez.
        self.assertIn('ninguna cita', self.publicar(lectura(), cliente))
        self.assertEqual(cliente.orden, [])
        self.publicar(lectura(Historia.PARTIDO), cliente)
        buena = cliente.objetos[est.JSON_HISTORIA]

        def con(cambio):
            h = json.loads(buena)
            cambio(h, h['semanas'][LUNES]['futbol'])
            return json.dumps(h).encode()
        malas = [b'null', b'', b'{}', b'[]', buena[:-9], b'{"version":1}',
                 con(lambda h, f: h.update(version=2)), con(lambda h, f: h.pop('semanas')),
                 con(lambda h, f: h.update(competiciones={})), con(lambda h, f: f.update(competiciones={})),
                 con(lambda h, f: f.update(total=[1])), con(lambda h, f: f.update(total=[2, [0] * 7])),
                 con(lambda h, f: f['total'].__setitem__(1, [0] * 7)),
                 con(lambda h, f: h['semanas'][LUNES].update(futbol=None))]
        for mala in malas:
            with self.subTest(mala=mala[-60:]):
                cliente.objetos[est.JSON_HISTORIA] = mala
                cliente.orden.clear()
                self.assertIn('::warning::', self.publicar(lectura(Historia.PARTIDO), cliente))
                self.assertEqual((cliente.orden, cliente.objetos[est.JSON_HISTORIA]), ([], mala))
        cliente.objetos[est.JSON_HISTORIA] = buena
        self.assertIn('ninguna cita', self.publicar(el('2027-01-20'), cliente))
        # Falta la historia, pero ya se había publicado.
        del cliente.objetos[est.JSON_HISTORIA]
        self.assertIn('falta', self.publicar(lectura(Historia.PARTIDO), cliente))
        self.assertEqual(cliente.orden, [])

    def test_sesenta_dias_con_una_caida_y_un_aplazado(self):
        """Primera: dos partidos por semana. Segunda y ACB, de otras fuentes: uno."""
        def calendario(hoy):
            citas = []
            for n in range(26):
                sabado = mas('2026-12-05', 7 * n)
                if not '2027-02-09' <= hoy <= '2027-02-13':  # Cinco días sin la fuente de Primera.
                    # El del 20 de febrero se aplaza al 3 de marzo; se sabe el lunes 22.
                    dia = '2027-03-03' if sabado == '2027-02-20' and hoy >= '2027-02-22' else sabado
                    citas += [un_dia('primera', dia, ('id', f'p{n}')), un_dia('primera', mas(sabado, 1), ('id', f'q{n}'))]
                citas += [un_dia('segunda', mas(sabado, 1), ('id', f's{n}')), un_dia('acb', sabado, ('id', f'b{n}'))]
            return [x for x in citas if x[1] >= mas(hoy, -45)]
        cliente, antes = R2Falso(), {}
        for n in range(60):
            hoy = mas('2027-01-13', n)
            self.assertNotIn('::warning::', self.publicar(el(hoy, *calendario(hoy)), cliente))
            h = json.loads(cliente.objetos[est.JSON_HISTORIA])
            for s, x in antes.items():  # Lo cerrado no cambia nunca.
                self.assertEqual(x, {d: h['semanas'][s][d] for d in x})
            antes = h['semanas']
            if hoy in ('2027-02-10', '2027-02-13'):
                self.assertNotIn('2027-02-01', cerradas(h))
                self.assertEqual(cerradas(h, 'baloncesto')['2027-02-01'], 1)
            if hoy == '2027-02-14':
                self.assertEqual(cerradas(h)['2027-02-01'], 3)
        semanas = [mas('2026-11-30', 7 * n) for n in range(14)]
        self.assertEqual(hoy, '2027-03-13')
        self.assertEqual(cerradas(h, codigo='primera'), {**dict.fromkeys(semanas, 2), '2027-02-15': 1, '2027-03-01': 3})
        self.assertEqual(cerradas(h), {**dict.fromkeys(semanas, 3), '2027-02-15': 2, '2027-03-01': 4})
        self.assertEqual(cerradas(h, 'baloncesto'), dict.fromkeys(semanas, 1))
        j = json.loads(cliente.objetos[est.JSON_PUBLICO])
        self.assertEqual(j['deportes']['futbol']['semanas'][:9], [3, 3, 3, 2, 3, 4, 3, 3, 3])
        self.assertEqual(semana(j, 'competiciones', 'primera', '2027-03-01'), (3, [0, 0, 1, 0, 0, 1, 1]))

    def test_si_no_se_puede_leer_la_historia_no_se_pisa(self):
        cliente = R2Falso('InternalError')
        self.assertIn('::warning::', self.publicar(lectura(Historia.PARTIDO), cliente))
        self.assertEqual(cliente.orden, [])


if __name__ == '__main__':
    unittest.main()
