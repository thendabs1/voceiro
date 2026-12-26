"""Control durable, presupuestos y confirmación atómica con SQLite y Hrana."""

from copy import deepcopy
import io
import sqlite3
import tempfile
from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch

from agenda import almacen, cadencias, deportes, operacion, proveedores, temporadas
from agenda.control import ConflictoControl, PresupuestoAgotado, Repositorio
from agenda.transicion import ampliar
from agenda.turso import Almacen, ConflictoCalendario
from turso_http import ErrorTurso
from test_adaptadores_deportivos import muestra
from test_agenda import construir, ficha
from test_calendario_turso import Servidor


AHORA = '2026-11-01T12:00:00Z'
DESPUES = '2026-11-01T13:00:00Z'
UNIDAD = '2026-11-01'


class ContratoControl:
    def test_relojes_persisten_sin_avanzar_revision_ni_alterar_calendario(self):
        revision = self.revision()
        calendario = self.repo.cargar_calendario()
        for grupo in cadencias.RELOJES:
            with self.subTest(grupo=grupo):
                self.assertIsNone(self.repo.reloj(grupo))
                self.assertTrue(self.repo.reloj_vencido(grupo, AHORA))
                self.repo.anotar_reloj(grupo, AHORA)
                reloj = self.repo.reloj(grupo)
                self.assertEqual(reloj, {'ultima': temporadas.marca(AHORA),
                    'proxima_revision': temporadas.despues(AHORA, hours=21)})
                self.assertFalse(self.repo.reloj_vencido(grupo, DESPUES))
                self.assertFalse(self.repo.reloj_vencido(grupo, '2026-11-02T08:59:59Z'))
                self.assertTrue(self.repo.reloj_vencido(grupo, '2026-11-02T09:00:00Z'))
                self.assertEqual(self.otro_repositorio().reloj(grupo), reloj)
        self.assertEqual(self.revision(), revision)
        self.assertEqual(self.repo.cargar_calendario(), calendario)
        self.repo.escribir([], calendario)
        self.assertEqual(self.repo.reloj('madrid'), reloj)
        # Un segundo éxito retrasado no desplaza el siguiente tick diario.
        self.repo.anotar_reloj('madrid', '2026-11-02T12:20:00Z')
        self.assertTrue(self.repo.reloj_vencido('madrid', '2026-11-03T12:00:00Z'))

    def test_reloj_desconocido_rechazado_sin_escrituras(self):
        revision = self.revision()
        for accion in (lambda: self.repo.reloj('desconocido'),
                       lambda: self.repo.reloj_vencido('desconocido', AHORA),
                       lambda: self.repo.anotar_reloj('desconocido', AHORA)):
            with self.assertRaisesRegex(ValueError, 'Grupo de reloj desconocido'):
                accion()
        self.assertEqual(self.revision(), revision)

    def test_atp_2027_no_consulta_en_noviembre_y_si_al_entrar_en_horizonte(self):
        t = temporadas.nueva('atp', '2027', AHORA, seleccion={'year': 2027})
        t['limites_proveedor'] = {'startDate': '2027-01-01T08:00Z'}
        t = self.repo.registrar(t)
        with patch.object(proveedores, 'recoger', side_effect=ValueError('respuesta simulada')) as recoger:
            r = operacion.ejecutar_temporada(self.repo, t, AHORA)
            self.assertEqual(r['estado'], 'omitida')
            recoger.assert_not_called()
            operacion.ejecutar_temporada(self.repo, t, '2026-12-19T12:00:00Z')
            recoger.assert_called_once()
            self.assertEqual(recoger.call_args.kwargs['fecha'], '2027-01-01')

    def test_carrera_reanudada_se_importa_y_un_recorte_a_la_vez_no(self):
        def cambiar(datos, quitar=(), carrera=None):
            for b in datos['broadcasts']:
                if (b.get('category') or {}).get('name') == 'Moto2' and b.get('shortname') == 'RAC' and carrera:
                    b.update(id=carrera, shortname='RAC2')
            datos['broadcasts'] = [b for b in datos['broadcasts'] if not (
                (b.get('category') or {}).get('name') == 'Moto2' and b.get('shortname') in quitar)]
            return datos
        t = self.repo.registrar(temporadas.nueva('moto2', '2026', AHORA, seleccion={'year': '2026'}))
        def pasada(pagina, ahora):
            # La API de MotoGP devuelve la lista de GP de la temporada.
            with patch.object(proveedores, 'recoger', return_value=([pagina], 'https://ejemplo.test')):
                return operacion.ejecutar_temporada(self.repo, self.repo.obtener(t['id']), ahora, forzar=True)
        self.assertEqual(pasada(muestra('moto2'), AHORA)['estado'], 'activa')
        # Una Q2 recortada no pasa por sustitución aunque llegue a la vez una RAC2.
        r = pasada(cambiar(muestra('moto2'), quitar={'Q2'}, carrera='rac2-a'), DESPUES)
        self.assertEqual(r['estado'], 'fallida')
        self.assertEqual([i['tipo'] for i in r['incidencias'] if i['tipo'] != 'programacion_pendiente'],
                         ['ausentes_en_respuesta'])
        r = pasada(cambiar(muestra('moto2'), carrera='rac2-a'), '2026-11-01T14:00:00Z')
        self.assertEqual(r['estado'], 'activa')
        self.assertEqual([i['tipo'] for i in r['incidencias']], ['sesiones_sustituidas'])
        self.assertEqual(pasada(cambiar(muestra('moto2'), carrera='rac2-a'), '2026-11-01T15:00:00Z')['incidencias'], [])

    def test_carrera_reanudada_en_dos_pasos_o_tras_un_retraso_no_bloquea(self):
        def pagina(tipos, estado='NOT-STARTED'):
            datos = muestra('moto2')
            rac = next(b for b in datos['broadcasts'] if (b.get('category') or {}).get('name') == 'Moto2'
                       and b.get('shortname') == 'RAC')
            datos['broadcasts'] = [b for b in datos['broadcasts'] if b is not rac] + [
                {**rac, 'shortname': x, 'id': rac['id'] if x == 'RAC' else x.lower() + '-a', 'status': estado}
                for x in tipos]
            return datos
        # RAC y RAC2 conviven y después cae RAC; RAC3 releva a las dos; una carrera
        # anterior no releva a la que falta, se hubiera retirado o no se hubiera visto
        # nunca; una RAC aplazada y sustituida no se espera.
        for pasos in ([(['RAC'], 'activa'), (['RAC', 'RAC2'], 'activa'), (['RAC2'], 'activa'),
                       (['RAC2'], 'limpia')],
                      [(['RAC', 'RAC2'], 'activa'), (['RAC3'], 'activa'), (['RAC3'], 'limpia')],
                      [(['RAC', 'RAC2'], 'activa'), (['RAC'], 'fallida')],
                      [(['RAC'], 'activa'), (['RAC2'], 'activa'), (['RAC'], 'fallida'), (['RAC2'], 'limpia')],
                      [(['RAC2'], 'activa'), (['RAC'], 'fallida'), (['RAC2'], 'limpia')],
                      [(['RAC'], 'DELAYED'), (['RAC2'], 'activa'), (['RAC2'], 'limpia')]):
            with self.subTest(pasos=pasos):
                self.setUp()
                t = self.repo.registrar(temporadas.nueva('moto2', '2026', AHORA, seleccion={'year': '2026'}))
                for i, (tipos, espera) in enumerate(pasos):
                    datos = pagina(tipos, espera if espera == 'DELAYED' else 'NOT-STARTED')
                    with patch.object(proveedores, 'recoger', return_value=([datos], 'https://ejemplo.test')):
                        r = operacion.ejecutar_temporada(self.repo, self.repo.obtener(t['id']),
                                                         f'2026-11-01T{12 + i}:00:00Z', forzar=True)
                    self.assertEqual(r['estado'] == 'fallida', espera == 'fallida')
                    if espera == 'limpia':
                        self.assertEqual(r['incidencias'], [])

    def test_cita_aplazada_no_relee_la_ventana_en_cada_tick(self):
        pagina = muestra('espn-nba')
        for evento in pagina['events']:
            evento['competitions'][0]['status']['type']['name'] = 'STATUS_POSTPONED'
        t = self.repo.registrar(temporadas.nueva('nba', '2027', AHORA, seleccion={'year': '2027'}))
        with patch.object(proveedores, 'recoger', return_value=(pagina, 'https://ejemplo.test')) as recoger:
            r = operacion.ejecutar_temporada(self.repo, t, AHORA)
            self.assertEqual(recoger.call_count, 14)
            t = self.repo.obtener(t['id'])
            self.assertTrue(any(i['tipo'] == 'programacion_pendiente' for i in t['incidencias']))
            self.assertGreater(temporadas.momento(t['proxima_revision']), temporadas.momento(AHORA))
            self.assertTrue(all(c['completa'] for c in self.repo.cobertura(t['id'])))
            r = operacion.ejecutar_temporada(self.repo, t, '2026-11-01T18:00:00Z')
            self.assertEqual(r['motivo'], 'aún no vence')
            self.assertEqual(recoger.call_count, 14)

    def test_incidencia_real_sigue_invalidando_la_cobertura(self):
        pagina = muestra('espn-nba')
        t = self.repo.registrar(temporadas.nueva('nba', '2027', AHORA, seleccion={'year': '2027'}))
        with patch.object(proveedores, 'recoger', return_value=(pagina, 'https://ejemplo.test')), \
                patch.object(operacion, '_incidencias', return_value=[{'tipo': 'programa_incompleto'}]):
            operacion.ejecutar_temporada(self.repo, t, AHORA)
        self.assertFalse(any(c['completa'] for c in self.repo.cobertura(t['id'])))

    def test_sonda_tras_enddate_recoge_la_ampliacion_del_proveedor(self):
        t = temporadas.nueva('atp', '2026', '2026-01-01T00:00:00Z', seleccion={'year': '2026'})
        t['limites_proveedor'] = {'startDate': '2026-01-01T08:00Z', 'endDate': '2026-10-28T07:59Z'}
        t = self.repo.registrar(t)
        pagina = muestra('espn-atp')  # Publica endDate ampliado a enero de 2027.
        with patch.object(proveedores, 'recoger', return_value=(pagina, 'https://ejemplo.test')) as recoger:
            r = operacion.ejecutar_temporada(self.repo, t, AHORA)
        self.assertEqual(recoger.call_args.kwargs['fecha'], '2026-10-27')
        self.assertEqual(r['estado'], 'activa')
        guardada = self.repo.obtener(t['id'])
        self.assertGreater(guardada['limites_proveedor']['endDate'], '2026-12-31')
        self.assertTrue(temporadas.plan_fechas(guardada, AHORA, self.repo.cobertura(t['id'])))

    def revision(self):
        return self.repo.consultar('SELECT revision FROM agenda_esquema WHERE id=1')[0][0]

    def nueva(self, referencia='2026-27', **kwargs):
        return self.repo.registrar(temporadas.nueva('primera', referencia, AHORA, **kwargs))

    def comenzar(self, t=None, ahora=AHORA, **kwargs):
        return self.repo.comenzar(t or self.nueva(), ahora, [UNIDAD], **kwargs)

    def reservar(self, t, p, ahora=AHORA):
        self.repo.reservar(t, p, 'https://calendario.test/agenda?dia=' + UNIDAD, ahora)

    def datos(self):
        calendario = self.repo.cargar_calendario()
        calendario['nucleo'] = deportes.importar(calendario['nucleo'], 'espn-primera',
            muestra('espn-primera'), AHORA)
        evento = next(e['id'] for e in calendario['nucleo']['entidades'].values()
                      if e['tipo'] == 'evento' and e['clase'] == 'encuentro')
        return calendario, evento

    def confirmar(self, t, p, calendario=None, evento=None, ahora=AHORA):
        nuevo = temporadas.exitosa(t, ahora, {})
        cobertura = {'unidad': UNIDAD, 'recurso': 'agenda', 'proveedor': p['proveedor'],
                     'comprobado': temporadas.marca(ahora), 'completa': True}
        eventos = [] if evento is None else [{'evento': evento, 'unidad': UNIDAD,
                  'comprobado': temporadas.marca(ahora)}]
        return self.repo.confirmar(t, p, nuevo, calendario, [cobertura], eventos, ahora)

    def test_inicializacion_aditiva_y_control_no_cambian_revision_del_nucleo(self):
        revision = self.revision()
        self.repo.inicializar()
        t, p = self.comenzar()
        self.reservar(t, p)
        self.repo.recibida(p, 503, {}, 123)
        t = self.repo.fallar(t, p, AHORA, 'Servicio temporalmente no disponible')
        self.assertEqual(self.revision(), revision)
        self.assertEqual(self.repo.cargar_calendario(), self.base)
        self.assertEqual(self.repo.obtener(t['id']), t)
        self.assertEqual(self.repo.cobertura(t['id']), [])
        self.assertEqual(self.repo.eventos(t['id']), [])
        self.assertEqual(self.repo.pasadas(t['id'])[0]['estado'], 'fallida')
        self.assertEqual(self.repo.consumo(), [
            {'proveedor': 'espn', 'periodo': '2026-11-01', 'peticiones': 1}])

    def test_confirma_citas_pasada_cobertura_y_eventos_en_un_estado(self):
        t, p = self.comenzar()
        self.reservar(t, p)
        self.repo.recibida(p, 200, {'etag': 'muestra'}, 500)
        calendario, evento = self.datos()
        revision = self.revision()
        t = self.confirmar(t, p, calendario, evento)
        self.assertEqual(self.revision(), revision + 1)
        self.assertEqual(self.repo.cargar_calendario(), calendario)
        self.assertEqual(self.repo.obtener(t['id']), t)
        self.assertEqual(self.repo.pasadas(t['id'])[0]['estado'], 'completa')
        cobertura = self.repo.cobertura(t['id'])
        self.assertEqual([(c['unidad'], c['proveedor']) for c in cobertura], [(UNIDAD, t['principal'])])
        self.assertEqual([e['evento'] for e in self.repo.eventos(t['id'])], [evento])
        self.assertEqual(self.repo.consultar('PRAGMA foreign_key_check'), [])

    def test_confirmacion_sin_cambios_de_datos_conserva_revision_publica(self):
        t, p = self.comenzar()
        self.reservar(t, p)
        self.repo.recibida(p, 200, {}, 500)
        calendario = self.repo.cargar_calendario()
        revision = self.revision()
        t = self.confirmar(t, p, calendario)
        self.assertEqual(self.revision(), revision)
        self.assertEqual(self.repo.obtener(t['id'])['ultima_valida'], temporadas.marca(AHORA))
        self.assertTrue(self.repo.cobertura(t['id'])[0]['completa'])

    def test_fallo_sql_revierte_datos_y_confirmacion_pero_conserva_reserva(self):
        t, p = self.comenzar()
        self.reservar(t, p)
        self.repo.recibida(p, 200, {}, 500)
        calendario, evento = self.datos()
        revision = self.revision()
        self.repo.escribir([("CREATE TRIGGER fallo_documento BEFORE INSERT ON agenda_documentos "
            "BEGIN SELECT RAISE(ABORT,'fallo simulado de escritura'); END", ())])
        with self.assertRaises((sqlite3.IntegrityError, ErrorTurso)):
            self.confirmar(t, p, calendario, evento)
        self.assertEqual(self.revision(), revision)
        self.assertEqual(self.repo.cargar_calendario(), self.base)
        self.assertEqual(self.repo.obtener(t['id']), t)
        self.assertEqual(self.repo.cobertura(t['id']), [])
        self.assertEqual(self.repo.eventos(t['id']), [])
        self.assertEqual(self.repo.pasadas(t['id'])[0]['estado'], 'en_curso')
        self.assertEqual(self.repo.consumo()[0]['peticiones'], 1)
        self.repo.escribir([('DROP TRIGGER fallo_documento', ())])
        self.repo.fallar(t, p, AHORA, 'No se confirmaron las citas')
        self.assertEqual(self.repo.pasadas(t['id'])[0]['estado'], 'fallida')

    def test_citas_concurrentes_no_se_pisan_y_no_se_confirma_cobertura_obsoleta(self):
        t, p = self.comenzar()
        self.reservar(t, p)
        self.repo.recibida(p, 200, {}, 500)
        calendario, evento = self.datos()
        otro = self.otro_repositorio()
        simultaneo = otro.cargar_calendario()
        simultaneo['nucleo'] = deportes.importar(simultaneo['nucleo'], 'espn-nba', muestra('espn-nba'), AHORA)
        otro.escribir([], calendario=simultaneo)
        with self.assertRaises((sqlite3.IntegrityError, ErrorTurso, ConflictoCalendario)):
            self.confirmar(t, p, calendario, evento)
        self.assertEqual(self.repo.cargar_calendario(), simultaneo)
        self.assertEqual(self.repo.cobertura(t['id']), [])
        self.assertEqual(self.repo.eventos(t['id']), [])
        self.assertEqual(self.repo.pasadas(t['id'])[0]['estado'], 'en_curso')

    def test_otra_ejecucion_no_inicia_ni_confirma_sobre_temporada_obsoleta(self):
        inicial = self.nueva()
        otro = self.otro_repositorio()
        antiguo = otro.obtener(inicial['id'])
        t, p = self.comenzar(inicial)
        with self.assertRaises(ConflictoControl):
            otro.comenzar(antiguo, AHORA, [UNIDAD])
        with self.assertRaises(ConflictoControl):
            otro.comenzar(otro.obtener(inicial['id']), AHORA, [UNIDAD])
        self.assertEqual(len(self.repo.pasadas(t['id'])), 1)
        self.assertEqual(self.repo.consumo(), [])

    def test_pasada_interrumpida_se_recupera_sin_permitir_confirmacion_tardia(self):
        t, p = self.comenzar()
        self.reservar(t, p)
        antiguo = deepcopy(p)
        t2, p2 = self.repo.comenzar(t, '2026-11-01T12:16:00Z', [UNIDAD])
        pasadas = {x['id']: x for x in self.repo.pasadas(t['id'])}
        self.assertEqual(pasadas[p['id']]['estado'], 'interrumpida')
        self.assertEqual(pasadas[p2['id']]['estado'], 'en_curso')
        with self.assertRaises(PresupuestoAgotado):
            self.repo.reservar(t, antiguo, 'https://calendario.test/tardia', DESPUES)
        self.assertEqual(self.repo.obtener(t['id']), t2)
        self.assertEqual(self.repo.consumo()[0]['peticiones'], 1)
        self.assertEqual(self.repo.cobertura(t['id']), [])

    def test_presupuesto_diario_sobrevive_reapertura_y_se_comparte_entre_temporadas(self):
        cupo = patch.dict(temporadas.CUPOS_DIA, espn=1)
        cupo.start()
        self.addCleanup(cupo.stop)
        politica = {'max_peticiones_pasada': 1}
        t, p = self.comenzar(self.nueva(politica=politica))
        self.reservar(t, p)
        self.repo.recibida(p, 503, {}, 10)
        self.repo.fallar(t, p, AHORA, 'Servicio caído')
        otro = self.otro_repositorio()
        siguiente = otro.registrar(temporadas.nueva('primera', '2027-28', AHORA, politica=politica))
        siguiente, intento = otro.comenzar(siguiente, DESPUES, [UNIDAD])
        with self.assertRaises(PresupuestoAgotado):
            otro.reservar(siguiente, intento, 'https://calendario.test/otra-temporada', DESPUES)
        self.assertEqual(otro.consumo(), [
            {'proveedor': 'espn', 'periodo': '2026-11-01', 'peticiones': 1}])
        self.assertEqual(otro.pasadas(siguiente['id'])[0]['peticiones'], [])
        otro.fallar(siguiente, intento, DESPUES, 'Presupuesto diario consumido')
        nuevo_dia = '2026-11-02T01:00:00Z'
        siguiente, intento = otro.comenzar(otro.obtener(siguiente['id']), nuevo_dia, ['2026-11-02'])
        otro.reservar(siguiente, intento, 'https://calendario.test/nuevo-dia', nuevo_dia)
        self.assertEqual([c['peticiones'] for c in otro.consumo()], [1, 1])

    def test_el_cupo_de_espn_manda_sobre_el_que_guarda_cada_temporada(self):
        t = self.nueva(politica={'max_peticiones_dia': 64})
        self.assertEqual(self.repo.restantes(t, 'espn-primera', AHORA), temporadas.CUPOS_DIA['espn'])
        self.assertEqual(self.repo.restantes(t, 'feb-endesa', AHORA), 64)
        with patch.dict(temporadas.CUPOS_DIA, espn=65):
            t, p = self.comenzar(t)
            self.repo.escribir([("INSERT INTO agenda_control_consumo VALUES ('espn','2026-11-01',64,'{}')", ())])
            self.repo.reservar(t, p, 'https://calendario.test/65', AHORA)
            with self.assertRaises(PresupuestoAgotado):
                self.repo.reservar(t, p, 'https://calendario.test/66', AHORA)

    def test_reserva_duplicada_no_sobrescribe_registro_ni_supera_limite_de_pasada(self):
        t, p = self.comenzar(self.nueva(politica={'max_peticiones_pasada': 1}))
        copia = deepcopy(p)
        self.reservar(t, p)
        with self.assertRaises((PresupuestoAgotado, ConflictoControl)):
            self.repo.reservar(t, copia, 'https://calendario.test/segunda', AHORA)
        pasada = self.repo.pasadas(t['id'])[0]
        self.assertEqual(len(pasada['peticiones']), 1)
        self.assertEqual(pasada['peticiones'][0]['url'], p['peticiones'][0]['url'])
        self.assertEqual(self.repo.consumo()[0]['peticiones'], 1)

    def test_429_persiste_enfriamiento_y_no_avanza_cobertura(self):
        t, p = self.comenzar()
        self.reservar(t, p)
        self.repo.recibida(p, 429, {'retry-after': '7200'}, 100)
        t = self.repo.fallar(t, p, AHORA, 'Cuota temporal')
        otro = self.otro_repositorio()
        guardada = otro.obtener(t['id'])
        self.assertEqual(guardada, t)
        self.assertEqual(temporadas.momento(guardada['proxima_revision']),
                         temporadas.momento('2026-11-01T14:00:00Z'))
        self.assertFalse(temporadas.vencida(guardada, DESPUES))
        self.assertEqual(otro.cobertura(t['id']), [])

    def test_pendientes_son_lo_fallido_que_espera_su_reintento(self):
        # La vigilancia de pasada no da por recuperado lo que operacion solo omitió.
        t, p = self.comenzar()
        self.assertEqual(operacion.pendientes(self.repo), [])
        self.reservar(t, p)
        self.repo.recibida(p, 429, {'retry-after': '86400'}, 100)
        t = self.repo.fallar(t, p, AHORA, 'Cuota temporal')
        self.assertEqual(operacion.pendientes(self.repo), [t['coleccion'] + ' ' + t['referencia']])
        self.assertEqual(operacion.pendientes(self.repo, colecciones=['wrc']), [])
        d = self.repo.comenzar_descubrimiento('wrc', 'ocblacktop-wrc', AHORA)
        self.repo.terminar_descubrimiento(d, AHORA, error='respuesta vacía')
        self.assertEqual(operacion.pendientes(self.repo, colecciones=['wrc']), [])
        self.assertEqual(operacion.pendientes(self.repo, colecciones=['wrc'], descubrimiento=True),
                         ['descubrimiento wrc'])

    def test_descubrimiento_sin_candidata_no_deja_su_fallo_pendiente(self):
        # Un fallo antiguo cuyos años se registraron por otra vía no bloquea la vigilancia.
        d = self.repo.comenzar_descubrimiento('wrc', 'ocblacktop-wrc', AHORA)
        self.repo.terminar_descubrimiento(d, AHORA, error='Temporada WRC incompleta')
        self.assertEqual(operacion.pendientes(self.repo, descubrimiento=True), ['descubrimiento wrc'])
        hoy = temporadas.momento(AHORA).year
        for year in (str(hoy), str(hoy + 1)):
            self.repo.registrar(temporadas.nueva('wrc', year, AHORA, seleccion={'year': year}))
        # Un bloqueo (401/403) sigue pendiente aunque se fuerce: solo se reabre explícitamente.
        bloqueado = self.repo.descubrimiento('wrc')
        self.repo.guardar_descubrimiento('wrc', {**bloqueado, 'bloqueada': True})
        with patch.object(operacion.proveedores, 'recoger') as red:
            self.assertEqual(operacion.descubrir(self.repo, 'wrc', AHORA, forzar=True), (None, None))
            self.assertEqual(operacion.pendientes(self.repo, descubrimiento=True), ['descubrimiento wrc'])
            self.repo.guardar_descubrimiento('wrc', bloqueado)
            self.assertEqual(operacion.descubrir(self.repo, 'wrc', AHORA, forzar=True), (None, None))
        red.assert_not_called()
        self.assertEqual(operacion.pendientes(self.repo, descubrimiento=True), [])

    def test_temporada_cerrada_no_admite_pasadas_hasta_reabrirla(self):
        alcance = {'inicio': '2026-03-06', 'fin': '2026-12-06', 'evidencia': {'url': 'https://oficial.test'},
                   'fin_confirmado': True, 'cobertura_completa': True,
                   'fases_completas': True, 'programa_completo': True}
        t = temporadas.nueva('f1', '2026', AHORA)
        t = temporadas.exitosa(t, '2026-12-09T12:00:00Z', alcance)
        t = temporadas.exitosa(t, '2026-12-10T12:00:00Z', alcance)
        t = self.repo.registrar(t)
        with self.assertRaisesRegex(ValueError, 'cerrada'):
            self.repo.comenzar(t, '2026-12-11T12:00:00Z', ['temporada'])
        self.assertEqual(self.repo.pasadas(t['id']), [])
        self.assertEqual(self.repo.consumo(), [])
        nueva = temporadas.reabrir(t, '2026-12-11T12:00:00Z', 'Corrección oficial')
        nueva = self.repo.cambiar(t, nueva)
        nueva, p = self.repo.comenzar(nueva, '2026-12-11T12:00:00Z', ['temporada'])
        self.assertEqual(p['estado'], 'en_curso')
        self.assertEqual(nueva['historial'][-1]['accion'], 'reabrir')

    def test_cambiar_no_permite_escribir_otra_temporada_con_guardia_ajena(self):
        anterior = self.nueva()
        otra = self.nueva('2027-28')
        modificada = temporadas.reabrir(otra, AHORA, 'Corrección')
        with self.assertRaises(ValueError):
            self.repo.cambiar(anterior, modificada)
        self.assertEqual(self.repo.obtener(otra['id']), otra)

    def test_contraste_conserva_ultima_valida_principal_sin_publicar_cobertura(self):
        t = self.nueva(principal='primera-oficial')
        t, p = self.repo.comenzar(t, AHORA, [UNIDAD], proveedor='espn-primera', contraste=True)
        self.reservar(t, p)
        self.repo.recibida(p, 200, {}, 500)
        cobertura = {'unidad': UNIDAD, 'recurso': 'agenda', 'proveedor': 'espn-primera',
                     'comprobado': temporadas.marca(AHORA), 'completa': True}
        with self.assertRaisesRegex(ValueError, 'contraste'):
            self.repo.confirmar(t, p, t, None, [cobertura], [], AHORA)
        final = self.repo.confirmar(t, p, t, None, [], [], AHORA)
        self.assertEqual(final['ultima_valida'], t['ultima_valida'])
        self.assertEqual(final['estado'], t['estado'])
        self.assertEqual(self.repo.pasadas(t['id'])[0]['estado'], 'contraste')
        self.assertEqual(self.repo.cargar_calendario(), self.base)
        self.assertEqual(self.repo.cobertura(t['id']), [])
        self.assertEqual(temporadas.plan_fechas(final, AHORA, self.repo.cobertura(t['id']), limite=1), [UNIDAD])

    def test_error_en_contraste_no_bloquea_principal_ni_cambia_su_cadencia(self):
        t = self.nueva(principal='primera-oficial')
        t, p = self.repo.comenzar(t, AHORA, [UNIDAD], proveedor='espn-primera', contraste=True)
        self.reservar(t, p)
        self.repo.recibida(p, 403, {}, 50)
        r = self.repo.fallar(t, p, AHORA, 'Fuente de contraste denegada')
        for campo in ('estado', 'bloqueada', 'ultima_valida', 'ultimo_intento', 'proxima_revision'):
            self.assertEqual(r[campo], t[campo])
        self.assertTrue(temporadas.vencida(r, AHORA))
        self.assertEqual(r['ultimo_contraste']['error'], 'Fuente de contraste denegada')
        self.assertEqual(self.repo.pasadas(t['id'])[0]['estado'], 'fallida')

    def test_descubrimiento_fallido_se_reintenta_pronto_y_el_exito_espera_una_semana(self):
        def pasada(ahora, error=None):
            p = self.repo.comenzar_descubrimiento('wrc', 'ocblacktop-wrc', ahora)
            return self.repo.terminar_descubrimiento(p, ahora, error=error, referencia=None if error else '2026')
        d = pasada(AHORA, 'respuesta vacía')
        self.assertEqual((d['errores_consecutivos'], d['proxima_revision']), (1, '2026-11-01T12:30:00.000000+00:00'))
        d = pasada(DESPUES, 'respuesta vacía')
        self.assertEqual((d['errores_consecutivos'], d['proxima_revision']), (2, '2026-11-01T14:00:00.000000+00:00'))
        d = pasada(DESPUES)
        self.assertEqual((d['errores_consecutivos'], d['proxima_revision']), (0, '2026-11-08T13:00:00.000000+00:00'))
        self.assertEqual(self.repo.descubrimiento('wrc'), d)

    def test_temporada_siguiente_sin_publicar_no_es_fallo_y_espera_una_semana(self):
        with patch.object(operacion.proveedores, 'recoger', side_effect=ValueError('sin calendario')):
            self.assertEqual(operacion.descubrir(self.repo, 'wrc', AHORA)[1]['estado'], 'fallida')
            self.assertEqual(self.repo.descubrimiento('wrc')['proxima_revision'], '2026-11-01T12:30:00.000000+00:00')
            self.repo.registrar(temporadas.nueva('wrc', '2026', AHORA))
            t, r = operacion.descubrir(self.repo, 'wrc', AHORA, forzar=True)
        self.assertEqual((t, r['estado']), (None, 'omitida'))
        d = self.repo.descubrimiento('wrc')
        self.assertEqual((d['errores_consecutivos'], d['proxima_revision']), (0, '2026-11-08T12:00:00.000000+00:00'))

    def test_descubrimiento_por_fecha_no_pasa_del_ano_siguiente(self):
        # ATP (ESPN por fecha) creaba cada semana el año siguiente al último endDate guardado.
        def alta(referencia):
            t = temporadas.nueva('atp', referencia, AHORA, seleccion={'year': referencia})
            fin = str(int(referencia) + 1)
            self.repo.registrar({**t, 'limites_proveedor': {'startDate': referencia + '-01-01T08:00Z',
                                                           'endDate': fin + '-01-01T07:59Z'}})
        alta('2026')
        with patch.object(operacion.proveedores, 'recoger', side_effect=ValueError('sin calendario')) as recoger:
            operacion.descubrir(self.repo, 'atp', AHORA)
        self.assertEqual(recoger.call_args.kwargs['fecha'], '2027-01-02')
        alta('2027')
        with patch.object(operacion.proveedores, 'recoger') as recoger:
            self.assertEqual(operacion.descubrir(self.repo, 'atp', AHORA, forzar=True), (None, None))
        recoger.assert_not_called()
        self.assertEqual(self.repo.descubrimiento('atp')['errores_consecutivos'], 0)
        self.assertEqual([t['referencia'] for t in self.repo.temporadas('atp')], ['2026', '2027'])

    def test_reserva_incierta_en_el_descubrimiento_no_es_temporada_ausente(self):
        def recoger(*args, **kwargs):
            try:
                raise ErrorTurso('comprobar estado')
            except ErrorTurso as error:
                raise PresupuestoAgotado('no se envió la petición') from error
        for coleccion, error in (('wrc', recoger), ('f1', ConflictoControl('pasada sustituida'))):
            with self.subTest(coleccion), patch.object(operacion.proveedores, 'recoger', side_effect=error):
                with self.assertRaises((ErrorTurso, ConflictoControl)):
                    operacion.descubrir(self.repo, coleccion, AHORA)
                self.assertIsNone(self.repo.descubrimiento(coleccion))

    def test_confirmar_rechaza_unidad_o_proveedor_ajenos(self):
        t, p = self.comenzar()
        self.reservar(t, p)
        self.repo.recibida(p, 200, {}, 100)
        for unidad, proveedor in (('2027-01-01', p['proveedor']), (UNIDAD, 'otra-fuente')):
            with self.subTest(unidad=unidad, proveedor=proveedor):
                c = {'unidad': unidad, 'proveedor': proveedor, 'recurso': 'agenda',
                     'comprobado': temporadas.marca(AHORA), 'completa': True}
                with self.assertRaisesRegex(ValueError, 'selección'):
                    self.repo.confirmar(t, p, t, None, [c], [], AHORA)
        self.assertEqual(self.repo.cobertura(t['id']), [])
        self.assertEqual(self.repo.obtener(t['id']), t)


