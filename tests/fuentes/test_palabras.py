import unittest

from cosecha import palabras as P


def tit(t, d='a.test', h='10:00'):
    return P.Titular(d, t, f'https://{d}/x', h)


class Troceado(unittest.TestCase):
    def test_pliega_tildes_y_conserva_enie_y_cedilla(self):
        self.assertEqual(P.plegar('AMNISTÍA Año Plaça pingüino'), 'amnistia año plaça pinguino')

    def test_quita_la_elision_y_devuelve_lo_escrito(self):
        x = tit("Detingut un home a l'Hospital de Sant Pau")
        self.assertIn('hospital', x.claves)
        i = x.claves.index('hospital')
        self.assertEqual(x.trozo(i, i + 4), 'Hospital de Sant Pau')

    def test_la_mayuscula_que_abre_frase_no_dice_nada(self):
        x = tit('Vivienda y Junta: Azaña')
        self.assertEqual(list(x.mayus), [2, 0, 1, 2])

    def test_las_formulas_se_reconocen(self):
        self.assertTrue(tit('Horóscopo de hoy para Aries').formula())
        self.assertFalse(tit('El precio de la luz sube un 3 %').formula())


class Lectura(unittest.TestCase):
    PAYLOAD = {
        'fecha': '2026-12-29',
        'medios': {'a.test': {'g': 'Nacional', 'h': 'www.a.test'}, 'b.test': {'g': 'Regional · Galicia'},
                   'c.test': {'g': 'Internacional · Italia'}, 'd.test': {'g': 'Deportes'}},
        'noticias': [
            {'d': 'a.test', 't': 'Sube la vivienda', 'u': '/economia/1.html', 'p': '09:30',
             'a': [{'d': 'b.test', 'u': '/2', 'p': '10:00'}, {'d': 'c.test', 'u': '/3'},
                   {'d': 'd.test', 'c': '2026-12-29T11:00:00+01:00'}]},
            {'d': 'a.test', 't': 'Sube la vivienda', 'u': '/otra'},
        ]}

    def test_expande_copias_filtra_ambito_y_no_repite(self):
        xs = P.leer_titulares(self.PAYLOAD)
        self.assertEqual([(x.d, x.t, x.h) for x in xs],
                         [('a.test', 'Sube la vivienda', '09:30'), ('b.test', 'Sube la vivienda', '10:00'),
                          ('d.test', 'Sube la vivienda', '11:00')])
        self.assertEqual([x.hd for x in xs], [True, True, False])
        self.assertEqual(xs[0].u, 'https://www.a.test/economia/1.html')
        self.assertEqual(xs[0].s, 'economia')


class Guiones(unittest.TestCase):
    def test_el_guion_une_solo_si_toca_una_cifra(self):
        self.assertEqual(tit('El Madrid-Barça del 8-M, con el F-35 y Castilla-La Mancha').claves,
                         ('el', 'madrid', 'barça', 'del', '8-m', 'con', 'el', 'f-35', 'y', 'castilla', 'la', 'mancha'))


