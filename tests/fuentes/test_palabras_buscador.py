from concurrent.futures.process import BrokenProcessPool
import contextlib
from datetime import date, datetime, timedelta, timezone
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cosecha import palabras as P
from cosecha import palabras_ajustes as aj
from cosecha import palabras_buscador as B
from cosecha import palabras_lugares as L
from cosecha import config, r2
import palabras as guion

NOMBRES = P.cargar_nombres([
    {'id': 'ia', 'nombre': 'Inteligencia artificial', 'tipo': 'concepto', 'formas': ['IA', 'inteligencia artificial']},
    {'id': 'eeuu', 'nombre': 'Estados Unidos', 'tipo': 'lugar', 'formas': ['Estados Unidos', 'EE UU']}])
MEDIOS = {'a.test': {'n': 'A', 'g': 'Nacional', 'l': 'es'}, 'b.test': {'n': 'B', 'g': 'Regional · Galicia', 'l': 'gl'},
          'c.test': {'n': 'C', 'g': 'Deportes', 'l': 'es'}}


def tit(t, d='a.test', h='10:00', s=None):
    return P.Titular(d, t, f'https://{d}/{abs(hash(t))}', h, s, True, NOMBRES)


def indice(dias, medios=MEDIOS, antiguos=None):
    antiguos = {f: lambda r=r: r for f, r in (antiguos or {}).items()}
    return B.Indice(dias, medios, P.Vocabulario(dias.values(), NOMBRES), antiguos)


def guardar(titulares, base=(), fecha='2026-12-26', nombres=NOMBRES):
    """Un día antiguo como queda en R2, contado con el vocabulario de entonces
    (el suyo y el de `base`)."""
    xs = [x if isinstance(x, P.Titular) else P.Titular('a.test', x, nombres=nombres) for x in titulares]
    voc = P.Vocabulario([xs, [P.Titular('a.test', x, nombres=nombres) for x in base]], nombres)
    return json.loads(json.dumps(P.recuento(xs, voc, fecha)))


def serie(ind, k):
    return busca(ind, k)['p'][k]['s']


def busca(ind, k):
    return ind.trozo(B.numero(k, aj.TROZOS))[0]


class Trozos(unittest.TestCase):
    def test_reparto_del_contrato(self):
        # Los mismos valores están en cosecha/README.md para la interfaz: si
        # cambian, deja de encontrar las palabras.
        self.assertEqual([B.numero(k, 256) for k in ('vivienda', 'inteligencia artificial', 'españa')], [21, 85, 169])


