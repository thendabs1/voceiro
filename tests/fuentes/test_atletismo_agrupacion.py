"""Agrupación de fichas de atletismo al publicar: qué sale junto, qué no, y sin tocar datos."""
from copy import deepcopy
from itertools import permutations, product
import json
import sqlite3
import unittest
from unittest.mock import patch

from agenda import atletismo, atletismo_agrupacion as agrupacion, atletismo_coincidencias as c
from agenda import atletismo_conciliacion as conciliacion, nucleo, publicacion
from agenda.lectura import planificar, preparar
from test_agenda import construir, ficha
from agenda.transicion import ampliar
from test_atletismo_coincidencias import AHORA, entrada
from test_atletismo_uniones import LUEGO, REFLEJO, cita, destinos, guardar

PUBLICAS = ['rfea', 'fga', 'fca']


def publicar(n, fuentes=PUBLICAS, **opciones):
    opciones = {'agrupar_atletismo': True, **opciones}
    return publicacion.proyectar(n, [f for f in fuentes if f in n['fuentes']], AHORA, **opciones)


def fichas(p):
    """Qué fichas salen juntas, sin mirar los ID."""
    return {frozenset(f['url'] for f in e['fuentes']) for e in p['eventos']}


def ref(n, fuente, i):
    return next(r for r in n['referencias'].values()
                if (r['proveedor'], r['tipo_externo'], r['id_externo']) == (fuente, 'competicion', i))


def una(fuente, i, nombre, sede, dia, **cambios):
    return entrada(fuente, i, nombre=nombre, lugar={'nombre': sede}, inicio=dia, fin=dia,
                   url=f'{atletismo.FUENTES[fuente][1]}/{i}', **cambios)


# Fichas reales del registro: las que tienen que seguir aparte aunque se parezcan.
APARTE = {
    'Castro': [una('rfea', '64834', 'Campeonato de España de Marcha de Invierno de Promoción y 10 km Master', 'Castro Urdiales', '2026-12-13'),
               una('fca', '80237', 'Campionat d’Espanya de Marxa d’Hivern de Promoció', 'Castro Urdiales', '2026-12-13', metadatos=REFLEJO),
               una('fca', '80239', 'Campionat d’Espanya de 10 Km Marxa en ruta Màster', 'Castro Urdiales', '2026-12-13', metadatos=REFLEJO),
               una('fga', '112766', 'Campionato de España de Marcha de Inverno de Promoción 2026', 'Castro Urdiales', '2026-12-13', metadatos=REFLEJO),
               una('fga', '112768', 'Campionato de España 10 Km Marcha Ruta Máster', 'Castro Urdiales', '2026-12-13', metadatos=REFLEJO)],
    'Nassos': [una('rfea', '67588', 'B100 Cursa dels Nassos', 'Barcelona', '2026-12-31'),
               una('fca', '83074', 'B100 Cursa dels Nassos (5 i 10 Km)', 'Barcelona', '2026-12-31')],
    'Ourense': [una('rfea', '69226', 'Campeonato de España de Short Track por Clubes - Copa Joma', 'Ourense (i)', '2027-01-30'),
                una('rfea', '69227', 'Campeonato de España de Short Track por Clubes - Copa Iberdrola', 'Ourense (i)', '2027-01-30'),
                una('fca', '87404', 'Campionat d’Espanya de Clubs ST (Copa Joma i Copa Iberdrola)', 'Ourense', '2027-01-30', metadatos=REFLEJO),
                una('fga', '128915', 'Campionato de España de Short Track por Clubs – Copa Joma – Copa Iberdrola 2027', 'Ourense', '2027-01-30', metadatos=REFLEJO)],
    'marcha de Valencia': [
        una('rfea', '69244', 'Campeonato de España de Marcha de M. Maratón, 10 km sub-20/sub-18 y 5 km sub-16', 'Valencia', '2027-02-14'),
        una('fga', '128930', 'Campionato de España de Marcha de Medio Maratón, 10 km Sub20-Sub18, 5 km Sub16 2027', 'Valencia', '2027-02-14', metadatos=REFLEJO),
        una('fca', '87420', 'Campionat d’Espanya de Marxa Absolut, S23 i Màster (Mitja Marató) i S20, S18, S16', 'Valencia', '2027-02-14', metadatos=REFLEJO),
        una('fca', '87421', 'Campionat d’Espanya de Marxa per Federacions Autonòmiques S20 i S16', 'Valencia', '2027-02-14', metadatos=REFLEJO)]}


