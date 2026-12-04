"""Coincidencias automáticas, ambigüedades y issues sin duplicados."""
from copy import deepcopy
import json
from pathlib import Path
import unittest
from unittest.mock import patch

from agenda import atletismo, atletismo_coincidencias as c, atletismo_revision as revision, publicacion

AHORA = '2026-11-02T20:00:00+01:00'
MUESTRAS = Path(__file__).with_name('muestras_calendario') / 'atletismo'


def entrada(fuente, identificador='uno', **cambios):
    e = {'id': identificador, 'nombre': 'IX Cross Ponte Romana 2026',
         'inicio': '2026-11-01', 'fin': '2026-11-01', 'lugar': {'nombre': 'LUGO'},
         'url': atletismo.FUENTES[fuente][1] + '/ensayo', 'metadatos': {}}
    e.update(cambios)
    return {'version': 1, 'fuente': fuente, 'eventos': [e]}


def alcance(tipo):
    prueba = {'superficie': 'ficha', 'url': 'https://example.org/a', 'localizador': 'cuerpo', 'literal': tipo}
    return {'tipo': tipo, 'evidencia': prueba} if tipo != 'desconocido' else {'tipo': tipo}


class Alcance(unittest.TestCase):
    def cita(self, fuente, tipo=None, **cambios):
        e = entrada(fuente, fuente, **cambios)['eventos'][0]
        if tipo:
            e['metadatos'] = {**e['metadatos'], 'alcance': alcance(tipo)}
        return {**e, 'fuente': fuente}

    def test_desconocido_no_cambia_la_decision_y_queda_marcado(self):
        for a, b in ((None, None), ('desconocido', 'titulo'), ('reunion', 'desconocido')):
            r = c.comparar(self.cita('rfea', a), self.cita('fga', b))
            self.assertEqual((r['estado'], r['alcance']), ('automatica', 'desconocido'))

    def test_mismo_alcance_acreditado_une(self):
        r = c.comparar(self.cita('rfea', 'titulo'), self.cita('fga', 'titulo'))
        self.assertEqual((r['estado'], r['alcance']), ('automatica', 'igual'))

    def test_alcances_acreditados_distintos_nunca_se_unen_solos(self):
        casos = (('reunion', 'titulo', 'dentro_de', 'una cita dentro de la otra'),
                 ('titulo', 'juegos', 'dentro_de', 'una cita dentro de la otra'),
                 ('publicacion', 'titulo', 'diferente', 'alcances diferentes'))
        for a, b, relacion, motivo in casos:
            for cambios in ({}, {'url': atletismo.FUENTES['rfea'][1] + '/calendario/campeonato/igual'}):
                r = c.comparar(self.cita('rfea', a, **cambios), self.cita('fga', b, **cambios))
                self.assertEqual((r['estado'], r['alcance']), ('revisar', relacion))
                self.assertIn(motivo, r['motivos'])

    def test_una_union_guardada_de_distinto_alcance_abre_issue(self):
        n = atletismo.importar(None, entrada('rfea', 'juegos'), AHORA)
        n = atletismo.importar(n, entrada('fca', 'parte'), AHORA)
        self.assertEqual(c.incidencias(n), [])
        p = deepcopy(entrada('rfea', 'juegos'))
        p['eventos'][0]['metadatos'] = {'alcance': alcance('juegos')}
        n = atletismo.importar(n, p, AHORA)
        p = deepcopy(entrada('fca', 'parte'))
        p['eventos'][0]['metadatos'] = {'alcance': alcance('titulo')}
        n = atletismo.importar(n, p, AHORA)
        caso, = c.incidencias(n)
        self.assertEqual(caso['comparacion']['alcance'], 'dentro_de')

    def test_una_conciliacion_revisada_no_oculta_alcances_distintos(self):
        fca = {**self.cita('fca', 'titulo'), 'id': '88393'}
        rfea = {**self.cita('rfea', 'reunion'), 'id': '69005'}
        r = c.comparar_referencias(fca, rfea)
        self.assertEqual((r['estado'], r['veredicto']), ('automatica', 'revisar'))
        self.assertIn('alcances diferentes en una identidad revisada', r['datos_revisar'])
        r = c.comparar_referencias({**fca, 'metadatos': {}}, {**rfea, 'metadatos': {}})
        self.assertNotIn('alcances diferentes en una identidad revisada', r['datos_revisar'])

    def test_dias_distintos_con_los_mismos_extremos_no_son_las_mismas_fechas(self):
        def con_dias(fuente, lista):
            return self.cita(fuente, inicio='2026-11-01', fin='2026-11-03',
                             metadatos={'temporalidad': {'dias': lista}})
        juntos = ['2026-11-01', '2026-11-02', '2026-11-03']
        self.assertTrue(c.comparar(con_dias('rfea', juntos), con_dias('fga', juntos))['misma_fecha'])
        self.assertFalse(c.comparar(con_dias('rfea', juntos), con_dias('fga', juntos[::2]))['misma_fecha'])
        self.assertTrue(c.comparar(con_dias('rfea', juntos), self.cita('fca', inicio='2026-11-01', fin='2026-11-03'))['misma_fecha'])

    def test_la_huella_cambia_con_el_alcance_acreditado(self):
        a, b = self.cita('rfea'), self.cita('fga')
        caso = {'motivo': 'x', 'comparacion': {}, 'citas': [a, b]}
        self.assertNotEqual(revision.huella(caso), revision.huella({**caso, 'citas': [self.cita('rfea', 'titulo'), b]}))

    def test_la_huella_no_cambia_si_la_fuente_renumera(self):
        a, b = self.cita('fca'), self.cita('rfea')
        caso = {'motivo': 'x', 'comparacion': {}, 'citas': [a, b]}
        renumerada = {**a, 'id': a['id'] + '-nuevo', 'metadatos': {**a['metadatos'], 'renumerada_de': a['id']}}
        self.assertEqual(revision.huella(caso), revision.huella({**caso, 'citas': [renumerada, b]}))

    def test_renumerar_no_cambia_la_huella_de_un_duplicado(self):
        # Duplicado dentro de FCA: renumerar 100 como 300 no debe invertir el orden de las citas.
        n = None
        for i in ('100', '200'):
            n = atletismo.importar(n, entrada('fca', i, url=atletismo.FUENTES['fca'][1] + '/' + i), AHORA)
        caso, = c.incidencias(n)
        luego = '2026-11-03T20:00:00+01:00'
        e = {**entrada('fca', '300', url=atletismo.FUENTES['fca'][1] + '/100')['eventos'][0], 'renumerada_de': '100'}
        n = atletismo.registrar_ausencias(atletismo.importar(n, {'version': 1, 'fuente': 'fca', 'eventos': [e]}, luego),
            'fca', [{'id': '100', 'motivo': 'renumerada como 300 (HTTP 404)', 'url': e['url'], 'comprobado': luego,
                     'detalle': {'renumerada_como': '300'}}])
        nuevo, = c.incidencias(n)
        self.assertEqual([x['id'] for x in nuevo['citas']], ['300', '200'])
        self.assertEqual((nuevo['clave'], revision.huella(nuevo)), (caso['clave'], revision.huella(caso)))

    def test_un_id_renumerado_no_atrae_coincidencias_automaticas(self):
        # 100 → 200 y después 200 cambia de fecha: la última lectura de 100 ya está superada.
        n = atletismo.importar(None, entrada('fca', '100'), AHORA)
        luego = '2026-11-03T20:00:00+01:00'
        n = atletismo.importar(n, entrada('fca', '200', renumerada_de='100'), luego)
        n = atletismo.registrar_ausencias(n, 'fca', [{'id': '100', 'motivo': 'renumerada como 200 (HTTP 404)',
            'url': entrada('fca')['eventos'][0]['url'], 'comprobado': luego, 'detalle': {'renumerada_como': '200'}}])
        n = atletismo.importar(n, entrada('fca', '200', inicio='2026-11-08', fin='2026-11-08'),
                               '2026-11-04T20:00:00+01:00')
        rfea = entrada('rfea', '300')
        self.assertEqual(c.decidir_lote(n, 'rfea', rfea['eventos'])['300']['estado'], 'nueva')
        n = atletismo.importar(n, rfea, '2026-11-05T20:00:00+01:00')
        self.assertFalse(any(e['programacion'].get('conflicto') for e in publicacion.proyectar(n)['eventos']))

    def test_decisiones_editoriales_reconocen_el_primer_id_de_una_renumerada(self):
        def renumerar(cita, nuevo):
            return {**cita, 'id': nuevo, 'metadatos': {**cita['metadatos'], 'renumerada_de': cita['id']}}

        # Separación real: RFEA 67588 contenida en FCA 83074.
        fca, rfea = {**self.cita('fca'), 'id': '83074'}, {**self.cita('rfea'), 'id': '67588'}
        self.assertTrue(c.relacion_revisada(fca, rfea))
        self.assertTrue(c.relacion_revisada(renumerar(fca, '99999'), rfea))
        self.assertTrue(c.relacion_revisada(rfea, renumerar(fca, '99999')))
        self.assertIsNone(c.relacion_revisada({**fca, 'id': '99999'}, rfea))
        # Revisión de identidad real: FCA 88393 y RFEA 69005.
        fca = {**self.cita('fca', 'titulo'), 'id': '88393'}
        rfea = {**self.cita('rfea', 'reunion'), 'id': '69005'}
        self.assertEqual(c.comparar_referencias(renumerar(fca, '99999'), rfea), c.comparar_referencias(fca, rfea))
        self.assertNotEqual(c.comparar_referencias({**fca, 'id': '99999'}, rfea), c.comparar_referencias(fca, rfea))