class ControlSQLite(ContratoControl, unittest.TestCase):
    def setUp(self):
        carpeta = tempfile.TemporaryDirectory()
        self.addCleanup(carpeta.cleanup)
        self.ruta = Path(carpeta.name) / 'calendario.sqlite'
        self.base = ampliar(construir([ficha()]))
        with almacen.abrir(self.ruta) as db:
            almacen.guardar(db, self.base)
        self.db = sqlite3.connect(self.ruta, isolation_level=None)
        self.addCleanup(self.db.close)
        self.db.execute('PRAGMA foreign_keys=ON')
        self.repo = Repositorio(db=self.db)
        self.repo.inicializar()

    def otro_repositorio(self):
        db = sqlite3.connect(self.ruta, isolation_level=None)
        self.addCleanup(db.close)
        db.execute('PRAGMA foreign_keys=ON')
        repo = Repositorio(db=db)
        repo.inicializar()
        return repo


class ControlTurso(ContratoControl, unittest.TestCase):
    def setUp(self):
        self.servidor = Servidor()
        self.addCleanup(self.servidor.db.close)
        self.servidor.db.execute('PRAGMA foreign_keys=ON')
        parche = patch('turso_http.urlopen', self.servidor.abrir)
        parche.start()
        self.addCleanup(parche.stop)
        remoto = Almacen('libsql://agenda.test', 'token-simulado')
        remoto.inicializar()
        remoto.cargar()
        self.base = ampliar(construir([ficha()]))
        remoto.guardar(self.base)
        self.repo = Repositorio(remoto=remoto)
        self.repo.inicializar()

    def otro_repositorio(self):
        remoto = Almacen('libsql://agenda.test', 'token-simulado')
        remoto.inicializar()
        repo = Repositorio(remoto=remoto)
        repo.inicializar()
        return repo

    def test_reserva_con_respuesta_perdida_no_se_reintenta(self):
        t, p = self.comenzar()
        peticiones = self.servidor.peticiones
        self.servidor.perder_respuesta = True
        with self.assertRaises((PresupuestoAgotado, ErrorTurso)):
            self.reservar(t, p)
        self.assertEqual(self.servidor.peticiones, peticiones + 1)
        self.servidor.perder_respuesta = False
        self.assertEqual(self.repo.consumo()[0]['peticiones'], 1)
        self.assertEqual(len(self.repo.pasadas(t['id'])[0]['peticiones']), 1)

    def test_commit_incierto_no_repite_y_recupera_citas_y_cobertura_juntas(self):
        t, p = self.comenzar()
        self.reservar(t, p)
        self.repo.recibida(p, 200, {}, 500)
        calendario, evento = self.datos()
        peticiones = self.servidor.peticiones
        self.servidor.perder_respuesta = True
        with self.assertRaisesRegex(ErrorTurso, 'comprobar estado'):
            self.confirmar(t, p, calendario, evento)
        self.assertEqual(self.servidor.peticiones, peticiones + 1)
        self.servidor.perder_respuesta = False
        recuperado = self.otro_repositorio()
        self.assertEqual(recuperado.cargar_calendario(), calendario)
        self.assertEqual(recuperado.pasadas(t['id'])[0]['estado'], 'completa')
        self.assertEqual([c['unidad'] for c in recuperado.cobertura(t['id'])], [UNIDAD])
        self.assertEqual([e['evento'] for e in recuperado.eventos(t['id'])], [evento])