def decision(i, conservar, **referencias):
    return {'id': i, 'referencias': referencias, 'conservar': conservar,
            'revision': {'fecha': '2026-12-31', 'criterio': 'x', 'evidencias': ['https://example.org']}}


def renumerar(n, fuente, *ids):
    """La fuente da a la cita, uno tras otro, los `ids`; el primero es el guardado."""
    for dia, (viejo, nuevo) in enumerate(zip(ids, ids[1:]), 3):
        e, cuando = cita(fuente, nuevo), f'2026-11-{dia:02}T20:00:00+01:00'
        e['eventos'][0]['renumerada_de'] = viejo
        n = atletismo.registrar_ausencias(atletismo.importar(n, e, cuando), fuente, [
            {'id': a, 'motivo': 'renumerada', 'url': 'https://example.org', 'comprobado': cuando,
             'detalle': {'renumerada_como': b}} for a, b in zip(ids, ids[1:dia - 1])])
    return n


def con_sede_retirada(*otras):
    """FCA y RFEA ya unidas; la sede guardada es la de una ficha de FCA que se renumeró."""
    n = atletismo.importar(guardar(cita('fca', '1', sede='Antequera (Màlaga)')), cita('rfea'), AHORA)
    nueva = cita('fca', '2', sede='Antequera (Màlaga)')
    nueva['eventos'][0]['renumerada_de'] = '1'
    n = atletismo.registrar_ausencias(atletismo.importar(n, nueva, LUEGO), 'fca', [
        {'id': '1', 'motivo': 'renumerada', 'url': 'https://example.org', 'comprobado': LUEGO,
         'detalle': {'renumerada_como': '2'}}])
    for e in otras:
        with patch.object(c, 'decidir', return_value={'estado': 'nueva', 'candidatos': []}):
            n = atletismo.importar(n, e, LUEGO)
    return n


def cortas(p, entradas):
    nombres = {e['eventos'][0]['url']: e['eventos'][0]['id'] for e in entradas}
    return {frozenset(nombres[u] for u in g) for g in fichas(p)}