class Nombres(unittest.TestCase):
    N = P.cargar_nombres([
        {'id': 'ia', 'nombre': 'Inteligencia artificial', 'tipo': 'concepto',
         'formas': ['IA', 'inteligencia artificial']},
        {'id': 'barça', 'nombre': 'FC Barcelona', 'tipo': 'club',
         'formas': ['FC Barcelona', 'Barça', 'el Barcelona'], 'salvo': ['el Barcelona Supercomputing']},
    ])

    def en(self, t):
        x = P.Titular('a.test', t, nombres=self.N)
        return [(i, x.trozo(a, b)) for i, a, b in x.n]

    def test_junta_formas_y_no_la_ciudad(self):
        self.assertEqual(self.en('La IA es inteligencia artificial'),
                         [('ia', 'IA'), ('ia', 'inteligencia artificial')])
        self.assertEqual(self.en('Golea el Barcelona en Sevilla'), [('barça', 'el Barcelona')])
        self.assertEqual(self.en('Llueve en Barcelona'), [])

    def test_la_mayuscula_de_la_forma_se_exige(self):
        self.assertEqual(self.en('Ella ia dormir'), [])

    def test_salvo_gana_sin_contar(self):
        self.assertEqual(self.en('Abre el Barcelona Supercomputing Center'), [])

    def test_una_forma_no_puede_estar_en_dos(self):
        with self.assertRaisesRegex(ValueError, 'está en'):
            P.cargar_nombres([{'id': 'a', 'nombre': 'IA', 'tipo': 'x', 'formas': ['IA']},
                              {'id': 'b', 'nombre': 'ia', 'tipo': 'x', 'formas': ['ia']}])

    def test_la_tabla_de_verdad_es_valida_y_usa_los_catalogos(self):
        n = P.cargar_nombres()
        x = P.Titular('a.test', 'Lluvia en Donostia y San Sebastián', nombres=n)
        self.assertEqual({i for i, _, _ in x.n}, {'municipio:20069'})

    def test_la_tabla_de_verdad_junta_y_no_confunde(self):
        n = P.cargar_nombres()
        self.assertLessEqual(len(n.fichas), 50)
        for t, ids in (
            ('Atac dels EUA a Cuba', {'estados-unidos'}),
            ('Un avión cruza medio EE. UU. sin piloto', {'estados-unidos'}),
            ('Bravo ya dirige al Málaga y llueve en Málaga', {'malaga-cf'}),
            ('El Valencia Basket visita Vitoria', set()),
            ('Avanza la residencia de Quintanar del Rey', set()),
            ('Sorteo de la Copa del Rey', set()),
            ('Las consultas del Rey con los partidos', {'felipe-vi'}),
            ('El Papa recibe al rey emérito Juan Carlos I', {'papa-leon-xiv', 'juan-carlos-i'}),
            ('Plantón al Rey emérito', {'juan-carlos-i'}),
            ('El Papá Noel de Vigo', set()),
            ('Rafa Nadal vuelve a la pista', set()),
            ('Els plats de Nadal', {'navidad'}),
            ('La Real Academia de Medicina premia a la Real', {'real-sociedad'}),
            ('Trump niega que el Congreso de EE UU lo frene', {'estados-unidos'}),
            ('Entra en el Congreso de los Diputados', {'congreso-diputados'}),
            ('El Tenerife viaja a Castelló', {'cd-tenerife', 'provincia:12'}),
            ('Atlético de Madrid C - Salamanca UDS en directo', set()),
            ('Al Pucela no le gustan las noches tranquilas', {'real-valladolid'}),
            ('La Pucela SanSil reunirá a más de 7.000', set()),
            ('El quinto premio sonríe al Pucela Basket', set()),
            ('El Supremo estadounidense avala la medida', set()),
        ):
            with self.subTest(t):
                self.assertEqual({i for i, _, _ in P.Titular('a.test', t, nombres=n).n}, ids)
        x = P.Titular('a.test', 'El Congreso de EE UU y el Real Madrid-Barça en la Real Academia y la Real', nombres=n)
        self.assertEqual([(i, x.trozo(a, b)) for i, a, b in x.n], [
            ('estados-unidos', 'EE UU'), ('real-madrid', 'Real Madrid'),
            ('fc-barcelona', 'Barça'), ('real-sociedad', 'la Real')])