class Buscador(unittest.TestCase):
    def setUp(self):
        self.dias = {
            '2026-12-27': [tit('Sube la vivienda en Lugo'), tit('Sube la vivienda en Lugo', 'b.test'),
                           tit('Horóscopo de la vivienda', 'c.test')],
            '2026-12-29': [tit('Las viviendas y la vivienda de la IA', h='11:00'), tit('La inteligencia artificial manda'),
                           tit('EE UU regula la IA', 'c.test'), tit('Llueve poco')]}
        self.ind = indice(self.dias)

    def test_ficha_de_una_palabra(self):
        f = busca(self.ind, 'vivienda')
        x = f['p']['vivienda']
        # El día sin leer es un hueco; el titular con dos formas, uno.
        self.assertEqual(f['hasta'], '2026-12-29')
        self.assertEqual((x['n'], x['s'], x['m']), (4, [3, None, 1], [3, None, 1]))
        self.assertEqual(x['v'], {'vivienda': 4, 'viviendas': 1})
        medios = {f['medios'][x['d'][i]]: x['d'][i + 1:i + 3] for i in range(0, len(x['d']), 3)}
        self.assertEqual(medios, {'a.test': [2, 1], 'b.test': [1, 1], 'c.test': [1, 0]})
        self.assertEqual((x['t'], f['p']['vivienda']['n']), ('vivienda', sum(v[0] for v in medios.values())))

    def test_las_sugerencias_llevan_la_cifra_de_su_ficha(self):
        g = B.general(self.ind, [], ['Vivienda', 'IA', 'Lugo', 'viviendas', 'marte'], None)
        # «Lugo» no tiene ficha: su cifra es la de `r`. La que no sale, no está.
        self.assertEqual(g['sugerencias'], [['vivienda', 'vivienda', 4], ['inteligencia artificial', 'Inteligencia artificial', 3],
                                            ['lugo', 'Lugo', 2]])
        self.assertEqual([busca(self.ind, 'vivienda')['p']['vivienda']['n'], busca(self.ind, 'lugo')['r']['lugo']], [4, 2])

    def test_una_sugerencia_se_busca_como_la_escribiria_quien_busca(self):
        """El nombre de la tabla no pasa a singular, y el artículo elidido no cuenta."""
        nombres = P.cargar_nombres([{'id': 'jj', 'nombre': 'Juegos Olímpicos', 'tipo': 'concepto',
                                     'formas': ['juegos olímpicos']}])
        xs = [P.Titular('a.test', t, nombres=nombres) for t in (
            'Vuelven los juegos olímpicos', 'Vuelve el juego', 'Otro juego', "Obras en l'Hospitalet")]
        voc = P.Vocabulario([xs], nombres)
        self.assertEqual(voc.clave('juegos'), 'juego')
        g = B.general(B.Indice({'2026-12-29': xs}, MEDIOS, voc), [], ['Juegos Olímpicos', 'juegos', "L'Hospitalet"], None)
        self.assertEqual([x[0] for x in g['sugerencias']], ['juegos olimpicos', 'juego', 'hospitalet'])

    def test_van_todos_los_medios_aunque_tengan_un_caso(self):
        medios = {f'm{i}.test': MEDIOS['a.test'] for i in range(60)}
        ind = indice({'2026-12-29': [tit(f'Percebe {i}', d) for i, d in enumerate(medios)]}, medios)
        d = busca(ind, 'percebe')['p']['percebe']['d']
        self.assertEqual((sorted(d[::3]), set(d[1::3])), (list(range(60)), {1}))

    def test_formas_y_nombres_llevan_a_su_clave(self):
        self.assertEqual(busca(self.ind, 'viviendas')['a']['viviendas'], 'vivienda')
        self.assertEqual(busca(self.ind, 'ia')['a']['ia'], 'inteligencia artificial')
        self.assertEqual(busca(self.ind, 'inteligencia artificial')['p']['inteligencia artificial']['n'], 3)

    def test_sale_poco_no_es_no_sale(self):
        self.assertEqual(busca(self.ind, 'lugo')['r'].get('lugo'), 2)
        self.assertNotIn('marte', busca(self.ind, 'marte')['r'])

    def test_titulares_uno_por_texto_y_el_mas_reciente_primero(self):
        f = self.ind.trozo_titulares(B.numero('vivienda', aj.TROZOS_TITULARES))
        filas = [f['t'][i] for i in f['p']['vivienda']]
        self.assertEqual([x[3] for x in filas], ['2026-12-29', '2026-12-27', '2026-12-27'])
        self.assertEqual(sorted(x[5] for x in filas), [0, 0, 1])

    def test_los_dias_antiguos_salen_de_su_recuento(self):
        ind = indice(self.dias, antiguos={'2026-12-26': guardar(['Viviendas y pisos', tit('La IA', 'b.test')])})
        self.assertEqual(ind.fechas[0], '2026-12-26')
        self.assertEqual(busca(ind, 'vivienda')['p']['vivienda']['s'], [1, 3, None, 1])
        ia = busca(ind, 'inteligencia artificial')['p']['inteligencia artificial']
        self.assertEqual((ia['s'], ia['n']), ([1, 0, None, 3], 3))     # n es del periodo con titulares
        self.assertEqual(ind.total_dia, [2, 3, None, 4])


    def test_el_mismo_texto_con_otra_mayuscula_no_depende_del_orden(self):
        otros = [tit(f'La IA {i} manda') for i in range(3)]
        for xs in ([tit('Ella ia dormir'), tit('Ella IA dormir', 'b.test')],
                   [tit('Ella IA dormir', 'b.test'), tit('Ella ia dormir')]):
            f = busca(indice({'2026-12-29': xs + otros}), 'inteligencia artificial')
            x = f['p']['inteligencia artificial']
            self.assertEqual(x['n'], 4)
            # El texto lo llevan los dos medios, aunque solo uno lo escriba así.
            self.assertEqual(x['d'], [f['medios'].index('a.test'), 3, 0, f['medios'].index('b.test'), 1, 1])

    def test_un_texto_con_dos_mayusculas_es_una_fila_en_los_titulares(self):
        xs = [tit('Ella ia dormir', h='09:00'), tit('Ella IA dormir', 'b.test', h='12:00')]
        xs += [tit(f'A dormir {i}', h='08:00') for i in range(aj.TITULARES)]
        f = indice({'2026-12-29': xs}).trozo_titulares(B.numero('dormir', aj.TROZOS_TITULARES))
        textos = [f['t'][i][1] for i in f['p']['dormir']]
        self.assertEqual((textos[0], len(textos), len({P.plegar(t) for t in textos})),
                         ('Ella IA dormir', aj.TITULARES, aj.TITULARES))

    def test_toda_forma_de_la_tabla_que_sale_se_encuentra(self):
        nombres = P.cargar_nombres([
            {'id': 'ia', 'nombre': 'Inteligencia artificial', 'tipo': 'concepto', 'formas': ['IA', 'inteligencia artificial']},
            {'id': 'papa', 'nombre': 'León XIV', 'tipo': 'persona', 'formas': ['León XIV', 'papa León', 'papa León XIV']},
            {'id': 'ue', 'nombre': 'Unión Europea', 'tipo': 'institucion', 'formas': ['Unión Europea', 'UE']}])
        def donde(textos, k):
            dias = {'2026-12-29': [P.Titular('a.test', t, nombres=nombres) for t in textos]}
            f = busca(B.Indice(dias, MEDIOS, P.Vocabulario(dias.values(), nombres)), k)
            return f['a'].get(k) or f['r'].get(k) or f['p'].get(k, {}).get('n')
        xs = [f'El papa León XIV y la UE {i}' for i in ('piden', 'dicen', 'callan')]
        self.assertEqual([donde(xs, k) for k in ('ue', 'papa leon', 'papa leon xiv')],
                         ['union europea', 'leon xiv', 'leon xiv'])
        # Ningún titular habla de la IA: «ia» es una palabra más, no un cero.
        self.assertEqual(donde([f'Ella ia {x}' for x in ('dormir', 'cantar', 'sortir')], 'ia'), 3)

    def test_una_letra_se_busca(self):
        ind = indice({'2026-12-29': [tit(f'La red X {i} cae') for i in ('uno', 'dos', 'tres')]})
        self.assertEqual(busca(ind, 'x')['p']['x']['n'], 3)

    def test_cada_trozo_trae_los_totales_que_lo_dividen(self):
        f = busca(self.ind, 'vivienda')
        self.assertEqual((f['periodo'], f['titulares_dia']), (['2026-12-27', '2026-12-29'], [3, None, 4]))
        self.assertEqual(dict(zip(f['medios'], f['titulares_medio'])), {'a.test': 4, 'b.test': 1, 'c.test': 2})

    def test_lo_que_solo_usa_un_medio_llega_a_su_fichero(self):
        ind = indice({'2026-12-29': [tit('Percebe caro'), tit('Percebe bueno'), tit('Un erizo'),
                                     tit('Otro erizo', 'b.test')]})
        self.assertEqual(busca(ind, 'percebe')['r']['percebe'], 2)
        filas = B.juntar(ind.trozo(i)[1] for i in range(aj.TROZOS))[1]
        self.assertIn((2, 'percebe', 'Percebe', 0, 0), [(*x[:4], 0) for x in filas['a.test']])
        self.assertNotIn('erizo', [x[1] for xs in filas.values() for x in xs])