class Coincidencias(unittest.TestCase):
    def test_tres_fuentes_comparten_cita_y_no_crean_incidencias(self):
        n = None
        for fuente in ('rfea', 'fga', 'fca'):
            n = atletismo.importar(n, entrada(fuente, fuente), AHORA)
        e, = publicacion.proyectar(n)['eventos']
        self.assertEqual({f['fuente'] for f in e['fuentes']}, {'rfea', 'fga', 'fca'})
        self.assertEqual(c.incidencias(n), [])

    def test_un_alias_sin_grupo_no_une_grupos_distintos(self):
        n = None
        for fuente, nombre in (('fca', 'Campionat de Catalunya de Clubs A ST'), ('rfea', 'Campionat de Catalunya de Clubs ST'),
                               ('wa', 'Campionat de Catalunya de Clubs B ST')):
            n = atletismo.importar(n, entrada(fuente, fuente, nombre=nombre), AHORA)
        self.assertEqual(sorted(len(e['fuentes']) for e in publicacion.proyectar(n)['eventos']), [1, 2])
        # Tampoco si el alias que escribe el grupo tiene ahora otras fechas.
        n = None
        for hora, (fuente, nombre, dia) in enumerate((('fca', 'Campionat de Catalunya de Clubs A ST', '2026-11-01'),
                                                      ('rfea', 'Campionat de Catalunya de Clubs ST', '2026-11-01'),
                                                      ('fca', 'Campionat de Catalunya de Clubs A ST', '2026-11-08'),
                                                      ('wa', 'Campionat de Catalunya de Clubs B ST', '2026-11-01'))):
            n = atletismo.importar(n, entrada(fuente, fuente, nombre=nombre, inicio=dia, fin=dia),
                                   f'2026-11-02T2{hora}:00:00+01:00')
        wa, = [e for e in publicacion.proyectar(n)['eventos'] if 'wa' in {f['fuente'] for f in e['fuentes']}]
        self.assertEqual({f['fuente'] for f in wa['fuentes']}, {'wa'})

    def test_una_conciliacion_revisada_une_aunque_los_grupos_difieran(self):
        revision = {'id': 'clubs', 'referencias': {'fca': 'fca', 'wa': 'wa'}, 'conservar': 'fca',
                    'revision': {'fecha': '2026-11-02', 'criterio': 'Grupo mal rotulado', 'evidencias': ['https://example.org']}}
        with patch.object(c, 'revisiones_identidad', return_value=[revision]):
            n = atletismo.importar(None, entrada('fca', 'fca', nombre='Campionat de Catalunya de Clubs A ST'), AHORA)
            n = atletismo.importar(n, entrada('wa', 'wa', nombre='Campionat de Catalunya de Clubs B ST'), AHORA)
            e, = publicacion.proyectar(n)['eventos']
        self.assertEqual({f['fuente'] for f in e['fuentes']}, {'fca', 'wa'})

    def test_misma_cita_se_importa_sin_registro_manual_y_conserva_id_al_cambiar_fecha(self):
        for fuentes in (('rfea', 'fga'), ('fga', 'rfea')):
            n = atletismo.importar(None, entrada(fuentes[0]), AHORA)
            id_inicial = publicacion.proyectar(n)['eventos'][0]['id']
            p = entrada(fuentes[1], 'dos', nombre='IX Cross Ponte Romana', lugar={'nombre': 'Lugo'})
            n = atletismo.importar(n, p, AHORA)
            vista = publicacion.proyectar(n)
            self.assertEqual(len(vista['eventos']), 1)
            self.assertEqual(vista['eventos'][0]['id'], id_inicial)
            self.assertEqual({f['fuente'] for f in vista['eventos'][0]['fuentes']}, set(fuentes))
            self.assertEqual(c.incidencias(n), [])
            p['eventos'][0].update(inicio='2026-11-02', fin='2026-11-02')
            n = atletismo.importar(n, p, '2026-11-03T20:00:00+01:00')
            self.assertEqual(len(publicacion.proyectar(n)['eventos']), 1)
            self.assertEqual(publicacion.proyectar(n)['eventos'][0]['id'], id_inicial)
            self.assertEqual(len(c.incidencias(n)), 1)
            variantes = publicacion.proyectar(n)['eventos'][0]['atletismo']['variantes']
            self.assertTrue(any(v['valor'].get('coincidencia_automatica') for v in variantes))

    def test_enlace_directo_real_catalan_conserva_discrepancias_de_sede(self):
        paginas = json.loads((MUESTRAS / 'fca.json').read_text())
        e = next(e for e in atletismo.leer_cataluna(paginas) if e['id'] == '83648')
        rfea = entrada('rfea', 'italica', nombre='XLIV Cross Internacional de Italica',
                       inicio='2026-11-08', fin='2026-11-08', lugar={'nombre': 'SEVILLA'},
                       url=e['metadatos']['web_organizador'])
        n = atletismo.importar(None, rfea, AHORA)
        n = atletismo.importar(n, {'version': 1, 'fuente': 'fca', 'eventos': [e]}, AHORA)
        vista = publicacion.proyectar(n)['eventos']
        self.assertEqual(len(vista), 1)
        self.assertTrue(vista[0]['lugar']['conflicto'])
        for fuente in ('rfea', 'fca'):
            self.assertEqual(publicacion.proyectar(n, fuentes=[fuente])['eventos'][0]['id'], vista[0]['id'])

    def test_atapuerca_enlaza_al_campeonato_sin_absorber_el_cross_internacional(self):
        fca = next(e for e in atletismo.leer_cataluna(json.loads((MUESTRAS / 'fca.json').read_text())) if e['id'] == '83650')
        campeonato = entrada('rfea', '64831', nombre='Campeonato de España de Campo a Través por Clubes',
            inicio='2026-11-22', fin='2026-11-22', lugar={'nombre': 'Atapuerca'},
            url=fca['metadatos']['web_organizador'])['eventos'][0]
        cross = entrada('rfea', '64930', nombre='XXII Cross Internacional de Atapuerca',
            inicio='2026-11-21', fin='2026-11-22', lugar={'nombre': 'BURGOS'},
            url='https://atletismorfea.es/calendario/campeonato/xxii-cross-internacional-de-atapuerca')['eventos'][0]
        paginas = [{'version': 1, 'fuente': 'rfea', 'eventos': [cross, campeonato]},
                   {'version': 1, 'fuente': 'fca', 'eventos': [fca]}]
        for orden in (paginas, list(reversed(paginas))):
            n = None
            for pagina in orden:
                n = atletismo.importar(n, pagina, AHORA)
            refs = {(r['proveedor'], r['id_externo']): r['destino'] for r in n['referencias'].values()
                    if r['tipo_externo'] == 'competicion'}
            self.assertEqual(refs['rfea', '64831'], refs['fca', '83650'])
            self.assertNotEqual(refs['rfea', '64930'], refs['fca', '83650'])
            self.assertEqual(len(publicacion.proyectar(n)['eventos']), 2)
            self.assertEqual(c.incidencias(n), [])

    def test_un_enlace_con_otras_fechas_no_une_y_pide_revision(self):
        url = 'https://atletismorfea.es/calendario/campeonato/prueba'
        casos = {'otra edición': ('2027-12-12', '2027-12-12'), 'semana distinta': ('2026-11-08', '2026-11-08'),
                 'parte de unos Juegos': ('2026-11-01', '2026-11-03')}
        for caso, (inicio, fin) in casos.items():
            with self.subTest(caso):
                n = atletismo.importar(None, entrada('rfea', url=url, inicio='2026-11-01', fin='2026-11-15'), AHORA)
                b = entrada('fca', nombre='Campeonato en otro idioma', inicio=inicio, fin=fin,
                            metadatos={'web_organizador': url})
                self.assertEqual(c.decidir_lote(n, 'fca', b['eventos'])['uno']['estado'], 'revisar')
                n = atletismo.importar(n, b, AHORA)
                self.assertEqual(len(publicacion.proyectar(n)['eventos']), 2)
                aviso, = c.incidencias(n)
                self.assertIn('enlace con fechas diferentes', aviso['motivo'])
                self.assertTrue(aviso['comparacion']['enlace_directo'])

    def test_identidad_ya_compartida_conserva_su_issue_de_fechas(self):
        url = 'https://atletismorfea.es/calendario/campeonato/prueba'
        b = entrada('fca', nombre='Campeonato en otro idioma', metadatos={'web_organizador': url})
        n = atletismo.importar(None, entrada('rfea', url=url), AHORA)
        n = atletismo.importar(n, b, AHORA)
        self.assertEqual((len(publicacion.proyectar(n)['eventos']), c.incidencias(n)), (1, []))
        b['eventos'][0].update(inicio='2026-11-08', fin='2026-11-08')
        n = atletismo.importar(n, b, '2026-11-03T20:00:00+01:00')
        e, = publicacion.proyectar(n)['eventos']
        self.assertTrue(e['programacion']['conflicto'])
        aviso, = c.incidencias(n)
        self.assertEqual(aviso['motivo'], 'discrepancia de fechas en una identidad ya compartida')

    def test_el_enlace_tiene_prioridad_sobre_otro_nombre_parecido(self):
        p = entrada('rfea', 'referenciada', url='https://atletismorfea.es/calendario/campeonato/referenciada')
        p['eventos'].append({**p['eventos'][0], 'id': 'parecida',
                            'url': 'https://atletismorfea.es/calendario/campeonato/otra'})
        n = atletismo.importar(None, p, AHORA)
        e = entrada('fca', metadatos={'web_organizador': p['eventos'][0]['url']})['eventos'][0]
        d = c.decidir_lote(n, 'fca', [e])['uno']
        self.assertEqual(d['estado'], 'automatica')
        self.assertEqual(d['cita']['id'], 'referenciada')

    def test_no_fusiona_distancia_edad_sexo_edicion_ni_alcance_compuesto(self):
        base = entrada('rfea', nombre='Campeonato de España de 5 km Master Masculino')['eventos'][0]
        for nombre in ('Campeonato de España de 10 km Master Masculino',
                       'Campeonato de España de 5 m Master Masculino',
                       'Campeonato de España de 5 km Master Femenino',
                       'Campeonato de España de 5 km Sub20 Masculino',
                       'Campeonato de España de 5 km Master Masculino (Cross Internacional)'):
            with self.subTest(nombre=nombre):
                self.assertNotEqual(c.comparar(base, {**base, 'nombre': nombre})['estado'], 'automatica')
        self.assertNotEqual(c.comparar(base, {**base, 'nombre': base['nombre'] + ' II'})['estado'], 'automatica')

    def test_grupos_de_clubes_distintos_no_se_unen_y_callarlo_no_contradice(self):
        fca = entrada('fca', nombre='Campionat de Catalunya de Clubs A ST', lugar={'nombre': 'Sabadell'})['eventos'][0]
        otra = {**entrada('rfea', lugar={'nombre': 'Sabadell'})['eventos'][0], 'fuente': 'rfea'}
        r = c.comparar(fca, {**otra, 'nombre': 'Campionat de Catalunya de Clubs B ST'})
        self.assertEqual(r['estado'], 'revisar')
        self.assertIn('grupos de clubes diferentes', r['motivos'])
        self.assertNotEqual(c.comparar(fca, {**otra, 'nombre': 'Campionat de Catalunya de Clubs A i B ST'})['estado'],
                            'automatica')
        for nombre in ('Campionat de Catalunya de Clubs «A» ST', 'Campionat de Catalunya de Clubs ST'):
            with self.subTest(nombre=nombre):
                self.assertEqual(c.comparar(fca, {**otra, 'nombre': nombre})['estado'], 'automatica')
        # Grupo tras la categoría, entre comillas, como en la clasificación oficial de la FCA.
        a = {**fca, 'nombre': 'Campionat de Catalunya de Clubs Sub12 Masculí “A”'}
        self.assertEqual(c.comparar(a, {**otra, 'nombre': 'Campionat de Catalunya de Clubs Sub12 Masculí “B”'})['estado'],
                         'revisar')
        for nombre, grupos in [('Clubs A ST', {'a'}), ('Clubes «B» Sub16', {'b'}), ('Clubs A i B', {'a', 'b'}),
                               ('Clubs A/B Sub14', {'a', 'b'}), ('Clubs Sub12 Masculí “A”', {'a'}),
                               ('CLUBS A I B', {'a', 'b'}), ('Campionat de Catalunya de Clubs (1a Jornada Grup B)', {'b'}),
                               ('European Champion Clubs Cup Group B', {'b'}), ('Grupo de trabajo', set()),
                               ('CLUBS B ST', {'b'}), ("Clubs d'Atletisme", set()), ("CLUBS D'ATLETISME", set()),
                               ('Clubs a l’aire lliure', set()), ('Clubs Absolut', set()),
                               ('Cross por Clubes', set()), ('Clubes mixto', set()), ('Trofeu «A»', set())]:
            self.assertEqual(c.grupos_clubes(nombre), grupos, nombre)

    def test_ordinales_y_marca_federativa_sin_rebajar_umbral_ni_borrar_edicion(self):
        for a, b in [('103a Allianz Jean Bouin (RFEA)', '103 Allianz Jean Bouin'),
                     ('60è Cros Internacional de Catalunya Ciutat de Granollers (RFEA)',
                      '60 Cros internacional de Catalunya Ciutat de Granollers'),
                     ('27ª Carrera Popular del Puerto', '27 Carrera Popular del Puerto')]:
            base = entrada('fca', nombre=a)['eventos'][0]
            self.assertEqual(c.comparar(base, {**base, 'nombre': b})['estado'], 'automatica')
            self.assertEqual(base['nombre'], a)
        self.assertNotEqual(c.nombre_comparable('103a Allianz Jean Bouin (RFEA)'),
                            c.nombre_comparable('104a Allianz Jean Bouin (RFEA)'))
        self.assertIn('campeonato', c.nombre_comparable('Carrera (Campeonato de España)'))
        self.assertIn('10 km', c.nombre_comparable('Carrera 10km Sub16'))

    def cita(self, fuente, nombre, sede, dia='2027-01-24'):
        e = entrada(fuente, fuente, nombre=nombre, inicio=dia, fin=dia, lugar={'nombre': sede})['eventos'][0]
        return {**e, 'fuente': fuente}

    def test_la_conjuncion_no_es_edicion_ni_resta_parecido(self):
        rfea = self.cita('rfea', 'Campeonato de España de Campo a Través individual y por FFAA', 'Ribadavia')
        fga = self.cita('fga', 'Campionato de España de Campo a Través Individual e por FFAA 2027', 'Ribadavia')
        self.assertEqual((c.comparar(fga, rfea)['estado'], c.comparar(fga, rfea)['nombre']), ('automatica', 1.0))
        # La «i» catalana tampoco es la edición I (con los sinónimos, el par es automático).
        fca = self.cita('fca', 'Campionat d’Espanya de Cros Individual i Federacions', 'Ribadavia (Ourense)')
        r = c.comparar(fca, rfea)
        self.assertEqual((r['estado'], r['motivos']), ('automatica', []))
        # La conjunción compartida sigue contando: este par queda justo en el umbral de 0,90.
        a = self.cita('fga', 'Meeting Internacional de Atletismo Pista Cubierta Saltos y Lanzamientos Concello Lugo', 'Lugo')
        self.assertEqual(c.comparar(a, {**a, 'nombre': a['nombre'].replace('Internacional', 'International')},
                                   por_enlace=False)['nombre'], 0.9)
        # Una edición romana de verdad sigue contando, también la I, y las siglas no cambian.
        x = 'I Circuíto de Atletismo en Pista Deputación de Pontevedra – Xornada 3'
        self.assertIn('distancia, edad o edición diferentes',
                      c.comparar(self.cita('fga', x, 'Pontevedra'), self.cita('rfea', x[2:], 'Pontevedra'))['motivos'])
        self.assertNotEqual(c.nombre_comparable('C.I.C Alcobendas'), c.nombre_comparable('C.E.C Alcobendas'))
        self.assertIn('distancia, edad o edición diferentes',
                      c.comparar(self.cita('fga', 'II Cross de Ribadavia', 'Ribadavia'),
                                 self.cita('rfea', 'III Cross de Ribadavia', 'Ribadavia'))['motivos'])

    def test_formatos_de_sede_de_cada_fuente(self):
        for a, b in [('Zaragoza', 'Zaragoza (i)'), ('Madrid', 'Madrid (ESP)'), ('Dakar (SEN)', 'Dakar - (SEN)'),
                     ('Antequera', 'Centro de Tecnificación de Atletismo, Antequera (ESP)'),
                     ('Ribadavia (Ourense)', 'Ribadavia'), ('Coruña, A', 'A Coruña'), ('Castro-Urdiales', 'Castro Urdiales')]:
            for x, y in ((a, b), (b, a)):
                self.assertTrue(c.misma_sede({'lugar': {'nombre': x}}, {'lugar': {'nombre': y}}), (x, y))
        for a, b in [('Barcelona (Estadi Joan Serrahima)', 'Barcelona-SE'), ('Santiago (ESP)', 'Santiago (CHI)'),
                     ('Antequera (Málaga)', 'Estadio, Antequera (ESP)'), ('Boston, MA (USA)', 'Boston, TX (USA)'),
                     ('Santiponce (Sevilla)', 'Sevilla'), ('Elda', 'Vigo'), ('', ''), ('(i)', '')]:
            for x, y in ((a, b), (b, a)):
                self.assertFalse(c.misma_sede({'lugar': {'nombre': x}}, {'lugar': {'nombre': y}}), (x, y))
        self.assertEqual(c.sede({'lugar': {'nombre': 'E.Nacional, Santiago de Chile (CHI)'}}),
                         ('santiago chile', 'e nacional', 'CHI'))
        self.assertEqual(c.sede({'lugar': {'nombre': 'Boston, MA (USA)'}}), ('boston', 'ma', 'USA'))

    def test_abreviaturas_de_nombre_sin_tocar_la_sede(self):
        fca = entrada('fca', nombre='European DNA Meeting Clubs Sub20 Mixt ST', lugar={'nombre': 'Zaragoza'})['eventos'][0]
        rfea = entrada('rfea', nombre='European DNA Meeting Short Track sub-20 por Clubes mixto',
                       lugar={'nombre': 'Zaragoza (i)'})['eventos'][0]
        self.assertEqual(c.comparar(fca, rfea)['estado'], 'automatica')
        self.assertEqual(c.comparar({**fca, 'nombre': fca['nombre'].replace('Mixt', '')}, rfea)['estado'], 'revisar')
        self.assertEqual(c.nombre_comparable('Ultrafons [RFEA]'), c.nombre_comparable('Ultrafons (RFEA)'))
        self.assertEqual(c.normalizar('St Anne'), 'st anne')

    def test_pista_cubierta_de_cada_fuente_es_short_track(self):
        st = c.nombre_comparable('Campionat de Catalunya Absolut ST')
        for nombre in ('Campionat de Catalunya absolut en PC', 'Campionat de Catalunya Absolut en pista coberta',
                       'Campionat de Catalunya Absolut en Pista Curta', 'Campionat de Catalunya Absolut Pista Cubierta',
                       'Campionat de Catalunya Absolut en Pista Cuberta'):
            self.assertEqual(c.nombre_comparable(nombre), st, nombre)
        # «Pista» sola no dice si es cubierta; las combinadas abreviadas no son «PC»; la sede no cambia.
        self.assertNotIn('short', c.nombre_comparable('IV Circuíto Deputación A Coruña en Pista'))
        self.assertIn('p combinadas short track',
                      c.nombre_comparable('Campeonato Autonomico Absoluto y Sub23 de P.Combinadas ST Comunidad Valenciana'))
        self.assertEqual(c.sede({'lugar': {'nombre': 'PC Sabadell'}}), ('pc sabadell', '', ''))

        def cita(fuente, identificador, nombre, sede, dia):
            return {**entrada(fuente, identificador, nombre=nombre, lugar={'nombre': sede}, url=None,
                              inicio=dia, fin=dia)['eventos'][0], 'fuente': fuente}

        # #421: FCA 87406 y RFEA 69802, misma cita con el mismo título.
        self.assertEqual(c.comparar(cita('fca', '87406', 'Campionat de Catalunya Absolut ST',
                                         'Sabadell (Pista Coberta de Catalunya Carme Valero)', '2027-01-31'),
                                    cita('rfea', '69802', 'Campionat de Catalunya absolut en PC', 'Sabadell (i)',
                                         '2027-01-31'))['estado'], 'automatica')
        # Antes, distintas sin issue; ahora a revisión: la edición o «excepte 1500 i 3000» frenan la unión.
        for a, b in ((cita('fca', '87400', 'Campionat de Catalunya Sub23 ST', 'Sabadell', '2027-01-23'),
                      cita('rfea', '69801', 'Campionat de Catalunya Sub23 PC (excepte 1500 i 3000)', 'Sabadell (i)',
                           '2027-01-23')),
                     (cita('fga', '128736', 'XXXI Campionato Xunta de Galicia de Atletismo Sub23 en Pista Curta',
                           'Ourense', '2027-01-24'),
                      cita('rfea', '69940', 'CAMPIONATO DE GALICIA SUB 23 ST', 'Ourense (i)', '2027-01-24'))):
            self.assertEqual(c.comparar(a, b)['estado'], 'revisar', a['nombre'])
        # Conjunto RFEA 69800 (16–17/01) frente a sus partes FCA: a revisión, nunca unión.
        rfea = {**cita('rfea', '69800', 'Campionat de Catalunya de proves combinades Abs-S23-S20 PC (+1500 i 3000 S23)',
                       'Sabadell (i)', '2027-01-16'), 'fin': '2027-01-17'}
        for parte in ({**cita('fca', '87391', 'Campionat de Catalunya de Proves Combinades Sub20-Sub23-Absolut ST',
                              'Sabadell', '2027-01-16'), 'fin': '2027-01-17'},
                      cita('fca', '87392', 'Campionat de Catalunya de 1500m i 3000 Sub 23 ST', 'Sabadell', '2027-01-16')):
            self.assertEqual(c.comparar(rfea, parte)['estado'], 'revisar', parte['nombre'])

    def test_una_separacion_no_se_vuelve_a_unir_al_importar(self):
        # RFEA 67588 es parte de FCA 83074, y WA 7244650 está conciliada con FCA.
        e = {'nombre': 'B100 Cursa dels Nassos', 'inicio': '2026-12-31', 'fin': '2026-12-31', 'metadatos': {}}
        rfea = {**e, 'id': '67588', 'lugar': {'nombre': 'BarceloNa'}}
        otras = [{**e, 'fuente': f, 'id': i, 'lugar': {'nombre': l}, 'lectura_ambigua': False, 'grupo': {'id': 'g'},
                  'destino': {'tipo': 'evento', 'id': 'nassos'}}
                 for f, i, l in (('fca', '83074', 'Barcelona'), ('wa', '7244650', 'Barcelona (ESP)'))]
        self.assertEqual(c.decidir('rfea', rfea, otras)['estado'], 'nueva')
        self.assertEqual(c.decidir('rfea', {**rfea, 'id': 'otra'}, otras)['estado'], 'automatica')
        # Tampoco por otra referencia sin revisar que ya comparta el destino separado.
        otras.append({**otras[1], 'id': 'sin-revisar'})
        self.assertEqual(c.decidir('rfea', rfea, otras)['estado'], 'nueva')
        otras[-1]['destino'] = {'tipo': 'evento', 'id': 'ajeno'}
        self.assertEqual(c.decidir('rfea', rfea, otras)['estado'], 'automatica')

    def test_conjunto_y_partes_sin_union_previa_no_abren_issues_ni_se_unen(self):
        # Ourense 30/01/2027: FCA y FGA publican el campeonato entero; RFEA lo parte en
        # Copa Joma (69226) y Copa Iberdrola (69227). Nunca se unieron: solo relación.
        datos = {'inicio': '2027-01-30', 'fin': '2027-01-30', 'url': None}
        # Orden de producción: RFEA publicó antes que FCA y FGA.
        fuentes = (('rfea', '69226', 'Campeonato de España de Short Track por Clubes - Copa Joma', 'Ourense (i)'),
                   ('rfea', '69227', 'Campeonato de España de Short Track por Clubes - Copa Iberdrola', 'Ourense (i)'),
                   ('fca', '87404', 'Campionat d’Espanya de Clubs ST (Copa Joma i Copa Iberdrola)', 'Ourense'),
                   ('fga', '128915', 'Campionato de España de Short Track por Clubs – Copa Joma – Copa Iberdrola 2027', 'Ourense'))
        previo = [s for s in c.separaciones() if not s['id'].startswith('clubs-st-ourense-2027')]
        n = None
        with patch.object(c, 'separaciones', return_value=previo):
            for f, i, nombre, sede in fuentes:
                n = atletismo.importar(n, entrada(f, i, nombre=nombre, lugar={'nombre': sede}, **datos), AHORA)
            self.assertEqual(len(c.incidencias(n)), 4)
        # FCA y FGA son la misma cita, conciliada en el registro: se unen al importar.
        destinos = {(r['proveedor'], r['id_externo']): r['destino'] for r in n['referencias'].values()}
        self.assertEqual(destinos[('fca', '87404')], destinos[('fga', '128915')])
        self.assertEqual(c.incidencias(n), [])
        # Con el conjunto ya guardado, una parte nueva de RFEA se uniría sola (FGA da 0,93).
        conocidos = [{**x, 'destino': {'tipo': 'evento', 'id': 'conjunto'}}
                     for x in c.actuales(n) if x['fuente'] != 'rfea']
        parte = entrada('rfea', '69226', nombre=fuentes[0][2], lugar={'nombre': 'Ourense (i)'}, **datos)['eventos'][0]
        with patch.object(c, 'separaciones', return_value=previo):
            self.assertEqual(c.decidir('rfea', parte, conocidos)['estado'], 'automatica')
        self.assertEqual(c.decidir('rfea', parte, conocidos)['estado'], 'nueva')

    def test_revision_de_san_martino_acredita_identidad_no_alias_de_sede_ni_fecha(self):
        a = {**entrada('fga', '113279', lugar={'nombre': 'Ourense'})['eventos'][0], 'fuente': 'fga'}
        b = {**entrada('rfea', '69339', lugar={'nombre': 'San Martiño'})['eventos'][0], 'fuente': 'rfea'}
        self.assertEqual(c.comparar(a, b)['estado'], 'revisar')
        self.assertEqual(c.comparar_referencias(a, b)['estado'], 'automatica')
        n = atletismo.importar(None, {'version': 1, 'fuente': 'fga', 'eventos': [a]}, AHORA)
        n = atletismo.importar(n, {'version': 1, 'fuente': 'rfea', 'eventos': [b]}, AHORA)
        self.assertEqual(c.incidencias(n), [])
        e, = publicacion.proyectar(n)['eventos']
        self.assertTrue(e['lugar']['conflicto'])
        b.update(inicio='2026-11-02', fin='2026-11-02')
        n = atletismo.importar(n, {'version': 1, 'fuente': 'rfea', 'eventos': [b]}, '2026-11-03T20:00:00+01:00')
        self.assertIn('fechas', c.incidencias(n)[0]['motivo'])
        self.assertEqual(c.comparar_referencias(a, {**b, 'id': 'otra'})['estado'], 'distintas')

    def test_enlace_y_revision_con_destinos_contradictorios_no_eligen_uno(self):
        a = entrada('fga', '113279', nombre='XLIX Carreira Pedestre Popular do San Martiño',
                    lugar={'nombre': 'Ourense'})
        otro = entrada('fca', 'otro', nombre='Otra prueba distinta',
                        url='https://fcatletisme.cat/event/otra-prueba/')
        n = atletismo.importar(None, a, AHORA)
        n = atletismo.importar(n, otro, AHORA)
        b = entrada('rfea', '69339', nombre='XLIX Carreira Popular do San Martiño',
                    lugar={'nombre': 'San Martiño'},
                    metadatos={'web_organizador': otro['eventos'][0]['url']})
        self.assertEqual(c.decidir_lote(n, 'rfea', b['eventos'])['69339']['estado'], 'revisar')

    def test_no_fusiona_por_fecha_y_sede_solas_ni_por_portada_de_organizador(self):
        a = entrada('rfea')['eventos'][0]
        b = entrada('fga', nombre='Campeonato de España 5 km Master')['eventos'][0]
        for e in (a, b):
            e['metadatos'] = {'web_organizador': 'https://atletismorfea.es/'}
        self.assertEqual(c.comparar(a, b)['estado'], 'distintas')
        b = deepcopy(a)
        a['metadatos']['modalidad_literal'] = 'Marcha'
        b['metadatos']['modalidad_literal'] = 'AL'
        self.assertEqual(c.comparar(a, b)['estado'], 'revisar')
        b = deepcopy(a)
        b.update(inicio='2026-11-08', fin='2026-11-08')
        self.assertEqual(c.comparar(a, b)['estado'], 'distintas')

    def test_varias_identidades_candidatas_o_dos_citas_del_lote_no_eligen_una(self):
        p = entrada('rfea')
        p['eventos'].append({**p['eventos'][0], 'id': 'otra'})
        n = atletismo.importar(None, p, AHORA)
        decision = c.decidir_lote(n, 'fga', entrada('fga')['eventos'])['uno']
        self.assertEqual(decision['estado'], 'revisar')
        n = atletismo.importar(None, entrada('rfea'), AHORA)
        p = entrada('fga')
        p['eventos'].append({**p['eventos'][0], 'id': 'otra'})
        self.assertTrue(all(d['estado'] == 'revisar' for d in c.decidir_lote(n, 'fga', p['eventos']).values()))
        n = atletismo.importar(n, p, AHORA)
        self.assertEqual(len(publicacion.proyectar(n)['eventos']), 3)

    def test_la_revision_acredita_identidad_sin_borrar_lo_calculado(self):
        rfea = entrada('rfea', '69005', nombre='B100 Cursa dels Nassos', lugar={'nombre': 'Barcelona'})['eventos'][0]
        fca = entrada('fca', '88393', nombre='B100 Cursa dels Nassos (5 i 10 Km)', lugar={'nombre': 'Barcelona'})['eventos'][0]
        comparacion = c.comparar_referencias({**rfea, 'fuente': 'rfea'}, {**fca, 'fuente': 'fca'})
        self.assertEqual((comparacion['estado'], comparacion['veredicto']), ('automatica', 'revisar'))
        self.assertIn('categoría, formato o distancia de distinto alcance', comparacion['motivos'])

    def test_el_veredicto_no_cambia_la_huella_de_un_caso_revisado(self):
        caso = {'motivo': 'modalidades diferentes', 'citas': [],
                'comparacion': {'estado': 'revisar', 'motivos': ['modalidades diferentes'], 'version': c.VERSION}}
        con_veredicto = {**caso, 'comparacion': {**caso['comparacion'], 'veredicto': 'automatica'}}
        self.assertEqual(revision.huella(con_veredicto), revision.huella(caso))

    def test_misma_fuente_solo_avisa_de_lo_que_parece_duplicado_y_nunca_une(self):
        cita = lambda i, nombre='Samarkand Marathon': entrada('fca', i, nombre=nombre, lugar={'nombre': 'Samarkand'})['eventos'][0]
        larga = 'Gran Premio Internacional Cross Ponte Romana Ciudad Lugo Galicia'
        n = atletismo.importar(None, {'version': 1, 'fuente': 'fca', 'eventos': [cita('a'), cita('b')]}, AHORA)
        self.assertEqual(len(publicacion.proyectar(n)['eventos']), 2)
        aviso, = c.incidencias(n)
        self.assertEqual(aviso['motivo'], 'posible duplicado de la misma fuente')
        self.assertEqual(aviso['comparacion']['estado'], 'revisar')
        self.assertEqual({e['id'] for e in aviso['citas']}, {'a', 'b'})
        ruido = {'otro título': [cita('a', 'Trofeu Promoció (3a Jornada)'), cita('b', 'Trofeu Promoció (4a Jornada)')],
                 'otra sede': [cita('a'), {**cita('b'), 'lugar': {'nombre': 'Milano'}}],
                 'otro día': [cita('a'), {**cita('b'), 'inicio': '2026-11-02', 'fin': '2026-11-02'}],
                 'otra categoría': [cita('a', 'Control Sub 16-18 ST'), cita('b', 'Control Absolut-Sub20 ST')],
                 'título casi igual con otra edad': [cita('a', larga + ' Sub 16'), cita('b', larga + ' Sub 18')],
                 'otro grupo de clubes': [cita('a', 'Campionat de Catalunya de Clubs A ST'),
                                          cita('b', 'Campionat de Catalunya de Clubs B ST')],
                 'otro grupo entre comillas': [cita('a', 'Campionat de Catalunya de Clubs «A» Sub16 ST'),
                                               cita('b', 'Campionat de Catalunya de Clubs «B» Sub16 ST')],
                 'grupo tras la categoría': [cita('a', 'Campionat de Catalunya de Clubs Sub12 Masculí “A”'),
                                             cita('b', 'Campionat de Catalunya de Clubs Sub12 Masculí “B”')]}
        for caso, eventos in ruido.items():
            with self.subTest(caso):
                n = atletismo.importar(None, {'version': 1, 'fuente': 'fca', 'eventos': eventos}, AHORA)
                self.assertEqual(c.incidencias(n), [])

    def test_id_retirado_por_la_fuente_no_es_un_duplicado(self):
        cita = lambda i: entrada('fca', i, nombre='Samarkand Marathon', lugar={'nombre': 'Samarkand'})['eventos'][0]
        n = atletismo.importar(None, {'version': 1, 'fuente': 'fca', 'eventos': [cita('a'), cita('b')]}, AHORA)
        n = atletismo.registrar_ausencias(n, 'fca', [{'id': 'a', 'url': 'https://fcatletisme.cat/x', 'comprobado': AHORA,
                                                       'motivo': 'no aparece en la reconsulta amplia'}])
        self.assertEqual(c.incidencias(n), [])

    def test_compartir_enlace_no_oculta_un_duplicado_de_la_misma_fuente(self):
        url = 'https://atletismorfea.es/calendario/campeonato/prueba'
        p = entrada('fca', 'a', metadatos={'web_organizador': url})
        p['eventos'].append({**p['eventos'][0], 'id': 'b'})
        n = atletismo.importar(None, p, AHORA)
        self.assertEqual(len(publicacion.proyectar(n)['eventos']), 2)
        aviso, = c.incidencias(n)
        self.assertEqual(aviso['motivo'], 'posible duplicado de la misma fuente')

    def test_dos_lecturas_de_una_referencia_no_son_dos_registros(self):
        n = atletismo.importar(None, entrada('fca', 'a'), AHORA)
        n = atletismo.importar(n, entrada('fca', 'a', nombre='IX Cross Ponte Romana'), AHORA)
        self.assertEqual(len(c.actuales(n)), 2)
        self.assertEqual(c.incidencias(n), [])

    def test_dos_registros_de_una_fuente_en_una_identidad_se_vigilan(self):
        p = entrada('fca', 'a', nombre='Cursa del Port')
        p['eventos'].append({**p['eventos'][0], 'id': 'b', 'nombre': 'Campionat de Marxa', 'lugar': {'nombre': 'Reus'}})
        n = atletismo.importar(None, p, AHORA)
        self.assertEqual(c.incidencias(n), [])
        r = [r for r in n['referencias'].values() if r['tipo_externo'] == 'competicion']
        r[1]['destino'] = r[0]['destino']
        aviso, = c.incidencias(n)
        self.assertEqual(aviso['motivo'], 'dos registros de una fuente en la misma identidad')

    def test_la_clave_de_issue_no_cambia_con_el_orden_o_los_datos(self):
        n = atletismo.importar(None, entrada('rfea', lugar={'nombre': 'Ourense'}), AHORA)
        p = entrada('fga', nombre='IX Cross Ponte Romana', lugar={'nombre': 'San Martiño'})
        n = atletismo.importar(n, p, AHORA)
        casos = c.incidencias(n)
        self.assertEqual(len(casos), 1)
        clave = casos[0]['clave']
        p['eventos'][0]['nombre'] = 'IX Cross Ponte Romana 2026'
        n = atletismo.importar(n, p, '2026-11-03T20:00:00+01:00')
        self.assertEqual(c.incidencias(n)[0]['clave'], clave)
        texto = revision.cuerpo(c.incidencias(n)[0])
        self.assertIn('San Martiño', texto)
        self.assertIn('Ourense', texto)
        self.assertIn(revision.marcador(clave), texto)