class IncidenciasDeRespuesta(unittest.TestCase):
    def test_forzar_llega_al_descubrimiento_y_a_cada_temporada(self):
        repo = type('Repo', (), {'temporadas': lambda self, c=None: [{'id': 't', 'coleccion': 'wrc'}]})()
        with patch.object(operacion, 'descubrir', return_value=(None, None)) as descubrir, \
                patch.object(operacion, '_principal_actual', side_effect=lambda r, t, a: t), \
                patch.object(operacion, 'ejecutar_temporada', return_value={}) as revisar:
            operacion.ejecutar(repo, AHORA, colecciones=['wrc'], descubrimiento=True, forzar=True)
        self.assertTrue(descubrir.call_args.kwargs['forzar'])
        self.assertTrue(revisar.call_args.kwargs['forzar'])

    def test_programa_desaparecido_entero_cuenta_como_ausente(self):
        previa = [{'unidad': '2026', 'recurso': 'calendario', 'eventos': ['gp']},
                  {'unidad': '2026', 'recurso': 'programa:gp', 'eventos': ['s1', 's2']}]
        nuevas = [{'unidad': '2026', 'recurso': 'calendario', 'eventos': ['gp']}]
        recibidos = [{'evento': 'gp', 'conflicto': False, 'estado': 'programado', 'inicio': '2026-11-01'}]
        incidencias = operacion._incidencias(previa, nuevas, recibidos, ['2026'], '2026-10-27T00:00:00Z')
        self.assertEqual(incidencias, [{'tipo': 'ausentes_en_respuesta', 'unidad': '2026',
                                        'recurso': 'programa:gp', 'eventos': ['s1', 's2']}])
        # Una unidad que no se pidió en esta pasada no se compara.
        self.assertEqual(operacion._incidencias(previa, nuevas, recibidos, ['2027'], '2026-10-27T00:00:00Z'), [])

    def test_lo_ya_jugado_fuera_de_la_ventana_pedida_no_falta(self):
        # LaLiga pide las jornadas de los próximos 14 días con la temporada como
        # unidad: los partidos de la semana pasada ya no vuelven (2/11/2026).
        previa = [{'proveedor': 'laliga-primera', 'unidad': '2026', 'recurso': 'calendario',
                   'eventos': ['jugado', 'proximo', 'sin_fecha', 'otro']}]
        nuevas = [{'unidad': '2026', 'recurso': 'calendario', 'eventos': []}]
        guardados = {'jugado': {'inicio': '2026-10-25', 'fin': '2026-10-25'},
                     'proximo': {'inicio': '2026-11-08', 'fin': '2026-11-08'},
                     'sin_fecha': {'inicio': None, 'fin': None}}
        incidencias = operacion._incidencias(previa, nuevas, [], ['2026'], '2026-11-02T00:00:00Z',
                                             guardados=guardados, ventana=('2026-11-02', '2026-11-15'))
        self.assertEqual(incidencias, [{'tipo': 'ausentes_en_respuesta', 'unidad': '2026',
                                        'recurso': 'calendario', 'eventos': ['otro', 'proximo', 'sin_fecha']}])
        guardados['proximo'] = {'inicio': '2026-11-20', 'fin': '2026-11-20'}
        guardados['otro'] = {'inicio': '2026-10-31', 'fin': '2026-11-02'}
        incidencias = operacion._incidencias(previa, nuevas, [], ['2026'], '2026-11-02T00:00:00Z',
                                             guardados=guardados, ventana=('2026-11-02', '2026-11-15'))
        self.assertEqual(incidencias[0]['eventos'], ['otro', 'sin_fecha'])

    def test_un_calendario_entero_recortado_sigue_faltando(self):
        # F1 trae su calendario entero y solo los programas de la ventana: un GP
        # posterior que desaparece de la lista es un recorte, no algo no pedido.
        previa = [{'proveedor': 'formula1', 'unidad': '2026', 'recurso': 'calendario', 'eventos': ['abu', 'qatar']},
                  {'proveedor': 'formula1', 'unidad': '2026', 'recurso': 'programa:brasil', 'eventos': ['libres']}]
        nuevas = [{'proveedor': 'formula1', 'unidad': '2026', 'recurso': 'calendario', 'eventos': ['qatar']}]
        guardados = {'abu': {'inicio': '2026-12-06', 'fin': '2026-12-06'},
                     'qatar': {'inicio': '2026-11-29', 'fin': '2026-11-29'},
                     'libres': {'inicio': '2026-11-07', 'fin': '2026-11-07'}}
        incidencias = operacion._incidencias(previa, nuevas, [], ['2026'], '2026-11-10T00:00:00Z',
                                             guardados=guardados, ventana=('2026-11-10', '2026-11-23'))
        # El programa de Brasil ya pasó y no falta; el GP de Abu Dabi sí.
        self.assertEqual(incidencias, [{'tipo': 'ausentes_en_respuesta', 'unidad': '2026',
                                        'recurso': 'calendario', 'eventos': ['abu']}])
        for proveedor in ('formula2', 'formula3', 'motogp', 'moto2', 'moto3', 'ocblacktop-wrc'):
            self.assertFalse(proveedores.limitado_a_ventana(proveedor, 'calendario'))
            self.assertFalse(proveedores.limitado_a_ventana(proveedor, 'programa:gp'))

    def test_carrera_sustituida_no_es_respuesta_parcial(self):
        # Portugal 2026: la API cambió la RAC de Moto2 por RAC2, con otro ID, al
        # reanudar la carrera; la temporada quedó bloqueada desde el 22/11 (#362).
        previa = [{'proveedor': 'moto2', 'unidad': '2026', 'recurso': 'programa:gp', 'eventos': ['fp1', 'q2', 'rac']}]
        nuevas = [{'proveedor': 'moto2', 'unidad': '2026', 'recurso': 'programa:gp', 'eventos': ['fp1', 'q2', 'rac2']}]
        ahora = '2026-11-23T00:00:00Z'
        self.assertEqual(operacion._incidencias(previa, nuevas, [], ['2026'], ahora, sustituidas={'rac'}),
                         [{'tipo': 'sesiones_sustituidas', 'unidad': '2026', 'recurso': 'programa:gp', 'eventos': ['rac']}])
        # Solo lo que retiró la importación: sin eso, sigue faltando.
        self.assertEqual(operacion._incidencias(previa, nuevas, [], ['2026'], ahora)[0]['tipo'], 'ausentes_en_respuesta')
        # Otra ausencia en el mismo programa sigue rechazando la respuesta.
        recorte = [{**nuevas[0], 'eventos': ['fp1', 'rac2']}]
        self.assertEqual([(i['tipo'], i['eventos']) for i in
                          operacion._incidencias(previa, recorte, [], ['2026'], ahora, sustituidas={'rac'})],
                         [('sesiones_sustituidas', ['rac']), ('ausentes_en_respuesta', ['q2'])])
        # Solo donde la importación retira la carrera sustituida.
        self.assertEqual([p for p in ('motogp', 'moto2', 'moto3', 'formula1', 'formula2', 'espn-f1', 'laliga-primera')
                          if proveedores.sustituye_sesiones(p)], ['motogp', 'moto2', 'moto3'])