class Historia(unittest.TestCase):
    """Un día sin titulares: la misma cifra que daría con ellos o, si ya no se
    puede saber, sin dato."""
    IA = 'inteligencia artificial'

    def con(self, guardado, hoy):
        return indice({'2026-12-27': [tit(x) for x in hoy]}, antiguos={'2026-12-26': guardado})

    def test_dos_formas_en_un_titular_cuentan_una(self):
        r = guardar(['La vivienda y las viviendas', 'Las viviendas', 'La vivienda'])
        ind = self.con(r, [f'Vivienda y viviendas en {x}' for x in ('Lugo', 'Vigo', 'Soria')])
        self.assertEqual(serie(ind, 'vivienda'), [3, 3])

    def test_dos_formas_que_entonces_no_se_juntaban_es_sin_dato(self):
        # Un solo singular ese día: entonces no bastaba para juntarlos.
        hoy = [f'Vivienda y viviendas en {x}' for x in ('Lugo', 'Vigo', 'Soria')]
        self.assertEqual(serie(self.con(guardar(['La vivienda y las viviendas']), hoy), 'vivienda'), [None, 3])
        self.assertEqual(serie(self.con(guardar(['Las viviendas', 'Llueve']), hoy), 'vivienda'), [1, 3])

    def test_lo_que_no_paso_por_nombre_no_vuelve_como_nombre(self):
        ind = self.con(guardar(['Ella ia dormir']), [f'La IA en {x}' for x in ('Lugo', 'Vigo', 'Soria')])
        self.assertEqual(serie(ind, self.IA), [0, 3])

    def test_un_nombre_nuevo_o_ampliado_es_sin_dato(self):
        hoy = [f'La IA en {x}' for x in ('Lugo', 'Vigo', 'Soria')]
        sin = P.cargar_nombres([])
        corta = P.cargar_nombres([{'id': 'ia', 'nombre': 'Inteligencia artificial', 'tipo': 'concepto',
                                   'formas': ['inteligencia artificial']}])
        for tabla in (sin, corta):
            self.assertEqual(serie(self.con(guardar(['La IA manda'], nombres=tabla), hoy), self.IA), [None, 3])
            # Si ninguna de sus palabras salió ese día, es un cero seguro.
            self.assertEqual(serie(self.con(guardar(['Llueve poco'], nombres=tabla), hoy), self.IA), [0, 3])

    def test_cambiar_otra_ficha_que_pisa_a_un_nombre_es_sin_dato(self):
        provincia = {'id': 'provincia:12', 'nombre': 'Castellón', 'tipo': 'lugar', 'formas': ['Castellón', 'Castelló']}
        club = {'id': 'cd', 'nombre': 'CD Castellón', 'tipo': 'club', 'formas': ['CD Castellón', 'el Castellón']}
        lugo = {'id': 'lugo', 'nombre': 'Lugo', 'tipo': 'lugar', 'formas': ['Lugo']}
        hoy = P.cargar_nombres([provincia, club, lugo])
        dias = {'2026-12-27': [P.Titular('a.test', f'Llueve en Castellón y en Lugo {i}', nombres=hoy) for i in range(3)]}
        def series(titular, tabla):
            r = guardar([titular], nombres=P.cargar_nombres(tabla))
            ind = B.Indice(dias, MEDIOS, P.Vocabulario(dias.values(), hoy), {'2026-12-26': lambda: r})
            return [serie(ind, k)[0] for k in ('castellon', 'lugo')]
        self.assertEqual(series('El Castellón gana en Lugo', [provincia, lugo]), [None, 1])
        self.assertEqual(series('Nieva en Castellón', [provincia, lugo]), [1, 0])      # sin «el» no pudo ser el club
        self.assertEqual(series('El Castellón gana en Lugo', [provincia, club, lugo]), [0, 1])
        # Un `salvo` de otra ficha también se lleva sus palabras.
        con_salvo = {**lugo, 'salvo': ['Castellón de Lugo']}
        self.assertEqual(series('Castellón de Lugo', [provincia, club, con_salvo]), [None, None])

    def test_un_cambio_que_llega_por_un_nombre_de_en_medio(self):
        def ficha(i, *formas):
            return {'id': i, 'nombre': formas[0], 'tipo': 'lugar', 'formas': [*formas]}
        antes = [ficha('bc', 'Beta Gamma'), ficha('cd', 'Gamma Delta')]
        hoy = P.cargar_nombres([*antes, ficha('ab', 'Alfa Beta')])
        dias = {'2026-12-27': [P.Titular('a.test', f'Van Gamma Delta {i}', nombres=hoy) for i in range(3)]}
        r = guardar(['Van Alfa Beta Gamma Delta'], nombres=P.cargar_nombres(antes))
        ind = B.Indice(dias, MEDIOS, P.Vocabulario(dias.values(), hoy), {'2026-12-26': lambda: r})
        self.assertEqual(serie(ind, 'gamma delta'), [None, 3])     # hoy, «Alfa Beta» le deja sitio

    def test_una_sigla_que_vuelve_a_ser_palabra_es_sin_dato(self):
        hoy = [f'Ella ia {x}' for x in ('dormir', 'cantar', 'sortir')]
        self.assertEqual(serie(self.con(guardar(['La IA manda', 'Ella ia dormir']), hoy), 'ia'), [None, 3])
        self.assertEqual(serie(self.con(guardar(['Ella ia dormir']), hoy), 'ia'), [1, 3])
        self.assertEqual(serie(self.con(guardar(['Llueve'], ['La IA manda']), hoy), 'ia'), [0, 3])

    def test_una_forma_de_la_tabla_no_cuenta_en_su_singular(self):
        nombres = P.cargar_nombres([{'id': 'm', 'nombre': 'Mossos', 'tipo': 'institucion', 'formas': ['Mossos']}])
        base = [f'Un mosso i els mossos Manresa {i}' for i in range(6)] + ['Avui els Mossos Manresa']
        base += [f'Llueve {i}' for i in range(20)]
        dias = {'2026-12-27': [P.Titular('a.test', t, nombres=nombres) for t in base]}
        voc = P.Vocabulario(dias.values(), nombres)
        self.assertEqual(voc.clave('mossos'), 'mosso')
        r = guardar(['Un mosso', 'Els mossos Manresa'], base, nombres=nombres)
        ind = B.Indice(dias, MEDIOS, voc, {'2026-12-26': lambda: r})
        self.assertEqual(serie(ind, 'mosso'), [1, 6])
        # En una expresión sí es una palabra más.
        self.assertIn('mosso manresa', voc.expresiones)
        self.assertEqual(serie(ind, 'mosso manresa'), [1, 7])

    def test_una_expresion_que_entonces_no_lo_era_es_sin_dato(self):
        junta = [f'El precio justo {x}' for x in 'sube baja cambia llega sale vuelve'.split()]
        otros = [f'Otra cosa {x} de {y}' for x in 'sube baja cambia llega sale'.split() for y in ('Lugo', 'Vigo', 'Soria', 'Cuenca')]
        hoy = junta + otros
        k = 'precio justo'
        self.assertEqual(serie(self.con(guardar(junta[:4], otros), hoy), k), [None, 6])
        self.assertEqual(serie(self.con(guardar(junta[:4], hoy), hoy), k), [4, 6])
        self.assertEqual(serie(self.con(guardar(['Un justo pone precio'], hoy), hoy), k), [0, 6])
        self.assertEqual(serie(self.con(guardar(['Llueve poco'], otros), hoy), k), [0, 6])

    def test_un_recuento_estropeado_es_un_dia_sin_dato(self):
        hoy = [f'Vivienda en {x}' for x in ('Lugo', 'Vigo', 'Soria')]
        bueno = guardar(['La vivienda'])
        self.assertEqual(serie(self.con({'generado': 'x', **bueno}, hoy), 'vivienda'), [1, 3])
        for malo in (None, [], {'fecha': '2026-12-26'}, {**bueno, 'fecha': '2026-12-25'}, {**bueno, 'titulares': []},
                     {**bueno, 'titulares': [None]}, {**bueno, 'nombres': {}}, {**bueno, 'palabras': {'la': [0, 1]}},
                     {**bueno, 'palabras': {**bueno['palabras'], 'vivienda': [0, 7]}},
                     {k: v for k, v in bueno.items() if k != 'tabla'}):
            with contextlib.redirect_stdout(io.StringIO()):
                ind = self.con(malo, hoy)
            self.assertEqual((serie(ind, 'vivienda'), ind.total_dia), ([None, 3], [None, 3]))


