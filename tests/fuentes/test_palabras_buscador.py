from datetime import date
import json
from pathlib import Path
import tempfile
import unittest

from cosecha import palabras as P
from cosecha import palabras_ajustes as aj
from cosecha import palabras_buscador as B
from cosecha import palabras_lugares as L
import palabras as guion

NOMBRES = P.cargar_nombres([
    {'id': 'ia', 'nombre': 'Inteligencia artificial', 'tipo': 'concepto', 'formas': ['IA', 'inteligencia artificial']},
    {'id': 'eeuu', 'nombre': 'Estados Unidos', 'tipo': 'lugar', 'formas': ['Estados Unidos', 'EE UU']}])
MEDIOS = {'a.test': {'n': 'A', 'g': 'Nacional', 'l': 'es'}, 'b.test': {'n': 'B', 'g': 'Regional · Galicia', 'l': 'gl'},
          'c.test': {'n': 'C', 'g': 'Deportes', 'l': 'es'}}


def tit(t, d='a.test', h='10:00', s=None):
    return P.Titular(d, t, f'https://{d}/{abs(hash(t))}', h, s, True, NOMBRES)


def indice(dias, medios=MEDIOS, antiguos=None):
    return B.Indice(dias, medios, P.Vocabulario(dias.values(), NOMBRES), antiguos)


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
        self.assertEqual((x['n'], x['s'], x['m']), (4, [3, None, 1], [3, None, 1]))
        self.assertEqual(x['v'], {'vivienda': 4, 'viviendas': 1})
        medios = {f['medios'][x['d'][i]]: x['d'][i + 1:i + 3] for i in range(0, len(x['d']), 3)}
        self.assertEqual(medios, {'a.test': [2, 1], 'b.test': [1, 1], 'c.test': [1, 0]})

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
        viejos = [tit('Viviendas y pisos'), tit('La IA', 'b.test')]
        r = json.loads(json.dumps(P.recuento(viejos, P.Vocabulario([viejos], NOMBRES), '2026-12-26')))
        ind = indice(self.dias, antiguos={'2026-12-26': r})
        self.assertEqual(ind.fechas[0], '2026-12-26')
        self.assertEqual(busca(ind, 'vivienda')['p']['vivienda']['s'], [1, 3, None, 1])
        ia = busca(ind, 'inteligencia artificial')['p']['inteligencia artificial']
        self.assertEqual((ia['s'], ia['n']), ([1, 0, None, 3], 3))     # n es del periodo con titulares
        self.assertEqual(ind.total_dia, [2, 3, None, 4])


class Propias(unittest.TestCase):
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
        self.assertIn(['sidra', 'Sidra', 30, 0, 0], [[*x[:4], 0] for x in f['palabras']])


class Lugares(unittest.TestCase):
    def test_solo_un_sitio_o_un_gentilicio(self):
        galicia = L.todos()['Galicia']
        for k in ('lugo', 'santiago de compostela', 'gallega', 'coruñes'):
            self.assertTrue(L.es_lugar(k, galicia), k)
        self.assertFalse(L.es_lugar('xunta de galicia', galicia))
        self.assertFalse(L.es_lugar('cadiz', galicia))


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


if __name__ == '__main__':
    unittest.main()