class Recuento(unittest.TestCase):
    def test_palabra_por_medio_sin_filtrar_y_una_vez_por_titular(self):
        xs = [P.Titular(d, t, nombres=Nombres.N) for d, t in (
            ('a.test', 'La vivienda y las viviendas de la IA'), ('a.test', 'La vivienda sube'),
            ('b.test', 'Más inteligencia artificial, la IA'))]
        r = P.recuento(xs, P.Vocabulario([xs], Nombres.N), '2026-12-29')
        self.assertEqual((r['medios'], r['titulares']), (['a.test', 'b.test'], [2, 1]))
        self.assertEqual(r['palabras']['la'], [0, 2, 1, 1])
        self.assertEqual((r['palabras']['vivienda'], r['palabras']['viviendas']), ([0, 2], [0, 1]))
        self.assertEqual(r['nombres'], {'barça': [], 'ia': [0, 1, 1, 1]})

    def test_ya_contado_y_lo_que_se_busco_sin_salir(self):
        voc = P.Vocabulario([[P.Titular('a.test', f'Una expresión hecha {i} y la vivienda', nombres=Nombres.N)
                              for i in 'abcdef'] + [tit(f'Llueve {i}') for i in range(20)]], Nombres.N)
        xs = [P.Titular('a.test', t, nombres=Nombres.N) for t in ('La vivienda y las viviendas', 'Ella ia dormir')]
        voc.canon['viviendas'] = 'vivienda'
        r = P.recuento(xs, voc, '2026-12-29')
        self.assertEqual((r['formas'], r['juntas']), ({'vivienda': ['vivienda', 'viviendas']}, {'vivienda': [0, 1]}))
        self.assertEqual(r['nombres'], {'barça': [], 'ia': []})
        self.assertEqual(r['expresiones'].get('expresion hecha'), [])
        self.assertTrue(P.recuento_valido(r, '2026-12-29'))
        self.assertFalse(P.recuento_valido(r, '2026-12-28'))


class Vocabulario(unittest.TestCase):
    def setUp(self):
        asuntos = ['sanidad', 'cultura', 'justicia', 'pesca', 'banca', 'moda', 'defensa', 'vela']
        self.voc = P.Vocabulario([[tit(f'Avance de la inteligencia artificial en la {a}') for a in asuntos]
                                  + [tit(f'Ayer valida el juez la {a} y los incendios') for a in asuntos]
                                  + [tit(f'Contra el incendio, la {a} y Reyes') for a in asuntos]
                                  + [tit(f'Hoy el rey visita la {a}') for a in asuntos]])

    def test_expresion_en_minuscula(self):
        self.assertIn('inteligencia artificial', self.voc.expresiones)

    def test_sustantivo_y_verbo(self):
        self.assertTrue(self.voc.sustantivo('incendio'))
        self.assertFalse(self.voc.sustantivo('valida'))

    def test_plurales_que_lo_parecen(self):
        voc = P.Vocabulario([[tit(f'Hoy {a} {i}') for a, n in (
            ('la crisis', 40), ('crisi', 3), ('líderes', 5), ('líder', 4), ('lidere', 2), ('taxis', 3), ('taxi', 9),
            ('vino', 5), ('vi', 5), ('lluvia', 5)) for i in range(n)]])
        self.assertEqual([voc.clave(c) for c in ('crisis', 'lideres', 'taxis', 'vino')],
                         ['crisis', 'lider', 'taxi', 'vino'])

    def test_ante_la_duda_el_plural_va_aparte(self):
        frases = {'el equipo gana': 9, 'ellos ganan': 2, 'van a ganar': 2, 'vuelve con las ganas': 5,
                  'el juez obre bien': 3, 'acaben les obres': 5, 'fan una obra': 9, 'hoy sales tarde': 3, 'ella sale': 6,
                  'echa la sal': 4, 'la enfermedad de esclerosis': 6, 'recerca de esclerosi': 3,
                  'cumplen sus funciones': 6, 'es una funcion': 4, 'eso funciona': 9,
                  'compra la casa': 9, 'vende las casas': 5}
        voc = P.Vocabulario([[tit(f'Hoy {f} {i}') for f, n in frases.items() for i in range(n)]])
        self.assertEqual({c: voc.clave(c) for c in ('ganas', 'obres', 'sales', 'esclerosis', 'funciones', 'casas')},
                         {'ganas': 'ganas', 'obres': 'obres', 'sales': 'sales', 'esclerosis': 'esclerosis',
                          'funciones': 'funcion', 'casas': 'casa'})

    def test_un_plural_no_lleva_a_otro_plural(self):
        voc = P.Vocabulario([[tit(f'Hoy {a} {i}') for a, n in (('los marqueses', 4), ('el marques', 4), ('la marque', 3))
                              for i in range(n)]])
        self.assertEqual([voc.clave(c) for c in ('marqueses', 'marques')], ['marques', 'marques'])
        voc = P.Vocabulario([[tit(f'Hoy {a} {i}') for a, n in (('fotos precioses', 1), ('los precios', 5), ('el precio', 9))
                              for i in range(n)]])
        self.assertEqual([voc.clave(c) for c in ('precioses', 'precios')], ['precioses', 'precio'])

    def test_junta_plurales_pero_no_nombres(self):
        self.assertEqual(self.voc.clave('incendios'), 'incendio')
        self.assertEqual(self.voc.clave('reyes'), 'reyes')