class Propias(unittest.TestCase):
    def test_ventaja_con_todo_su_error(self):
        # A mano: ln((100,5·50,5)/(0,5·50,5)) / √(1/100,5 + 1/0,5 + 2/50,5) = 5,303 / 1,432.
        self.assertAlmostEqual(B.ventaja(100, 100, 50, 100), 3.70, places=2)
        self.assertAlmostEqual(B.ventaja(10, 1000, 100, 10000), 0, delta=.2)
        self.assertAlmostEqual(B.ventaja(5, 50, 9, 40), -B.ventaja(9, 40, 5, 50))

    def setUp(self):
        medios = {f'{c}{i}.test': {'n': f'{c}{i}', 'g': f'Regional · {n}', 'l': 'es'}
                  for c, n in (('g', 'Galicia'), ('a', 'Asturias')) for i in range(3)}
        xs = [tit(f'Asunto {i} corriente', d) for d in medios for i in range(400)]
        for d in ('g0.test', 'g1.test', 'g2.test'):
            xs += [tit(f'Percebe {i} caro en Lugo', d) for i in range(20)]
        xs += [tit(f'Percebe {i} caro en Lugo', 'a2.test') for i in range(4)]
        xs += [tit(f'Sidra {i} buena', 'a0.test') for i in range(30)]
        xs += [tit(f'Horóscopo {i} de Aries', 'a1.test') for i in range(30)]
        self.ind = indice({'2026-12-29': xs}, medios)
        self.partes = B.juntar(self.ind.trozo(i)[1] for i in range(aj.TROZOS))

    def test_comunidad_sin_lugares_ni_cosas_de_un_solo_medio(self):
        c = B.comunidades(self.ind, self.partes[3])['comunidades']
        claves = {k: [p['k'] for p in v['propias']] for k, v in c.items()}
        self.assertIn('percebe', claves['Galicia'])
        self.assertNotIn('lugo', claves['Galicia'])
        self.assertNotIn('sidra', claves['Asturias'])
        self.assertEqual((c['Galicia']['estado'], c['Galicia']['medios']), ('ok', 3))

    def test_medio_frente_a_los_suyos_y_sin_formulas(self):
        _, filas, propias, _ = self.partes
        self.assertIn('sidra', [x[1] for x in propias['a0.test']])
        self.assertNotIn('aries', [x[1] for x in propias.get('a1.test', ())])
        extra = B.por_medio(self.ind, {'x': [tit('Uno', 'a0.test', '09:30', 'vida')]})
        f = B.medio(self.ind, 'a0.test', extra['a0.test'], filas['a0.test'], propias['a0.test'])
        self.assertEqual((f['titulares'], f['horas'][9], f['secciones']), (430, 1, {'vida': 1}))
        filas = {x[0]: x for x in f['palabras']}
        self.assertEqual(filas['sidra'], ['sidra', 'Sidra', 30, 0, filas['sidra'][4], 1])

    def test_que_palabras_de_un_medio_pueden_ir_en_lo_propio(self):
        """El último valor de `palabras`: lo que mira `propias` antes de comparar."""
        medios = {'eco.test': {'n': 'Eco Digital', 'g': 'Nacional', 'l': 'es'}, 'b.test': MEDIOS['a.test']}
        dias = {f'2026-12-{d}': [tit('Percebe del día', 'eco.test')] for d in range(20, 30)}
        dias['2026-12-29'] += [tit(f'Sidra {i} para el digital en Lugo de EE UU', 'eco.test') for i in range(4)]
        dias['2026-12-29'] += [tit(f'Nieva {i}', 'eco.test') for i in range(3)] + [tit(f'Nieva {i}', 'b.test') for i in range(4)]
        ind = indice(dias, medios)
        filas = B.juntar(ind.trozo(i)[1] for i in range(aj.TROZOS))[1]
        f = B.medio(ind, 'eco.test', {}, filas['eco.test'], ())
        vale = {x[0]: x[5] for x in f['palabras']}
        self.assertEqual({k: vale[k] for k in ('sidra', 'lugo', 'estados unidos')}, dict.fromkeys(('sidra', 'lugo', 'estados unidos'), 1))
        # El nombre del medio, un trozo de otro nombre, un solo texto cada día y tres textos.
        self.assertEqual({k: vale[k] for k in ('digital', 'uu', 'percebe', 'nieva')}, dict.fromkeys(('digital', 'uu', 'percebe', 'nieva'), 0))

    def test_ver_se_busca_pero_no_es_lo_propio_de_nadie(self):
        ind = indice({'2026-12-29': [tit(f'A ver sidra {i}') for i in range(4)]})
        filas = B.juntar(ind.trozo(i)[1] for i in range(aj.TROZOS))[1]
        self.assertEqual({x[1]: x[5] for x in filas['a.test']}, {'ver': 0, 'sidra': 1})
        self.assertEqual(busca(ind, 'ver')['p']['ver']['n'], 4)

    def test_el_nombre_de_un_medio_tambien_en_singular_y_sin_articulo(self):
        """«aviso» no es lo propio de «Diario de Avisos», ni «eco» de «L'Eco»."""
        medios = {'avisos.test': {'n': 'Diario de Avisos', 'g': 'Nacional', 'l': 'es'},
                  'eco.test': {'n': "L'Eco", 'g': 'Nacional', 'l': 'es'}}
        dias = {'2026-12-29': [tit(f'Primer aviso {i} y otros avisos por el eco', d) for d in medios for i in range(4)]}
        ind = indice(dias, medios)
        self.assertEqual(ind.voc.clave('avisos'), 'aviso')
        filas = B.juntar(ind.trozo(i)[1] for i in range(aj.TROZOS))[1]
        vale = {d: {x[1]: x[5] for x in filas[d]} for d in medios}
        self.assertEqual([(vale[d]['aviso'], vale[d]['eco']) for d in medios], [(0, 1), (1, 0)])