class Vetos(unittest.TestCase):
    """Edades y provincias contradictorias, fuera de `comparar` para no tocar la huella."""
    REVISAR = {'estado': 'revisar', 'enlace_directo': False, 'nombre': 0.7}

    def cita(self, fuente, nombre, sede, dia='2027-01-16'):
        e = entrada(fuente, fuente, nombre=nombre, inicio=dia, fin=dia, lugar={'nombre': sede})['eventos'][0]
        return {**e, 'fuente': fuente}

    def test_edades_explicitas(self):
        for nombre, esperadas in (('Clubs Promoció Mixt ST (sub18 i sub16)', {18, 16}), ('Cros Sub 16-18 (CSD)', {16, 18}),
                                  ('Cross sub-18, sub-16 e inclusivo por SSAA', {18, 16}), ('Cross sub-18/16', {18, 16}),
                                  ('U20 Championships', {20}), ('41è Campionat de Catalunya Sub18 ST', {18}),
                                  ('Cursa 5 km', set()), ('10K Ciutat', set()), ('Liga 2026/27', set()), ('Cursa 10000 m', set())):
            with self.subTest(nombre=nombre):
                self.assertEqual(c.edades(nombre), esperadas)

    def test_vetan_edades_y_provincias_de_los_issues(self):
        casos = [
            # #382 y #383: DNA de clubes en Zaragoza, otra categoría.
            (self.cita('fca', 'European DNA Meeting Clubs Sub20 Mixt ST', 'Zaragoza'),
             self.cita('rfea', 'European DNA Meeting Short Track - Clubes Promoción Mixto (sub-18 sub-16)', 'Zaragoza (i)'),
             'edades diferentes'),
            (self.cita('fca', 'European DNA Meeting Clubs Promoció Mixt ST (sub18 i sub16)', 'Zaragoza'),
             self.cita('rfea', 'European DNA Meeting Short Track sub-20 por Clubes mixto', 'Zaragoza (i)'),
             'edades diferentes'),
            # #380: Catalunya frente a la Comunidad Valenciana.
            (self.cita('fca', 'Campionat de Catalunya Sub23 ST', 'Sabadell (Pista Coberta de Catalunya Carme Valero)', '2027-01-23'),
             self.cita('rfea', 'Campeonato Autonomico Sub23 Short Track Comunidad Valenciana', 'Valencia (i)', '2027-01-23'),
             'provincias diferentes'),
            # #346 y #381: San Silvestres del mismo día.
            (self.cita('fga', 'San Silvestre Vigo 2026', 'Vigo', '2026-12-31'),
             self.cita('rfea', 'San Silvestre Eldense', 'Elda', '2026-12-31'), 'provincias diferentes'),
            (self.cita('fga', 'San Silvestre de Santiago 2026', 'Santiago de Compostela', '2026-12-31'),
             self.cita('rfea', 'San Silvestre Eldense', 'Elda', '2026-12-31'), 'provincias diferentes'),
        ]
        for a, b, motivo in casos:
            with self.subTest(a=a['nombre'], b=b['nombre']):
                comparacion = c.comparar(a, b)
                # `comparar` no cambia: decide quien llama.
                self.assertEqual(comparacion['estado'], 'revisar')
                self.assertEqual(c.contradiccion(a, b, comparacion), motivo)

    def test_no_vetan_sedes_sin_municipio_ni_otro_pais(self):
        elda = self.cita('rfea', 'San Silvestre Eldense', 'Elda')
        for sede in ('a designar', 'Lérida', '', 'Expourense', 'Valencia (VEN)'):
            with self.subTest(sede=sede):
                self.assertIsNone(c.contradiccion(self.cita('fca', 'Cursa', sede), elda, self.REVISAR))
        self.assertIsNone(c.contradiccion(self.cita('fca', 'Cursa', 'Lérida'), self.cita('rfea', 'Cursa', 'Lleida'),
                                          self.REVISAR))
        # «Les» es un municipio de Lleida: no se pierde como clave vacía.
        self.assertIsNone(c.contradiccion(self.cita('fca', 'Cursa', 'Les'), self.cita('rfea', 'Cursa', 'Lleida'),
                                          self.REVISAR))
        self.assertEqual(c.contradiccion(self.cita('fca', 'Cursa', 'Les'), self.cita('rfea', 'Cursa', 'Valencia'),
                                         self.REVISAR), 'provincias diferentes')

    def test_no_vetan_nombre_casi_igual_enlace_ni_distancias(self):
        vigo = self.cita('fga', 'San Silvestre 2026', 'Vigo', '2026-12-31')
        elda = self.cita('rfea', 'San Silvestre', 'Elda', '2026-12-31')
        comparacion = c.comparar(vigo, elda)
        self.assertEqual((comparacion['estado'], comparacion['nombre']), ('revisar', 1.0))
        self.assertIsNone(c.contradiccion(vigo, elda, comparacion))
        self.assertIsNone(c.contradiccion(vigo, elda, {**self.REVISAR, 'enlace_directo': True}))
        for x, y in (('Cursa 5 km', 'Cursa 5000 m'), ('10K Lugo', '10000 m Lugo'), ('Liga 2026/27', 'Liga 2026/2027')):
            with self.subTest(x=x):
                self.assertIsNone(c.contradiccion(self.cita('fga', x, 'Lugo'), self.cita('rfea', y, 'Lugo'), self.REVISAR))

    def test_incidencias_callan_el_par_vetado_salvo_en_una_identidad_compartida(self):
        n = atletismo.importar(None, entrada('fga', 'vigo', nombre='San Silvestre Vigo 2026', lugar={'nombre': 'Vigo'}), AHORA)
        n = atletismo.importar(n, entrada('rfea', 'elda', nombre='San Silvestre Eldense', lugar={'nombre': 'Elda'}), AHORA)
        self.assertEqual(len(publicacion.proyectar(n)['eventos']), 2)
        self.assertEqual(c.incidencias(n), [])
        r = [r for r in n['referencias'].values() if r['tipo_externo'] == 'competicion']
        r[1]['destino'] = r[0]['destino']
        aviso, = c.incidencias(n)
        self.assertEqual(aviso['motivo'], 'sedes diferentes o incompletas')

    def test_un_candidato_vetado_no_bloquea_como_tercero(self):
        n = atletismo.importar(None, entrada('rfea', 'rfea', nombre='Campeonato de España de Campo a Través sub-18 por FFAA',
                                             lugar={'nombre': 'Ribadavia'}), AHORA)
        n = atletismo.importar(n, entrada('fca', 'fca', nombre='Campionat d’Espanya de Cros Sub20 per Federacions',
                                          lugar={'nombre': 'Ribadavia (Ourense)'}), AHORA)
        fga = entrada('fga', 'fga', nombre='Campionato de España de Campo a Través Sub18 por FFAA',
                      lugar={'nombre': 'Ribadavia'})['eventos']
        decision = c.decidir_lote(n, 'fga', fga)['fga']
        self.assertEqual((decision['estado'], decision['cita']['fuente']), ('automatica', 'rfea'))
        with patch.object(c, 'contradiccion', return_value=None):
            self.assertEqual(c.decidir_lote(n, 'fga', fga)['fga']['estado'], 'revisar')

    def test_sinonimos_de_selecciones_autonomicas(self):
        rfea = self.cita('rfea', 'Campeonato de España de Campo a Través individual y por FFAA', 'Ribadavia', '2027-01-24')
        fga = self.cita('fga', 'Campionato de España de Campo a Través Individual e por FFAA 2027', 'Ribadavia', '2027-01-24')
        fca = self.cita('fca', 'Campionat d’Espanya de Cros Individual i Federacions', 'Ribadavia (Ourense)', '2027-01-24')
        for otra in (rfea, fga):
            self.assertEqual((c.comparar(fca, otra)['estado'], c.comparar(fca, otra)['nombre']), ('automatica', 1.0))
        # El 23/01, FCA calla «inclusivo» y añade «CSD»: sigue en revisión.
        fca = self.cita('fca', 'Campionat d’Espanya de Cros per Federacions Autonòmiques Sub 16-18 (CSD)',
                        'Ribadavia (Ourense)', '2027-01-23')
        rfea = self.cita('rfea', 'Campeonato de España de Campo a Través sub-18, sub-16 e inclusivo por SSAA',
                         'Ribadavia', '2027-01-23')
        self.assertEqual((c.comparar(fca, rfea)['estado'], c.comparar(fca, rfea)['nombre']), ('revisar', 0.8235))
        for nombre in ('Campeonato de España por Federación', 'Campeonato de España por Selecciones Autonómicas'):
            self.assertNotIn('ffaa', c.nombre_comparable(nombre))