class Grupos(unittest.TestCase):
    def test_lo_seguro_y_lo_registrado_en_las_seis_llegadas(self):
        """Mismo grupo, mismo ID y misma publicación, llegue antes quien llegue."""
        marcha = APARTE['marcha de Valencia'][:3]  # Por el registro: el comparador se abstiene.
        for nombre, entradas in (('uniones', [cita(f) for f in PUBLICAS]), ('registro', marcha)):
            salidas = []
            for orden in permutations(entradas):
                n = guardar(*orden, separadas=True)
                self.assertEqual(len(set(destinos(n).values())), 3)
                salidas.append(publicar(n))
            with self.subTest(nombre):
                self.assertEqual(len(salidas[0]['eventos']), 1)
                self.assertEqual(len(salidas[0]['alias']), 2)
                for otra in salidas[1:]:
                    self.assertEqual(otra, salidas[0])
                self.assertEqual(salidas[0]['eventos'][0]['id'], destinos(n)[('rfea', entradas[0]['eventos'][0]['id'])])

    def test_llegadas_en_dias_distintos_y_uniones_al_importar(self):
        marcha = APARTE['marcha de Valencia'][:3]
        for nombre, entradas in (('uniones', [cita(f) for f in PUBLICAS]), ('registro', marcha)):
            salidas = []
            for orden in permutations(entradas):
                # `unidas` llegan primero con la importación normal, que ya las une; las demás, aparte.
                for unidas in (0, 2, 3):
                    n = None
                    for dia, e in enumerate(orden, 1):
                        cuando = f'2026-11-{dia:02}T20:00:00+01:00'
                        if dia > unidas:
                            with patch.object(c, 'decidir', return_value={'estado': 'nueva', 'candidatos': []}):
                                n = atletismo.importar(n, e, cuando)
                        else:
                            n = atletismo.importar(n, e, cuando)
                    ids = destinos(n)
                    p = publicar(n)
                    with self.subTest(nombre, orden=[e['fuente'] for e in orden], unidas=unidas):
                        self.assertEqual(len(set(ids.values())), {0: 3, 2: 2, 3: 1}[unidas])
                        self.assertEqual({len(g) for g in fichas(p)}, {3})
                        e, = p['eventos']
                        self.assertEqual(p['alias'], {i: e['id'] for i in set(ids.values()) - {e['id']}})
                        if unidas == 3:  # Lo ya unido sale igual que sin agrupar.
                            del p['alias']
                            self.assertEqual(p, publicar(n, agrupar_atletismo=False))
                        elif not unidas:
                            salidas.append([e['id'], e['nombres'], e['programacion']['valor'],
                                            e['programacion']['conflicto'], e['lugar']['valor'], e['lugar']['conflicto']])
            for otra in salidas[1:]:
                self.assertEqual(otra, salidas[0])

    def test_conjuntos_y_partes_siguen_aparte_en_cualquier_llegada(self):
        esperado = {'Castro': [{'64834'}, {'80237', '112766'}, {'80239', '112768'}], 'Nassos': [{'67588'}, {'83074'}],
                    'Ourense': [{'69226'}, {'69227'}, {'87404', '128915'}],
                    'marcha de Valencia': [{'69244', '128930', '87420'}, {'87421'}]}
        for nombre, entradas in APARTE.items():
            # Cada fuente llega entera, y sus fichas, en un orden y en el contrario.
            for fuentes, sentido in product(permutations(dict.fromkeys(e['fuente'] for e in entradas)), (1, -1)):
                orden = [e for f in fuentes for e in entradas[::sentido] if e['fuente'] == f]
                with self.subTest(nombre, orden=fuentes, sentido=sentido):
                    p = publicar(guardar(*orden, separadas=True))
                    self.assertEqual(cortas(p, entradas), {frozenset(g) for g in esperado[nombre]})

    def test_mismos_grupos_que_aplicar_el_registro_y_las_uniones_en_la_base(self):
        n = guardar(*[cita(f) for f in PUBLICAS], *(e for es in APARTE.values() for e in es), separadas=True)
        unida, _ = conciliacion.conciliar(n)
        unida, _ = conciliacion.conciliar(unida, conciliacion.automaticas(unida))
        self.assertEqual(fichas(publicar(n)), fichas(publicar(unida, agrupar_atletismo=False)))
        # Sobre lo ya conciliado no queda nada que agrupar ni se deshace.
        self.assertEqual(publicar(unida)['alias'], {})

    def test_quitar_una_decision_separa_el_grupo_sin_tocar_datos(self):
        entradas = APARTE['marcha de Valencia'][:3]
        n = guardar(*entradas, separadas=True)
        copia = deepcopy(n)
        self.assertEqual(len(publicar(n)['eventos']), 1)
        quedan = [r for r in c.revisiones_identidad() if '69244' not in r['referencias'].values()]
        with patch.object(c, 'revisiones_identidad', return_value=quedan):
            p = publicar(n)
        self.assertEqual((len(p['eventos']), p['alias']), (3, {}))
        self.assertEqual({e['id'] for e in p['eventos']}, set(destinos(n).values()))
        self.assertEqual(n, copia)

    def test_una_separacion_nueva_deshace_lo_seguro(self):
        n = guardar(*[cita(f) for f in PUBLICAS], separadas=True)
        nueva = {'id': 'prueba', 'referencia': {'fuente': 'rfea', 'id': 'rfea'},
                 'contiene': [['fca', 'fca'], ['fga', 'fga']], 'revision': {}}
        with patch.object(c, 'separaciones', return_value=[nueva]):
            self.assertEqual(cortas(publicar(n), [cita(f) for f in PUBLICAS]),
                             {frozenset(['rfea']), frozenset(['fca', 'fga'])})

    def test_con_dudas_la_decision_no_se_aplica_y_se_avisa(self):
        n = guardar(*APARTE['Castro'][:2], separadas=True)
        contradicha = {'id': 'mala', 'referencias': {'rfea': '64834', 'fca': '80237'}, 'conservar': 'rfea'}
        self.assertEqual(agrupacion.agrupar(n, c.vigentes(n), [contradicha]),
                         ([], [{'decision': 'mala', 'motivo': 'la contradice una separación'}]))
        # Una ficha que ya comparte identidad con otra que nadie citó no la arrastra.
        n = guardar(*[cita(f) for f in PUBLICAS], separadas=True)
        citas = c.vigentes(n)
        fga = next(x for x in citas if x['fuente'] == 'fga')
        next(x for x in citas if x['fuente'] == 'fca')['destino'] = fga['destino']
        with patch.object(c, 'uniones', return_value=[]):
            grupos, avisos = agrupacion.agrupar(n, citas, [
                {'id': 'corta', 'referencias': {'rfea': 'rfea', 'fga': 'fga'}, 'conservar': 'rfea'}])
        self.assertEqual((grupos, [a['decision'] for a in avisos]), ([], ['corta']))

    def igual_que_la_base(self, n, decisiones, esperado):
        """`esperado`: cuántas fichas publicadas lleva cada cita."""
        unida, _ = conciliacion.conciliar(n, decisiones)
        unida, _ = conciliacion.conciliar(unida, conciliacion.automaticas(unida))
        with patch.object(agrupacion, 'registradas', return_value=decisiones):
            p = publicar(n)
        self.assertEqual(sorted(map(len, fichas(p))), esperado)
        self.assertEqual(fichas(p), fichas(publicar(unida, agrupar_atletismo=False)))

    def test_lo_automatico_no_junta_dos_id_de_una_fuente(self):
        for otras in ([], [cita('fga')], [cita('fga'), cita('fca')]):
            n = guardar(cita('rfea'), cita('rfea', 'nivel-ii:x'), *otras, separadas=True)
            self.assertEqual(len(c.uniones(c.vigentes(n))), 1)
            self.igual_que_la_base(n, [], [1] * (2 + len(otras)))

    def test_lo_automatico_no_junta_dos_identidades_que_ya_reunieron_otra(self):
        wa = cita('wa', nombre=cita('rfea')['eventos'][0]['nombre'])
        n = guardar(*[cita(f) for f in PUBLICAS], wa, separadas=True)
        dos = [decision('a', 'rfea', rfea='rfea', fga='fga'), decision('b', 'fca', fca='fca', wa='wa')]
        # Da igual que las reuniera la base o que las reúna el registro en esta publicación.
        for guardada in (n, conciliacion.conciliar(n, dos)[0]):
            self.igual_que_la_base(guardada, dos, [1, 2])
        self.igual_que_la_base(n, dos[:1], [3])

    def test_una_cita_renumerada_se_cita_por_cualquiera_de_sus_id(self):
        n = renumerar(guardar(cita('rfea'), cita('fca', '1'), separadas=True), 'fca', '1', '2', '3')
        vigente, = (x for x in c.vigentes(n) if x['fuente'] == 'fca')
        self.assertEqual((vigente['id'], vigente['metadatos']['renumerada_de']), ('3', '1'))
        for i in '123':
            with self.subTest(i):
                separacion = {'id': 's', 'referencia': {'fuente': 'rfea', 'id': 'rfea'},
                              'contiene': [['fca', i]], 'revision': {}}
                with patch.object(c, 'separaciones', return_value=[separacion]):
                    self.igual_que_la_base(n, [], [1, 1])
                    for citada in '123':
                        self.igual_que_la_base(n, [decision('d', 'fca', rfea='rfea', fca=citada)], [1, 1])
                with patch.object(c, 'uniones', return_value=[]):
                    self.igual_que_la_base(n, [decision('d', 'fca', rfea='rfea', fca=i)], [2])

    def test_basta_separar_los_extremos_de_tres_por_un_id_intermedio(self):
        n = guardar(cita('rfea'), cita('fga'), cita('fca', '1'), separadas=True)
        n = renumerar(n, 'fca', '1', '2', '3')
        las_tres = decision('d', 'rfea', rfea='rfea', fga='fga', fca='3')
        self.igual_que_la_base(n, [], [3])
        separacion = {'id': 's', 'referencia': {'fuente': 'rfea', 'id': 'rfea'},
                      'contiene': [['fca', '2']], 'revision': {}}
        with patch.object(c, 'separaciones', return_value=[separacion]):
            self.igual_que_la_base(n, [], [1, 1, 1])
            self.igual_que_la_base(n, [las_tres], [1, 1, 1])

    def test_una_decision_contradicha_no_elige_el_id_aunque_falte_una_ficha(self):
        n = guardar(cita('rfea'), cita('fca'), separadas=True)
        manda = decision('d', 'fca', fca='fca', fga='fga')
        separacion = {'id': 's', 'referencia': {'fuente': 'fga', 'id': 'fga'},
                      'contiene': [['fca', 'fca']], 'revision': {}}
        for separaciones, fuente, avisos in (
                ([], 'fca', []),
                ([separacion], 'rfea', [{'decision': 'd', 'motivo': 'la contradice una separación'}])):
            with patch.object(c, 'separaciones', return_value=separaciones):
                (grupo,), dudas = agrupacion.agrupar(n, c.vigentes(n), [manda])
            self.assertEqual((grupo[0], dudas), (destinos(n)[(fuente, fuente)], avisos))

    def test_el_id_no_depende_de_lo_que_ya_estuviera_unido(self):
        # Dos y dos fuentes: sin nada más mandaría RFEA.
        wa = cita('wa', nombre=cita('rfea')['eventos'][0]['nombre'])
        n = guardar(*[cita(f) for f in PUBLICAS], wa, separadas=True)
        ids = {f: i for (f, _), i in destinos(n).items()}
        manda = decision('d', 'fca', fca='fca', fga='fga')

        def juntar(n, a, b):
            # Como las une la importación: sin `conciliaciones`.
            n = deepcopy(n)
            ref(n, b, b)['destino'] = ref(n, a, a)['destino']
            return c.vigentes(n)

        for citas in (juntar(n, 'rfea', 'wa'),
                      [x if x['fuente'] != 'fga' else {**x, 'destino': ref(n, 'fca', 'fca')['destino']}
                       for x in juntar(n, 'rfea', 'wa')]):
            (grupo,), _ = agrupacion.agrupar(n, citas, [manda])
            self.assertEqual(grupo[0], ids['fca'])
        # La que ya absorbió otra en la base conserva su ID, como en `automaticas`.
        n, _ = conciliacion.conciliar(n, [manda])
        (grupo,), _ = agrupacion.agrupar(n, juntar(n, 'rfea', 'wa'), [])
        self.assertEqual(grupo[0], ids['fca'])

    def test_basta_con_las_fichas_que_ya_han_llegado(self):
        p = publicar(guardar(*APARTE['marcha de Valencia'][:2], separadas=True))
        self.assertEqual(len(p['eventos']), 1)