class SalidaDeOperacion(unittest.TestCase):
    def test_la_salida_fallida_nombra_lo_que_sigue_con_errores(self):
        # La vigilancia de `pasada` publica el texto de la salida: «1» no dice qué falló.
        fallida = {'temporada': 'x', 'coleccion': 'atp', 'referencia': '2027', 'estado': 'fallida',
                   'error': 'Respuesta parcial: faltan citas previamente acreditadas en la misma selección'}
        descubrimiento = {'coleccion': 'wrc', 'estado': 'fallida', 'error': 'HTTP Error 500'}
        with patch.object(operacion, 'abrir', return_value=MagicMock()), \
                patch.object(operacion, 'ejecutar', return_value=[{'estado': 'activa'}, fallida, descubrimiento]), \
                patch('sys.stdout', new_callable=io.StringIO):
            for pendientes, texto in (([], 'Con errores (2): atp 2027, wrc'),
                                      # Lo que espera su reintento no alterna con los enfriamientos.
                                      (['f2 2026', 'atp 2027', 'descubrimiento wrc'],
                                       'Con errores (3): atp 2027, descubrimiento wrc, f2 2026'),
                                      ([f'coleccion-{i:02} 2026' for i in range(60)], None)):
                with patch.object(operacion, 'pendientes', return_value=pendientes), \
                        self.assertRaises(SystemExit) as fin:
                    operacion.main(['--db', 'x.db', '--ejecutar', '--descubrir'])
                if texto:
                    self.assertEqual(str(fin.exception), texto)
                else:
                    self.assertLessEqual(len(str(fin.exception)), 600)
                    self.assertTrue(str(fin.exception).startswith('Con errores (60): coleccion-00 2026'))
                    self.assertRegex(str(fin.exception), r' y \d+ más$')
                self.assertTrue(fin.exception.code)


if __name__ == '__main__':
    unittest.main()
