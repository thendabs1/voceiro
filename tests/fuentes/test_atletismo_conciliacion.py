"""Conciliación revisada de principales persistidos, preservando evidencia e ID."""
from copy import deepcopy
import json
import unittest
from unittest.mock import patch

from agenda import atletismo, atletismo_coincidencias as c, atletismo_conciliacion as conciliacion
from agenda import almacen_nucleo, nucleo, nucleo_r2, publicacion
from test_atletismo_coincidencias import entrada, AHORA


class Conciliacion(unittest.TestCase):
    def anteriores(self):
        a = entrada('fga', '113279', nombre='XLIX Carreira Pedestre Popular do San Martiño',
                    lugar={'nombre': 'Ourense'})
        b = entrada('rfea', '69339', nombre='XLIX Carreira Popular do San Martiño',
                    lugar={'nombre': 'San Martiño'})
        with patch.object(c, 'revisiones_identidad', return_value=[]):
            n = atletismo.importar(None, a, AHORA)
            n = atletismo.importar(n, b, AHORA)
        return n, a, b

    def test_conserva_id_originales_padres_filtros_y_conflictos_y_es_idempotente(self):
        anterior, a, b = self.anteriores()
        copia = deepcopy(anterior)
        original = next(r['destino']['id'] for r in anterior['referencias'].values()
                        if r['proveedor'] == 'fga' and r['tipo_externo'] == 'competicion')
        n, informe = conciliacion.conciliar(anterior)
        self.assertEqual(anterior, copia)
        self.assertEqual(n['documentos'], anterior['documentos'])
        self.assertEqual(n['observaciones'], anterior['observaciones'])
        e, = publicacion.proyectar(n)['eventos']
        self.assertEqual(e['id'], original)
        self.assertTrue(e['lugar']['conflicto'])
        self.assertEqual(len(e['fuentes']), 2)
        for fuente in ('fga', 'rfea'):
            vista, = publicacion.proyectar(n, fuentes=[fuente])['eventos']
            self.assertEqual(vista['id'], original)
            self.assertFalse(vista['lugar']['conflicto'])
        self.assertEqual(c.incidencias(n), [])
        grupos = {g['id'] for g in anterior['entidades'].values() if g['tipo'] == 'agrupacion'}
        self.assertTrue(grupos <= {g['id'] for g in n['entidades'].values()})
        self.assertEqual(n, conciliacion.conciliar(n)[0])
        recargada = nucleo_r2.unir(n, nucleo_r2.partir(n))
        self.assertEqual(recargada, n)
        for p in (a, b):
            n = atletismo.importar(n, p, '2026-11-03T20:00:00+01:00')
        self.assertEqual(publicacion.proyectar(n)['eventos'][0]['id'], original)
        self.assertEqual(len(publicacion.proyectar(n)['eventos']), 1)
        self.assertEqual([r['estado'] for r in informe].count('conciliada'), 1)

    def test_almacen_acepta_solo_el_cambio_de_destino_documentado(self):
        anterior, _, _ = self.anteriores()
        n, informe = conciliacion.conciliar(anterior)
        absorbida, = informe[-1]['absorbidas'] if informe[-1]['estado'] == 'conciliada' else next(
            r['absorbidas'] for r in informe if r['estado'] == 'conciliada')
        entidad = n['entidades'][nucleo.clave(absorbida)]
        self.assertEqual(entidad['conciliada_en'], informe[-1].get('conservada') or next(
            r['conservada'] for r in informe if r['estado'] == 'conciliada'))
        self.assertNotIn(absorbida['id'], {e['id'] for e in publicacion.proyectar(n)['eventos']})
        self.assertTrue(almacen_nucleo.planificar(anterior, n))
        # La absorbida tampoco aparece en las consultas del núcleo.
        self.assertEqual(len(nucleo.consultar(n, '2026-11-01', '2026-11-30')), 1)
        for cambio in ('sin marca', 'revisión ajena al registro', 'otro campo'):
            with self.subTest(cambio=cambio):
                falso = deepcopy(n)
                elegida = next(e for e in falso['entidades'].values() if e.get('conciliaciones'))
                if cambio == 'sin marca':
                    del falso['entidades'][nucleo.clave(absorbida)]['conciliada_en']
                elif cambio == 'revisión ajena al registro':
                    elegida['conciliaciones'][0]['revision'] = {**elegida['conciliaciones'][0]['revision'], 'id': 'inventada'}
                else:
                    ref = next(r for r in falso['referencias'].values()
                               if r['destino'] != anterior['referencias'][r['id']]['destino'])
                    ref['id_externo'] += '-otro'
                with self.assertRaises(ValueError):
                    almacen_nucleo.planificar(anterior, falso)

    def test_otra_referencia_no_revisada_impide_absorber_su_identidad(self):
        n, _, _ = self.anteriores()
        ref = next(r for r in n['referencias'].values() if r['proveedor'] == 'rfea'
                   and r['tipo_externo'] == 'competicion')
        extra = deepcopy(ref)
        extra.update(id='otra-referencia', id_externo='otro-id')
        n['referencias'][extra['id']] = extra
        with self.assertRaisesRegex(ValueError, 'otras referencias'):
            conciliacion.conciliar(n)

    def renumerada(self, conservar):
        """FGA da otro ID a una cita guardada y el nuevo hereda su identidad."""
        n, a, _ = self.anteriores()
        luego = '2026-11-03T20:00:00+01:00'
        nueva = {**a['eventos'][0], 'id': '999', 'renumerada_de': '113279'}
        revision = {'id': 'prueba', 'referencias': {'fga': '113279', 'rfea': '69339'}, 'conservar': conservar,
                    'revision': {'fecha': '2026-11-03', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        with patch.object(c, 'revisiones_identidad', return_value=[]):
            n = atletismo.importar(n, {**a, 'eventos': [nueva]}, luego)
        n = atletismo.registrar_ausencias(n, 'fga', [{'id': '113279', 'motivo': 'renumerada como 999 (HTTP 404)',
            'url': nueva['url'], 'comprobado': luego, 'detalle': {'renumerada_como': '999'}}])
        return n, {**a, 'eventos': [{k: v for k, v in nueva.items() if k != 'renumerada_de'}]}, revision

    def test_una_renumerada_conservada_se_concilia_citando_cualquiera_de_sus_ids(self):
        anterior, reimportada, revision = self.renumerada('fga')
        for citado in ('113279', '999'):
            with self.subTest(citado=citado):
                r = {**revision, 'referencias': {**revision['referencias'], 'fga': citado}}
                n, informe = conciliacion.conciliar(anterior, [r])
                self.assertEqual(informe[0]['estado'], 'conciliada')
                self.assertEqual(n['observaciones'], anterior['observaciones'])
                with patch.object(c, 'revisiones_identidad', return_value=[r]):
                    self.assertTrue(almacen_nucleo.planificar(anterior, n))
                    self.assertEqual(conciliacion.conciliar(n, [r])[1][0]['estado'], 'ya conciliada')
                    n = atletismo.importar(n, reimportada, '2026-11-04T20:00:00+01:00')
                    self.assertEqual(c.incidencias(n), [])
                self.assertEqual(len(publicacion.proyectar(n)['eventos']), 1)

    def test_una_renumerada_absorbida_o_sin_acreditar_exige_otra_revision(self):
        anterior, _, revision = self.renumerada('rfea')
        with self.assertRaisesRegex(ValueError, 'otras referencias'):
            conciliacion.conciliar(anterior, [revision])
        anterior, _, revision = self.renumerada('fga')
        anterior['fuentes']['fga']['ausencias']['ids']['113279']['detalle'] = {}
        with patch.object(nucleo, 'validar'):
            with self.assertRaisesRegex(ValueError, 'otras referencias'):
                conciliacion.conciliar(anterior, [revision])

    def test_sesiones_y_politicas_requieren_revision_adicional(self):
        n, a, _ = self.anteriores()
        a['eventos'][0]['programa'] = [{'id': 'salida', 'nombre': 'Salida',
            'tipo_sesion': 'carrera', 'inicio': '2026-11-01', 'fin': '2026-11-01'}]
        n = atletismo.importar(n, a, '2026-11-03T20:00:00+01:00')
        with self.assertRaisesRegex(ValueError, 'sesiones'):
            conciliacion.conciliar(n)
        n, _, _ = self.anteriores()
        ref = next(r for r in n['referencias'].values() if r['proveedor'] == 'fga'
                   and r['tipo_externo'] == 'competicion')
        constructor = nucleo.Constructor(n)
        constructor.preferir(ref['destino'], 'lugar', ref['id'], 'Revisión anterior')
        with self.assertRaisesRegex(ValueError, 'politicas'):
            conciliacion.conciliar(constructor.terminar())

    def test_turso_carga_nueva_simula_o_guarda_una_vez(self):
        anterior, _, _ = self.anteriores()

        class Remoto:
            guardados = []

            def cargar(self):
                return {'version': 1, 'nucleo': deepcopy(anterior)}

            def guardar(self, calendario, **opciones):
                self.guardados.append((calendario, opciones))

        with patch('agenda.turso.abrir', return_value=Remoto()):
            conciliacion.main(['--turso', '--simular'])
            self.assertEqual(Remoto.guardados, [])
            conciliacion.main(['--turso'])
        (calendario, opciones), = Remoto.guardados
        self.assertEqual(opciones, {'solo_nucleo': True})
        self.assertEqual(calendario['version'], 1)
        self.assertEqual(c.incidencias(calendario['nucleo']), [])

    def test_la_pasada_sin_nada_pendiente_no_copia_ni_guarda(self):
        anterior, _, _ = self.anteriores()
        self.assertEqual(conciliacion.pendientes(anterior), ['san-martino-2026'])
        conciliada, _ = conciliacion.conciliar(anterior)
        self.assertEqual(conciliacion.pendientes(conciliada), [])

        class Remoto:
            guardados = []

            def cargar(self):
                return {'version': 1, 'nucleo': deepcopy(conciliada)}

            def guardar(self, calendario, **opciones):
                self.guardados.append(calendario)

        for argumentos in (['--turso'], ['--turso', '--separar'], ['--turso', '--registro']):
            with patch('agenda.turso.abrir', return_value=Remoto()), \
                    patch.object(conciliacion, 'conciliar') as conciliar, \
                    patch.object(conciliacion, 'separar') as separar:
                conciliacion.main(argumentos)
            conciliar.assert_not_called()
            separar.assert_not_called()
        self.assertEqual(Remoto.guardados, [])

    def test_una_conciliacion_contradicha_se_salta_sin_bloquear_las_demas(self):
        anterior, _, _ = self.anteriores()
        with patch.object(c, 'revisiones_identidad', return_value=[]):
            for f, i, nombre in (('fca', '500', 'Cros de Lugo'), ('wa', '600', 'Lugo Cross Country')):
                anterior = atletismo.importar(anterior, entrada(f, i, nombre=nombre, lugar={'nombre': 'Lugo'}), AHORA)
        revision = {'id': 'prueba', 'referencias': {'fga': '113279', 'rfea': '69339'}, 'conservar': 'fga',
                    'revision': {'fecha': '2026-11-02', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        otra = {**revision, 'id': 'otra', 'referencias': {'fca': '500', 'wa': '600'}, 'conservar': 'fca'}
        separa = {'id': 'separa', 'referencia': {'fuente': 'rfea', 'id': '69339'}, 'contiene': [['fga', '113279']],
                  'revision': {'fecha': '2026-11-04', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        with patch.object(c, 'separaciones', return_value=[separa]):
            n, informe = conciliacion.conciliar(anterior, [revision, otra])
            self.assertEqual([(r['revision'], r['estado']) for r in informe],
                             [('prueba', 'contradicha'), ('otra', 'conciliada')])

            # La pasada guarda lo independiente y falla al final para que la vigilancia lo vea.
            class Remoto:
                guardados = []

                def cargar(self):
                    return {'version': 1, 'nucleo': deepcopy(anterior)}

                def guardar(self, calendario, **opciones):
                    self.guardados.append(calendario)

            with patch.object(c, 'revisiones_identidad', return_value=[revision, otra]), \
                    patch('agenda.turso.abrir', return_value=Remoto()):
                with self.assertRaisesRegex(ValueError, 'contradichas por una separación: prueba'):
                    conciliacion.main(['--turso', '--registro'])
        self.assertEqual(len(Remoto.guardados), 1)

    def test_la_contradiccion_se_ve_tambien_por_un_id_renumerado(self):
        # FGA renumeró 113279 como 999; la conciliación cita el nuevo y la separación, el estable.
        revision = {'id': 'prueba', 'referencias': {'fga': '999', 'rfea': '69339'}, 'conservar': 'fga',
                    'revision': {'fecha': '2026-11-02', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        separa = {'id': 'separa', 'referencia': {'fuente': 'rfea', 'id': '69339'}, 'contiene': [['fga', '113279']],
                  'revision': {'fecha': '2026-11-04', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        n = {'fuentes': {'fga': {'ausencias': {'ids': {'113279': {'detalle': {'renumerada_como': '999'}}}}}}}
        with patch.object(c, 'separaciones', return_value=[separa]):
            self.assertIsNone(conciliacion.contradicha(revision))
            self.assertEqual(conciliacion.contradicha(revision, n), separa)

    def test_una_contradicha_sin_sus_referencias_avisa_en_cada_pasada(self):
        anterior, _, _ = self.anteriores()
        with patch.object(c, 'revisiones_identidad', return_value=[]):
            for f, i, nombre in (('fca', '500', 'Cros de Lugo'), ('wa', '600', 'Lugo Cross Country')):
                anterior = atletismo.importar(anterior, entrada(f, i, nombre=nombre, lugar={'nombre': 'Lugo'}), AHORA)
        # Sin sus referencias no cambiaría nada; solo `otra` cambia algo.
        revision = {'id': 'prueba', 'referencias': {'fga': '1', 'rfea': '2'}, 'conservar': 'fga',
                    'revision': {'fecha': '2026-11-02', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        otra = {**revision, 'id': 'otra', 'referencias': {'fca': '500', 'wa': '600'}, 'conservar': 'fca'}
        separa = {'id': 'separa', 'referencia': {'fuente': 'rfea', 'id': '2'}, 'contiene': [['fga', '1']],
                  'revision': {'fecha': '2026-11-04', 'criterio': 'x', 'evidencias': ['https://example.org']}}

        class Remoto:
            calendario, guardados = {'version': 1, 'nucleo': deepcopy(anterior)}, 0

            def cargar(self):
                return deepcopy(self.calendario)

            def guardar(self, calendario, **opciones):
                Remoto.calendario, Remoto.guardados = calendario, Remoto.guardados + 1

        with patch.object(c, 'revisiones_identidad', return_value=[revision, otra]), \
                patch.object(c, 'separaciones', return_value=[separa]), \
                patch('agenda.turso.abrir', return_value=Remoto()):
            # La segunda pasada ya no tiene nada que unir, pero sigue fallando hasta corregir el registro.
            for pendientes in (['prueba', 'otra'], ['prueba']):
                self.assertEqual(conciliacion.pendientes(Remoto.calendario['nucleo']), pendientes)
                with self.assertRaisesRegex(ValueError, 'contradichas por una separación: prueba'):
                    conciliacion.main(['--turso', '--registro'])
        self.assertEqual(Remoto.guardados, 1)

    def test_el_registro_no_une_lo_que_separa(self):
        # La pasada aplica los dos registros seguidos: una contradicción uniría y separaría siempre.
        self.assertEqual([r['id'] for r in c.revisiones_identidad() if conciliacion.contradicha(r)], [])
        with self.assertRaises(SystemExit):
            conciliacion.main(['--turso', '--salida', 'x.json'])


class Separacion(unittest.TestCase):
    def unidas(self):
        """RFEA reúne dos títulos y una revisión antigua lo unió a la parte de FCA."""
        rfea = entrada('rfea', '69339', nombre='Campeonato de Promoción y Máster', lugar={'nombre': 'Lugo'})
        fca = entrada('fca', '113279', nombre='Campionat Màster', lugar={'nombre': 'Lugo'})
        revision = {'id': 'prueba', 'referencias': {'fca': '113279', 'rfea': '69339'}, 'conservar': 'fca',
                    'revision': {'fecha': '2026-11-02', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        with patch.object(c, 'revisiones_identidad', return_value=[]):
            n = atletismo.importar(atletismo.importar(None, fca, AHORA), rfea, AHORA)
        with patch.object(c, 'revisiones_identidad', return_value=[revision]):
            n, informe = conciliacion.conciliar(n)
        conservada, absorbida = informe[0]['conservada'], informe[0]['absorbidas'][0]
        registro = {'id': 'separa', 'referencia': {'fuente': 'rfea', 'id': '69339'},
                    'desde': conservada['id'], 'hasta': absorbida['id'], 'contiene': [['fca', '113279']],
                    'revision': {'fecha': '2026-11-04', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        return n, rfea, fca, registro

    def destino(self, n, fuente, identificador):
        return next(r['destino']['id'] for r in n['referencias'].values() if r['tipo_externo'] == 'competicion'
                    and (r['proveedor'], r['id_externo']) == (fuente, identificador))

    def test_devuelve_cada_cita_a_su_identidad_sin_tocar_lo_observado(self):
        anterior, _, _, s = self.unidas()
        n, informe = conciliacion.separar(anterior, [s])
        self.assertEqual(informe[0]['estado'], 'separada')
        self.assertEqual(self.destino(n, 'rfea', '69339'), s['hasta'])
        self.assertEqual(self.destino(n, 'fca', '113279'), s['desde'])
        self.assertEqual(n['observaciones'], anterior['observaciones'])
        self.assertEqual(n['documentos'], anterior['documentos'])
        eventos = {e['id']: e for e in publicacion.proyectar(n)['eventos']}
        self.assertEqual({k: [f['fuente'] for f in e['fuentes']] for k, e in eventos.items()},
                         {s['desde']: ['fca'], s['hasta']: ['rfea']})
        self.assertEqual(nucleo_r2.unir(n, nucleo_r2.partir(n)), n)

    def test_es_idempotente_y_una_cosecha_no_la_deshace(self):
        anterior, rfea, fca, s = self.unidas()
        n, _ = conciliacion.separar(anterior, [s])
        self.assertEqual(conciliacion.separar(n, [s])[1][0]['estado'], 'ya separada')
        for p in (rfea, fca, rfea):
            n = atletismo.importar(n, p, '2026-11-05T20:00:00+01:00')
        self.assertEqual(self.destino(n, 'rfea', '69339'), s['hasta'])
        self.assertEqual(self.destino(n, 'fca', '113279'), s['desde'])
        self.assertEqual(len(publicacion.proyectar(n)['eventos']), 2)

    def test_almacen_exige_la_separacion_registrada_tal_cual(self):
        anterior, _, _, s = self.unidas()
        n, _ = conciliacion.separar(anterior, [s])
        with patch.object(c, 'separaciones', return_value=[s]):
            self.assertTrue(almacen_nucleo.planificar(anterior, n))
        for registro in ([], [{**s, 'hasta': 'otra'}]):
            with patch.object(c, 'separaciones', return_value=registro):
                with self.assertRaisesRegex(ValueError, 'revisión explícita'):
                    almacen_nucleo.planificar(anterior, n)

    def test_falla_ante_un_destino_o_dependencias_no_revisados(self):
        anterior, _, _, s = self.unidas()
        with self.assertRaisesRegex(ValueError, 'destino inesperado'):
            conciliacion.separar(anterior, [{**s, 'desde': 'otra', 'hasta': 'tercera'}])
        n = deepcopy(anterior)
        destino = {'tipo': 'evento', 'id': s['desde']}
        n['participaciones']['x'] = {'id': 'x', 'evento': destino, 'slot': 'a', 'participante': None}
        with patch.object(nucleo, 'validar'):
            with self.assertRaisesRegex(ValueError, 'participaciones'):
                conciliacion.separar(n, [s])

    def test_una_separacion_sin_otra_referencia_no_deja_la_cita_vacia(self):
        anterior, _, _, s = self.unidas()
        n = deepcopy(anterior)
        for r in n['referencias'].values():
            if r['proveedor'] == 'fca' and r['tipo_externo'] == 'competicion':
                r['destino'] = {'tipo': 'evento', 'id': s['hasta']}
        with patch.object(nucleo, 'validar'):
            with self.assertRaisesRegex(ValueError, 'sin referencias'):
                conciliacion.separar(n, [s])

    def test_no_separa_a_medias_una_cita_absorbida_con_mas_referencias(self):
        # RFEA y WA compartían identidad; una conciliación equivocada la absorbió en FCA.
        with patch.object(c, 'revisiones_identidad', return_value=[]):
            n = None
            for f, i, nombre, sede in (('rfea', '1', 'Cross Internacional de Prueba', 'Lugo'),
                                       ('wa', '2', 'Cross Internacional de Prueba', 'Lugo (ESP)'),
                                       ('fca', '3', 'Cros de Lugo', 'Lugo')):
                n = atletismo.importar(n, entrada(f, i, nombre=nombre, lugar={'nombre': sede}, url=None), AHORA)
        self.assertEqual(self.destino(n, 'rfea', '1'), self.destino(n, 'wa', '2'))
        absorbida = self.destino(n, 'rfea', '1')
        revision = {'id': 'mala', 'referencias': {'fca': '3', 'rfea': '1', 'wa': '2'}, 'conservar': 'fca',
                    'revision': {'fecha': '2026-12-04', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        n, _ = conciliacion.conciliar(n, [revision])
        s = {'id': 'deshacer', 'referencia': {'fuente': 'rfea', 'id': '1'}, 'desde': self.destino(n, 'fca', '3'),
             'hasta': absorbida, 'contiene': [['fca', '3']],
             'revision': {'fecha': '2026-12-04', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        # La compactación poda las evidencias de la absorbida, y las conciliaciones
        # anteriores no guardaron sus referencias: tampoco así se separa a medias.
        podada = deepcopy(n)
        podada['entidades'][nucleo.clave({'tipo': 'evento', 'id': absorbida})]['evidencias'] = []
        antigua = deepcopy(podada)
        for x in antigua['entidades'][nucleo.clave({'tipo': 'evento', 'id': s['desde']})]['conciliaciones']:
            del x['referencias']
        for caso in (n, podada, antigua):
            with patch.object(nucleo, 'validar'), self.assertRaisesRegex(ValueError, 'Separación parcial'):
                conciliacion.separar(caso, [s])

    def test_una_conciliacion_antigua_de_dos_referencias_se_separa(self):
        # Castro y Nassos: sin referencias guardadas, la única citada además de la conservada.
        anterior, _, _, s = self.unidas()
        for x in anterior['entidades'][nucleo.clave({'tipo': 'evento', 'id': s['desde']})]['conciliaciones']:
            del x['referencias']
        _, informe = conciliacion.separar(anterior, [s])
        self.assertEqual(informe[0]['estado'], 'separada')

    def test_solo_queda_pendiente_lo_que_aun_no_se_separo(self):
        anterior, _, _, s = self.unidas()
        with patch.object(c, 'separaciones', return_value=[s]):
            self.assertEqual(conciliacion.pendientes(anterior, separar=True), ['separa'])
            n, _ = conciliacion.separar(anterior, [s])
            self.assertEqual(conciliacion.pendientes(n, separar=True), [])

    def test_una_relacion_sin_union_previa_no_mueve_nada(self):
        anterior, _, _, s = self.unidas()
        relacion = {k: v for k, v in s.items() if k not in ('desde', 'hasta')}
        n, informe = conciliacion.separar(anterior, [relacion])
        self.assertEqual(informe, [{'separacion': 'separa', 'estado': 'solo relación'}])
        self.assertEqual(n, anterior)

    def test_el_registro_admite_relaciones_y_rechaza_uniones_a_medias(self):
        anterior, _, _, s = self.unidas()
        relacion = {k: v for k, v in s.items() if k not in ('desde', 'hasta')}
        casos = ((relacion, True), (s, True), ({**relacion, 'desde': s['desde']}, False),
                 ({**relacion, 'hasta': s['hasta']}, False), ({**s, 'hasta': s['desde']}, False),
                 ({**relacion, 'contiene': []}, False))
        try:
            for entrada_registro, valida in casos:
                c.separaciones.cache_clear()
                texto = json.dumps({'version': 1, 'separaciones': [entrada_registro]})
                with patch.object(c.Path, 'read_text', return_value=texto):
                    if valida:
                        self.assertEqual(c.separaciones(), [entrada_registro])
                    else:
                        with self.assertRaisesRegex(ValueError, 'Separación sin revisión'):
                            c.separaciones()
        finally:
            c.separaciones.cache_clear()

    def test_la_relacion_revisada_no_reabre_issues(self):
        anterior, _, _, s = self.unidas()
        n, _ = conciliacion.separar(anterior, [s])
        with patch.object(c, 'separaciones', return_value=[s]):
            self.assertEqual(c.incidencias(n), [])



if __name__ == '__main__':
    unittest.main()