class Publicacion(unittest.TestCase):
    def setUp(self):
        self.n = guardar(*[cita(f) for f in PUBLICAS], separadas=True)
        self.ids = {f: i for (f, _), i in destinos(self.n).items()}

    def test_apagado_no_cambia_nada(self):
        p = publicacion.proyectar(self.n, PUBLICAS, AHORA)
        self.assertEqual(p, publicar(self.n, agrupar_atletismo=False))
        self.assertNotIn('alias', p)
        self.assertEqual({e['id'] for e in p['eventos']}, set(self.ids.values()))
        # Donde la agrupación pone su preferencia, sin ella sigue como en una identidad compartida:
        # el nombre es el de la última comprobada y la sede, la de la primera que la publica.
        for otras, escritas in product((('fga', 'fca'), ('fca', 'fga')),
                                       (('Antequera', 'Antequera (Màlaga)'), ('Antequera (Màlaga)', 'Antequera'))):
            sedes = {'rfea': 'A Designar', **dict(zip(otras, escritas))}
            for ultima in PUBLICAS:
                n = None
                for dia, f in enumerate(('rfea', *otras, ultima), 1):
                    n = atletismo.importar(n, cita(f, sede=sedes[f]), f'2026-11-{dia:02}T20:00:00+01:00')
                e, = publicar(n, agrupar_atletismo=False)['eventos']
                with self.subTest(sedes=sedes, ultima=ultima):
                    self.assertEqual((e['nombres']['und'], e['lugar']['valor']['nombre']),
                                     (cita(ultima)['eventos'][0]['nombre'], escritas[0]))

    def test_apagado_da_lo_mismo_que_antes_de_existir_la_agrupacion(self):
        # Valores que dio ddf573aa. La sede que se pierde es un fallo de entonces: arreglarlo
        # cambia lo publicado y va aparte, no con la agrupación.
        e, = publicar(con_sede_retirada(), agrupar_atletismo=False)['eventos']
        dia = e['programacion']['valor']['cuando']
        self.assertEqual(
            {'id': e['id'], 'nombres': e['nombres'], 'lugar': e['lugar'], 'agenda': e['agenda'],
             'dias': (dia['inicio']['fecha'], dia['fin']['fecha'], e['programacion']['conflicto']),
             'fuentes': [f['url'] for f in e['fuentes']]},
            {'id': 'b90362e7-b92c-5ecf-92ad-f8aa549a59ac', 'nombres': {'und': 'Campionat d’Espanya Sub16 ST'},
             'lugar': {'valor': None, 'conflicto': True},
             'agenda': {'rol': 'principal', 'grupo': {'tipo': 'agrupacion', 'id': 'f56a8fd4-2d5d-50ed-be9f-ef91e5616261'}},
             'dias': ('2027-02-13', '2027-02-14', False),
             'fuentes': ['https://fcatletisme.cat/events//2', 'https://atletismorfea.es/calendario/rfea']})

    def test_coincidir_solo_con_wa_no_cambia_la_cita(self):
        sola, = publicar(con_sede_retirada())['eventos']
        n = con_sede_retirada(cita('wa', nombre=cita('rfea')['eventos'][0]['nombre']))
        self.assertEqual(len(agrupacion.agrupar(n, c.vigentes(n))[0]), 1)
        self.assertEqual(publicar(n)['eventos'], [sola])

    def test_sale_como_una_identidad_compartida(self):
        e, = publicar(self.n)['eventos']
        self.assertEqual({v['procedencia']['fuente'] for v in e['atletismo']['variantes']}, set(PUBLICAS))
        self.assertEqual(len(e['fuentes']), 3)
        self.assertEqual(e['nombres'], {'und': cita('rfea')['eventos'][0]['nombre']})
        self.assertFalse(e['programacion']['conflicto'])
        # Cada federación la encuentra en su capa.
        capas = {k: x for k, x in publicar(self.n)['entidades'].items() if k in e['objetivos']}
        self.assertTrue({f'atletismo-{f}' for f in PUBLICAS} <= {x for y in capas.values() for x in y['codigos']})

    def test_nombre_y_fechas_son_de_la_misma_ficha_aunque_otra_se_compruebe_despues(self):
        entradas = [una('rfea', '69244', 'Marcha RFEA', 'Valencia', '2027-02-14'),
                    una('fga', '128930', 'Marcha FGA', 'Valencia', '2027-02-13', metadatos=REFLEJO)]
        n = atletismo.importar(guardar(*entradas, separadas=True), entradas[1], LUEGO)
        e, = publicar(n)['eventos']
        self.assertEqual(e['nombres'], {'und': 'Marcha RFEA'})
        self.assertTrue(e['programacion']['conflicto'])
        self.assertEqual(e['programacion']['valor']['cuando']['inicio']['fecha'], '2027-02-14')

    def test_no_se_pierde_una_sede_conocida(self):
        otras = [cita('fga'), cita('fca', sede='Antequera (Màlaga)')]
        for sede in (None, 'A Designar'):
            for orden in permutations([cita('rfea', sede=sede), *otras]):
                e, = publicar(guardar(*orden, separadas=True))['eventos']
                self.assertEqual((e['id'], e['lugar']['valor'], e['lugar']['conflicto']),
                                 (self.ids['rfea'], {'nombre': 'Antequera'}, True))
        # Tampoco si la identidad elegida guardaba la de una fuente que no se publica.
        wa = cita('wa', nombre=cita('rfea')['eventos'][0]['nombre'], sede='Antequera (ESP)')
        n, _ = conciliacion.conciliar(guardar(wa, cita('rfea'), otras[1], separadas=True),
                                      [decision('d', 'wa', wa='wa', rfea='rfea')])
        e, = publicar(n)['eventos']
        self.assertEqual((e['lugar']['valor'], e['lugar']['procedencia']['fuente']), ({'nombre': 'Antequera'}, 'rfea'))

    def test_una_preferencia_sobre_un_bloque_sin_seleccion_guardada(self):
        r = ref(self.n, 'fga', 'fga')
        constructor = nucleo.Constructor(deepcopy(self.n))
        constructor.preferir(r['destino'], 'agenda', r['id'], 'Programa de la FGA')
        n = constructor.terminar()
        e, = publicar(n)['eventos']
        propio = next(o for o in n['observaciones'].values() if o['referencia'] == r['id'])
        self.assertEqual((e['id'], e['agenda']), (self.ids['rfea'], propio['bloques']['agenda']))

    def test_una_preferencia_por_una_ficha_que_no_se_publica_no_cuenta(self):
        def preferir(n, fuente, bloque):
            r = ref(n, fuente, fuente)
            constructor = nucleo.Constructor(deepcopy(n))
            constructor.preferir(r['destino'], bloque, r['id'], 'x')
            return constructor.terminar()

        wa = cita('wa', nombre=cita('rfea')['eventos'][0]['nombre'])
        con_wa, _ = conciliacion.conciliar(guardar(cita('rfea'), cita('fga'), wa, separadas=True),
                                           [decision('d', 'fga', fga='fga', wa='wa')])
        for bloque in ('agenda', 'lugar'):
            retirada = preferir(self.n, 'fga', bloque)
            retirada['fuentes']['fga']['ausencias'] = {'tipo_externo': 'competicion', 'ids': {
                'fga': {'motivo': 'retirada', 'comprobado': AHORA}}}
            for nombre, n in (('retirada', retirada), ('WA', preferir(con_wa, 'wa', bloque))):
                with self.subTest(nombre, bloque=bloque):
                    e, = publicar(n)['eventos']
                    self.assertEqual((e['lugar']['valor'], e['agenda']['rol']), ({'nombre': 'Antequera'}, 'principal'))

    def test_wa_no_se_publica_ni_responde_por_su_id(self):
        n = guardar(*[cita(f) for f in PUBLICAS], cita('wa', nombre='Spanish U16 Championships'), separadas=True)
        with patch.object(c, 'uniones', return_value=[]):
            grupos = [{'id': 'x', 'referencias': {f: f for f in (*PUBLICAS, 'wa')}, 'conservar': 'wa'}]
            with patch.object(agrupacion, 'registradas', return_value=grupos):
                p = publicar(n)
        e, = p['eventos']
        wa = destinos(n)[('wa', 'wa')]
        self.assertNotIn(wa, json.dumps(p))
        self.assertEqual({f['fuente'] for f in e['fuentes']}, set(PUBLICAS))

    def test_una_ficha_retirada_no_da_el_id_pero_su_enlace_sigue_llevando(self):
        n = deepcopy(self.n)
        n['fuentes']['rfea']['ausencias'] = {'tipo_externo': 'competicion', 'ids': {'rfea': {'motivo': 'retirada', 'comprobado': AHORA}}}
        p = publicar(n)
        e, = p['eventos']
        self.assertEqual(e['id'], self.ids['fga'])
        self.assertEqual(p['alias'], {self.ids['rfea']: e['id'], self.ids['fca']: e['id']})

    def test_un_resultado_o_una_preferencia_posteriores_no_parten_la_cita(self):
        n = deepcopy(self.n)
        r = ref(n, 'fga', 'fga')
        o = next(o for o in n['observaciones'].values() if o['referencia'] == r['id'])
        n['resultados']['res'] = {'id': 'res', 'evento': r['destino'], 'observacion': o['id'], 'condicion': 'final',
                                  'condicion_original': 'final', 'ganador': None, 'lineas': [], 'parciales': []}
        o['bloques']['resultado'] = 'res'
        constructor = nucleo.Constructor(n)
        constructor.preferir(r['destino'], 'lugar', r['id'], 'Sede de la FGA')
        with patch.object(nucleo, 'validar'):
            n = constructor.terminar()
            p = publicar(n)
        e, = p['eventos']
        self.assertEqual((e['id'], e['resultado']['id'], e['resultado']['evento']['id']),
                         (self.ids['rfea'], 'res', self.ids['rfea']))
        self.assertEqual(e['lugar']['procedencia']['fuente'], 'fga')

    def test_las_sesiones_de_cada_ficha_van_en_la_cita(self):
        programa = [{'id': 's1', 'nombre': '60 m', 'tipo_sesion': 'carrera', 'inicio': '2027-02-13', 'fin': '2027-02-13'}]
        n = guardar(cita('rfea'), cita('fga', programa=programa), cita('fca'), separadas=True)
        e, = publicar(n)['eventos']
        self.assertEqual([s['nombres'] for s in e['programa']], [{'und': '60 m'}])
        self.assertEqual(e['programa'][0]['agenda']['principal']['id'], e['id'])
        # Dos federaciones con el mismo programa lo muestran dos veces, igual que hoy una
        # identidad compartida: cada sesión tiene la suya y aquí no se comparan.
        dobles = [cita('rfea'), cita('fga', programa=programa), cita('fca', programa=programa)]
        agrupada, = publicar(guardar(*dobles, separadas=True))['eventos']
        compartida, = publicar(guardar(*dobles), agrupar_atletismo=False)['eventos']
        self.assertEqual((len(agrupada['programa']), len(compartida['programa'])), (2, 2))

    def test_las_demas_citas_no_cambian(self):
        # Otra fuente y un control local que solo es suyo.
        n = atletismo.importar(ampliar(construir([ficha()]))['nucleo'], entrada('fga', 'local'), AHORA)
        fuentes = ['cultura-galicia', 'fga']
        p = publicar(n, fuentes)
        self.assertEqual(p.pop('alias'), {})
        self.assertEqual(p, publicar(n, fuentes, agrupar_atletismo=False))