class Lugares(unittest.TestCase):
    def test_solo_un_sitio_o_un_gentilicio(self):
        galicia = L.todos(lambda ps: True)['Galicia']
        for k in ('lugo', 'santiago de compostela', 'gallega', 'coruñes'):
            self.assertTrue(L.es_lugar(k, galicia), k)
        self.assertFalse(L.es_lugar('xunta de galicia', galicia))
        self.assertFalse(L.es_lugar('cadiz', galicia))
        self.assertFalse(L.es_lugar('pp', galicia))
        self.assertFalse(L.es_lugar('de la', galicia))

    def test_un_municipio_que_no_sale_no_presta_sus_palabras(self):
        cyl = L.todos(lambda ps: ps == ['aranda', 'de', 'duero'])['Castilla y León']
        self.assertTrue(L.es_lugar('aranda', cyl))
        self.assertTrue(L.es_lugar('leon', cyl))
        self.assertFalse(L.es_lugar('junta', cyl))
        self.assertFalse(L.es_lugar('junta de castilla y leon', cyl))


class Guion(unittest.TestCase):
    def test_temas_que_faltan_o_se_guardaron_antes_de_cerrarse(self):
        dias = [f'2026-12-{i:02}' for i in range(10, 31)]
        guardados = {d: date(2026, 12, 31) for d in dias}
        self.assertEqual(guion.dias_de_temas(dias, guardados, date(2026, 12, 31)),
                         ['2026-12-30', '2026-12-29', '2026-12-28'])
        guardados['2026-12-20'] = date(2026, 12, 22)
        del guardados['2026-12-18'], guardados['2026-12-11']    # este no tiene con qué compararse
        self.assertEqual(guion.dias_de_temas(dias, guardados, date(2026, 12, 31))[3:], ['2026-12-20', '2026-12-18'])
        self.assertEqual(len(guion.dias_de_temas(dias, {}, date(2026, 12, 31))), guion.TEMAS_NOCHE)

    def test_recuentos_que_faltan_que_cambian_o_que_se_van(self):
        hoy = date(2026, 12, 31)
        dias = [(hoy - timedelta(days=i)).isoformat() for i in range(30, 0, -1)]
        guardados = {d: hoy for d in dias}
        del guardados[dias[10]]
        guardados[dias[12]] = date.fromisoformat(dias[12]) + timedelta(days=1)      # guardado sin cerrar
        self.assertEqual(guion.dias_de_recuento(dias, guardados, dias[:3]),
                         [*dias[:3], dias[10], dias[12], *dias[-3:]])
        self.assertEqual(guion.dias_de_recuento(dias, {d: hoy for d in dias}), dias[-3:])

    def test_construye_todos_los_ficheros(self):
        dias = {f'2026-12-{i}': [tit(f'La vivienda {i} sube en {c}', d) for d in MEDIOS for c in ('Lugo', 'Vigo')]
                for i in range(20, 30)}
        with tempfile.TemporaryDirectory() as t:
            rutas = guion.construir(t, dias, MEDIOS, NOMBRES, date(2026, 12, 30), procesos=1)
            nombres = {Path(r).name for r in rutas}
            g = json.loads((Path(t) / 'palabras.json').read_text())
            dia = json.loads((Path(t) / 'palabras-temas-2026-12-29.json').read_text())
        self.assertEqual(len([n for n in nombres if n.startswith('palabras-b-')]), g['trozos']['indice'])
        self.assertEqual(len([n for n in nombres if n.startswith('palabras-t-')]), g['trozos']['titulares'])
        for n in ('palabras-lista.json', 'palabras-comunidades.json', 'palabras-medio-b.test.json',
                  'palabras-recuento-2026-12-20.json', 'palabras-temas-titulares-2026-12-29.json'):
            self.assertIn(n, nombres)
        self.assertEqual((g['temas'], g['provisional_desde']),
                         (['2026-12-29', '2026-12-28', '2026-12-27'], '2026-12-27'))
        self.assertEqual((dia['provisional'], dia['titulares'], len(dia['dias'])), (True, 4, 10))   # sin c.test
        self.assertEqual(dia['grupos'], {'Nacional': [2, 1], 'Regional · Galicia': [2, 1]})

    def test_si_muere_un_proceso_falla_en_vez_de_esperar(self):
        dias = {'2026-12-29': [tit('Sube la vivienda')]}
        for tarea in ('_recuento', '_trozo', '_trozo_titulares'):
            with (self.subTest(tarea), tempfile.TemporaryDirectory() as t, patch.object(guion, tarea, _muere),
                  contextlib.redirect_stdout(io.StringIO()), self.assertRaises(BrokenProcessPool)):
                guion.construir(t, dias, MEDIOS, NOMBRES, date(2026, 12, 30), procesos=2)