class Issues(unittest.TestCase):
    def caso(self, clave='a' * 24):
        return {'clave': clave, 'motivo': 'Sede diferente', 'comparacion': {'estado': 'revisar'},
                'citas': [{'fuente': 'rfea', **entrada('rfea')['eventos'][0]}]}

    def test_sin_casos_no_consulta_github(self):
        with patch.object(revision, '_gh') as gh:
            self.assertEqual(revision.enviar([], 'thendabs1/voceiro')['creados'], [])
            gh.assert_not_called()

    def test_issues_paginados_abiertos_y_cerrados_se_reutilizan(self):
        paginas = [[{'html_url': 'https://github.com/issue/1', 'state': 'closed',
                     'body': revision.cuerpo(self.caso())}],
                   [{'html_url': 'https://github.com/issue/2', 'state': 'open',
                     'body': revision.cuerpo(self.caso('b' * 24))}]]
        with patch.object(revision, '_gh', return_value=json.dumps(paginas)) as gh:
            r = revision.enviar([self.caso(), self.caso('b' * 24)], 'thendabs1/voceiro')
            self.assertEqual(len(r['existentes']), 2)
            self.assertEqual(r['creados'], [])
            self.assertEqual(gh.call_count, 1)
            self.assertIn('--paginate', gh.call_args.args[0])

    def test_un_cambio_en_los_datos_reabre_el_issue_cerrado_y_conserva_el_cuerpo(self):
        anterior = self.caso()
        cambiado = self.caso()
        cambiado['citas'][0] = {**cambiado['citas'][0], 'fin': '2026-12-06'}
        self.assertNotEqual(revision.huella(anterior), revision.huella(cambiado))
        nota = revision.cuerpo(anterior) + '\n\nNota editorial: pendiente de la circular.'
        paginas = [[{'html_url': 'https://github.com/issue/1', 'number': 1, 'state': 'closed', 'body': nota}]]
        with patch.object(revision, '_gh', side_effect=[json.dumps(paginas), '{}', '{}']) as gh:
            r = revision.enviar([cambiado, cambiado], 'thendabs1/voceiro')
        self.assertEqual((r['reabiertos'], r['existentes']), (['https://github.com/issue/1'], ['https://github.com/issue/1']))
        self.assertEqual(gh.call_count, 3)
        comentario, parche = gh.call_args_list[1].args, gh.call_args_list[2].args
        self.assertEqual(comentario[0][:4], ['api', '--method', 'POST', 'repos/thendabs1/voceiro/issues/1/comments'])
        self.assertIn('2026-12-06', json.loads(comentario[1])['body'])
        self.assertEqual(parche[0][:4], ['api', '--method', 'PATCH', 'repos/thendabs1/voceiro/issues/1'])
        datos = json.loads(parche[1])
        self.assertEqual(datos['state'], 'open')
        self.assertIn('Nota editorial: pendiente de la circular.', datos['body'])
        self.assertIn(revision.marcador_huella(revision.huella(cambiado)), datos['body'])
        self.assertNotIn(revision.marcador_huella(revision.huella(anterior)), datos['body'])

    def test_la_huella_cambia_con_la_modalidad_aunque_no_cambie_el_motivo(self):
        anterior = self.caso()
        cambiado = self.caso()
        cambiado['citas'][0] = {**cambiado['citas'][0], 'metadatos': {
            **(cambiado['citas'][0].get('metadatos') or {}), 'modalidad_literal': 'Trail Running'}}
        self.assertEqual(anterior['motivo'], cambiado['motivo'])
        self.assertNotEqual(revision.huella(anterior), revision.huella(cambiado))

    def test_la_version_del_comparador_no_cambia_la_huella(self):
        def con(**k):
            return revision.huella({**self.caso(), 'comparacion': {'estado': 'revisar', **k}})
        self.assertEqual(con(version=5), con(version=c.VERSION))
        self.assertNotEqual(con(version=5), con(version=5, misma_sede=True))

    def test_issue_anterior_sin_huella_la_recibe_sin_reabrirse_ni_perder_texto(self):
        paginas = [[{'html_url': 'https://github.com/issue/1', 'number': 1, 'state': 'closed',
                     'body': revision.marcador('a' * 24) + '\nTexto escrito a mano'}]]
        with patch.object(revision, '_gh', side_effect=[json.dumps(paginas), '{}']) as gh:
            r = revision.enviar([self.caso()], 'thendabs1/voceiro')
        self.assertEqual((r['reabiertos'], r['existentes']), ([], ['https://github.com/issue/1']))
        datos = json.loads(gh.call_args.args[1])
        self.assertNotIn('state', datos)
        self.assertTrue(datos['body'].startswith(revision.marcador('a' * 24) + '\nTexto escrito a mano'))
        self.assertIn(revision.marcador_huella(revision.huella(self.caso())), datos['body'])

    def test_envio_estructurado_limite_y_repeticion_del_mismo_par(self):
        caso = self.caso()
        caso['citas'][0]['nombre'] = 'Carrera $(comando) `literal`\n--opcion'
        with patch.object(revision, '_gh', side_effect=['[]', json.dumps({'html_url': 'https://github.com/issue/3'})]) as gh:
            r = revision.enviar([caso, caso, self.caso('b' * 24)], 'thendabs1/voceiro', limite=1)
            self.assertEqual((len(r['creados']), len(r['existentes']), r['pendientes']), (1, 1, 1))
            argumentos, cuerpo = gh.call_args.args
            self.assertEqual(argumentos[-2:], ['--input', '-'])
            self.assertIn('$(comando)', json.loads(cuerpo)['body'])

    def test_un_error_de_listado_o_escritura_no_se_reintenta(self):
        with patch.object(revision, '_gh', side_effect=RuntimeError('Sin acceso')) as gh:
            with self.assertRaises(RuntimeError):
                revision.enviar([self.caso()], 'thendabs1/voceiro')
            self.assertEqual(gh.call_count, 1)
        with patch.object(revision, '_gh', side_effect=['[]', RuntimeError('Respuesta perdida')]) as gh:
            with self.assertRaises(RuntimeError):
                revision.enviar([self.caso()], 'thendabs1/voceiro')
            self.assertEqual(gh.call_count, 2)


if __name__ == '__main__':
    unittest.main()