class Lectura(unittest.TestCase):
    def test_el_detalle_responde_por_cualquier_id_y_ninguna_lista_ve_la_fila(self):
        # De un solo día: así tiene también chip en el mes.
        n = guardar(*[cita(f, fin='2027-02-13') for f in PUBLICAS], separadas=True)
        db = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(db.close)
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('CREATE TABLE agenda_esquema(id INTEGER PRIMARY KEY,version INTEGER,revision INTEGER)')
        db.execute('INSERT INTO agenda_esquema VALUES (1,5,12)')

        def filas(sql):
            return {f[0] for f in db.execute(sql)}

        previo, copias = None, []
        for agrupar in (False, True, False):
            preparada = preparar(publicar(n, agrupar_atletismo=agrupar))
            db.execute('BEGIN')
            for sql, args in planificar(preparada, 12, previo):
                db.execute(sql, args)
            db.execute('COMMIT')
            previo = {'revision': db.execute('SELECT revision FROM agenda_lectura_control').fetchone()[0],
                      'huellas': {(t, i): h for t, i, h in db.execute('SELECT * FROM agenda_lectura_huellas')},
                      'disponibilidad': dict(db.execute('SELECT * FROM agenda_lectura_disponibilidad'))}
            detalles = {i: json.loads(d)['evento']['id']
                        for i, d in db.execute('SELECT id,detalle_json FROM agenda_lectura_eventos')}
            publicados = set(destinos(n).values())
            elegido = destinos(n)[('rfea', 'rfea')]
            self.assertEqual(detalles, {i: elegido if agrupar else i for i in publicados})
            for tabla in ('tramos', 'activos', 'facetas', 'chips'):
                with self.subTest(tabla, agrupar=agrupar):
                    self.assertEqual(filas(f'SELECT evento FROM agenda_lectura_{tabla}'),
                                     {elegido} if agrupar else publicados)
            copias.append({t: sorted(db.execute(f'SELECT * FROM agenda_lectura_{t}'), key=repr)
                           for t in ('eventos', 'entidades', 'tramos', 'activos', 'facetas', 'chips', 'huellas')})
            self.assertEqual(filas("SELECT valor FROM agenda_lectura_facetas WHERE tipo='fuente'"), set(PUBLICAS))
        # Al apagarla vuelve todo como estaba.
        self.assertEqual(copias[2], copias[0])
        self.assertNotEqual(copias[1], copias[0])


if __name__ == '__main__':
    unittest.main()