def _muere(_):
    os._exit(1)


class Cubo:
    """R2 simulado: {clave: bytes}, todo guardado hace cinco días."""

    def __init__(self, objetos, falla=''):
        self.objetos, self.falla, self.subidos = dict(objetos), falla, []

    def get_object(self, Bucket, Key):
        return {'Body': io.BytesIO(self.objetos[Key])}

    def get_paginator(self, _):
        return self

    def paginate(self, Bucket, Prefix=''):
        hace = datetime.now(timezone.utc) - timedelta(days=5)
        yield {'Contents': [{'Key': k, 'LastModified': hace} for k in sorted(self.objetos) if k.startswith(Prefix)]}

    def upload_fileobj(self, f, Bucket, Key, ExtraArgs):
        if self.falla and self.falla in Key:
            raise OSError('sin red')
        self.objetos[Key] = f.read()
        self.subidos.append(Key)

    def delete_objects(self, Bucket, Delete):
        for x in Delete['Objects']:
            del self.objetos[x['Key']]
        return {}


class Publicacion(unittest.TestCase):
    def setUp(self):
        hoy = datetime.now(config.TZ_MADRID).date()
        self.dia = lambda i: (hoy - timedelta(days=i)).isoformat()
        self.objetos, dias = {}, []
        for i in range(0, 4):       # hoy también está, a medias
            f = f'{self.dia(i)}-{i:010d}.json'
            dias.append({'fecha': self.dia(i), 'all': {'file': f}})
            self.objetos[f] = json.dumps({'fecha': self.dia(i), 'medios': MEDIOS, 'noticias': [
                {'d': d, 't': f'La vivienda número {n} sube', 'u': f'/{n}', 'p': '09:00'}
                for d in MEDIOS for n in range(3)]}).encode()
        self.inventario = {'dias': dias, 'archivo': []}
        self.objetos['inventario.json'] = json.dumps(self.inventario).encode()
        viejo = [tit('La vivienda de siempre')]
        self.objetos[f'palabras-recuento-{self.dia(20)}.json'] = json.dumps(
            P.recuento(viejo, P.Vocabulario([viejo]), self.dia(20))).encode()

    def ejecutar(self, cubo):
        with patch.object(r2, '_r2_client', return_value=cubo), contextlib.redirect_stdout(io.StringIO()):
            guion.main()

    def test_de_r2_a_r2_con_la_historia_guardada(self):
        cubo = Cubo(self.objetos)
        self.ejecutar(cubo)
        self.assertEqual(cubo.subidos[-1], 'palabras.json')
        g = json.loads(cubo.objetos['palabras.json'])
        self.assertEqual((g['dias'][0], g['dias'][-1], g['periodo']),
                         (self.dia(20), self.dia(1), [self.dia(3), self.dia(1)]))
        self.assertEqual(g['titulares'][0], 1)
        self.assertEqual(g['titulares'][-3:], [9, 9, 9])
        f = json.loads(cubo.objetos[f"palabras-b-{B.numero('vivienda', aj.TROZOS):03}.json"])
        self.assertEqual((f['p']['vivienda']['n'], f['p']['vivienda']['s'][0]), (27, 1))

    def test_un_hueco_de_la_ventana_se_llena_con_su_recuento_si_estaba_cerrado(self):
        """Todo se guardó hace cinco días: el recuento del día 10 ya no podía
        cambiar; el del 7 sí, y sus titulares pueden estar hoy en otra fecha."""
        lejos = f'{self.dia(12)}-1.json'
        self.objetos[lejos] = self.objetos[self.inventario['dias'][3]['all']['file']]
        self.inventario['dias'].append({'fecha': self.dia(12), 'all': {'file': lejos}})
        self.objetos['inventario.json'] = json.dumps(self.inventario).encode()
        for i in (10, 7):
            self.objetos[f'palabras-recuento-{self.dia(i)}.json'] = json.dumps(
                guardar(['La vivienda', 'La casa'], fecha=self.dia(i))).encode()
        self.objetos[f'palabras-recuento-{self.dia(11)}.json'] = b'{"fecha":'       # cortado a medias
        cubo = Cubo(self.objetos)
        self.ejecutar(cubo)
        f = json.loads(cubo.objetos[f"palabras-b-{B.numero('vivienda', aj.TROZOS):03}.json"])
        x = f['p']['vivienda']
        self.assertEqual((x['s'][0], x['s'][-12:]), (1, [9, None, 1, *[None] * 6, 9, 9, 9]))
        self.assertEqual((f['titulares_dia'][-12:], x['n'], sum(f['titulares_medio'])),
                         ([9, None, 2, *[None] * 6, 9, 9, 9], 36, 36))
        self.assertEqual(json.loads(cubo.objetos['palabras.json'])['sin_titulares'], [self.dia(10)])

    def test_los_que_salen_van_por_el_inventario_aunque_haya_dias_vacios(self):
        """30 días con hoy; tres no traen titulares del ámbito. Los tres más
        antiguos salen en las tres noches siguientes y se renuevan."""
        self.inventario['dias'] = [{'fecha': self.dia(i), 'all': {'file': f'{self.dia(i)}-x.json'}} for i in range(30)]
        self.objetos['inventario.json'] = json.dumps(self.inventario).encode()
        for i in range(30):
            self.objetos[f'{self.dia(i)}-x.json'] = json.dumps({'fecha': self.dia(i), 'medios': MEDIOS, 'noticias': [
                {'d': 'a.test', 't': f'La vivienda {n} sube', 'u': f'/{n}'} for n in range(0 if i in (12, 13, 14) else 2)]}).encode()
        for i in range(1, 30):
            self.objetos[f'palabras-recuento-{self.dia(i)}.json'] = b'{}'
        cubo = Cubo(self.objetos)
        self.ejecutar(cubo)
        hechos = {k for k in cubo.subidos if k.startswith('palabras-recuento-')}
        self.assertEqual(hechos & {f'palabras-recuento-{self.dia(i)}.json' for i in range(10, 30)},
                         {f'palabras-recuento-{self.dia(i)}.json' for i in (27, 28, 29)})

    def test_un_trozo_nuevo_con_el_indice_de_ayer(self):
        """Lo que dice el contrato: casar por fecha y dividir siempre dentro."""
        cubo = Cubo(self.objetos)
        self.ejecutar(cubo)
        ayer = json.loads(cubo.objetos['palabras.json'])
        dias = {self.dia(i): [tit(f'La vivienda {n}') for n in range(i + 1)] for i in range(4)}     # la noche siguiente
        ind = indice(dias)
        trozo = busca(ind, 'vivienda')
        x = trozo['p']['vivienda']
        fechas = [(date.fromisoformat(trozo['hasta']) - timedelta(days=i)).isoformat()
                  for i in range(len(x['s']))][::-1]
        por_fecha = dict(zip(fechas, x['s']))
        self.assertEqual({d: por_fecha[d] for d in ayer['dias'] if d in por_fecha},
                         {self.dia(i): i + 1 for i in (3, 2, 1)})
        self.assertEqual(len(trozo['titulares_dia']), len(x['s']))
        self.assertEqual(sum(x['d'][1::3]), sum(trozo['titulares_medio']))

    def test_si_algo_no_sube_el_indice_se_queda_como_estaba(self):
        cubo = Cubo({**self.objetos, 'palabras.json': b'{"viejo":1}'}, falla='palabras-lista')
        with self.assertRaises(SystemExit):
            self.ejecutar(cubo)
        self.assertEqual(cubo.objetos['palabras.json'], b'{"viejo":1}')

    def test_la_limpieza_del_recolector_no_borra_nada_de_esto(self):
        cubo = Cubo(self.objetos)
        self.ejecutar(cubo)
        cubo.objetos[f'{self.dia(1)}-{99:010d}.json'] = b'{}'       # un huérfano de verdad
        temas = [f'palabras-temas-{self.dia(1)}.json', f'palabras-temas-titulares-{self.dia(1)}.json',
                 f'palabras-medio-d-a.test.json']
        cubo.objetos.update(dict.fromkeys(temas, b'{}'))
        antes = set(cubo.objetos)
        with patch.object(r2, '_r2_client', return_value=cubo), contextlib.redirect_stdout(io.StringIO()):
            r2.limpiar_r2_huerfanos({'dias': [], 'archivo': []}, forzar_scan=True)
        borrados = antes - set(cubo.objetos)
        self.assertIn(f'{self.dia(1)}-{99:010d}.json', borrados)
        self.assertEqual([k for k in borrados if k.startswith('palabras')], [])


if __name__ == '__main__':
    unittest.main()