class Temas(unittest.TestCase):
    def setUp(self):
        ruido = [tit(f'La {a} de {b} mejora según el informe', f'm{i % 9}.test')
                 for i, (a, b) in enumerate((a, b) for a in ('pesca', 'moda', 'banca', 'vela')
                                            for b in ('Cuenca', 'Soria', 'Vigo', 'Lugo'))]
        frases = ['Un incendio en el puerto de Gijón quema cien coches',
                  'Arden cien coches en el puerto de Gijón', 'El puerto de Gijón, en llamas: cien coches quemados',
                  'Gijón investiga el incendio del puerto y los coches', 'Los coches del puerto de Gijón seguían ardiendo']
        self.hoy = ruido + [tit(f, f'm{i}.test') for i, f in enumerate(frases * 2)]
        self.previo = ruido
        voc = P.Vocabulario([self.previo, self.hoy])
        antes = [P.preparar(self.previo, voc)] * 8
        medios = {f'm{i}.test': {'g': 'Regional · Asturias' if i < 5 else 'Nacional'} for i in range(10)}
        self.temas, self.titulares = P.temas(P.Dia(self.hoy, antes, voc), antes, medios)

    def test_una_noticia_un_tema_con_todos_sus_titulares(self):
        self.assertEqual(len(self.temas), 1)
        tema = self.temas[0]
        self.assertIn('Gijón', ' '.join(tema['nombre']))
        self.assertEqual((tema['medios'], tema['titulares']), (10, 10))
        self.assertEqual(len(self.titulares[tema['id']]), 10)
        self.assertEqual(tema['grupos'], {'Nacional': [5, 5], 'Regional · Asturias': [5, 5]})
        self.assertEqual(len(tema['serie']['medios']), 9)
        self.assertEqual(len({e['d'] for e in tema['ejemplos']}), len(tema['ejemplos']))

    def test_concentra_es_mas_del_doble_con_las_cifras_publicadas(self):
        total = {'Regional · A': [100, 3], 'Regional · B': [100, 3], 'Nacional': [100, 3]}
        for casos, sale in ((20, ['Regional · A']), (10, []), (3, [])):      # 10 es el doble justo
            self.assertEqual(P._concentra({'Regional · A': [casos, 2], 'Nacional': [10, 2]}, total), sale)

    def test_las_formulas_no_estan_en_ninguna_de_las_dos_partes(self):
        xs = [tit('Horóscopo de Aries'), tit('Sube la luz'), tit('Sube la luz', 'b.test')]
        dia = P.Dia(xs, [], P.Vocabulario([xs]))
        self.assertEqual(dia.por_grupo({'a.test': {'g': 'Nacional'}, 'b.test': {'g': 'Regional · A'}}),
                         {'Nacional': [1, 1], 'Regional · A': [1, 1]})

    def test_lo_de_todos_los_dias_no_es_tema(self):
        voc = P.Vocabulario([self.hoy])
        antes = [P.preparar(self.hoy, voc)] * 8
        temas, _ = P.temas(P.Dia(self.hoy, antes, voc), antes, {})
        self.assertEqual(temas, [])


if __name__ == '__main__':
    unittest.main()
