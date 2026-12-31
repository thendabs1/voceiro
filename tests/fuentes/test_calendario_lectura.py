"""Publicación SQL real y atómica con los adaptadores culturales y deportivos."""
from copy import deepcopy
import json
import sqlite3
import unittest
from unittest.mock import patch

from agenda import espn_tenis, feb, kulturklik, madrid, nucleo_r2, presencia
from agenda.lectura import cambios, estado, preparar, planificar
from agenda.publicacion import proyectar, main
from agenda.transicion import ampliar
from test_agenda import construir, ficha
from test_calendario_publicacion import tenis, html_feb, AHORA
from test_calendario_cultura import muestra, LUEGO


def sin_comprobado(v):
    if isinstance(v, list):
        return [sin_comprobado(x) for x in v]
    if isinstance(v, dict):
        return {k: sin_comprobado(x) for k, x in v.items() if k != 'comprobado'}
    return v


class LecturaSQL(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        n = ampliar(construir([ficha()]))['nucleo']
        n = espn_tenis.importar(n, tenis(), 'wta', AHORA)
        cls.n = feb.importar(n, html_feb(), AHORA)
        cls.publica = proyectar(cls.n, ['cultura-galicia'], AHORA)
        cls.preparada = preparar(cls.publica)

    def setUp(self):
        self.db = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(self.db.close)
        self.db.execute('PRAGMA foreign_keys=ON')
        self.db.execute('CREATE TABLE agenda_esquema(id INTEGER PRIMARY KEY,version INTEGER,revision INTEGER)')
        self.db.execute('INSERT INTO agenda_esquema VALUES (1,5,12)')

    def publicar(self, preparada=None, revision=12, extra=(), previo=None):
        self.db.execute('BEGIN IMMEDIATE')
        try:
            for sql, args in [*planificar(preparada or self.preparada, revision, previo), *extra]:
                self.db.execute(sql, args)
            self.db.execute('COMMIT')
        except Exception:
            self.db.execute('ROLLBACK')
            raise

    def test_seleccion_publica_no_filtra_solo_tarjetas_y_conserva_ids(self):
        self.publicar()
        volcado = '\n'.join(self.db.iterdump())
        self.assertNotIn('espn-wta', volcado)
        self.assertNotRegex(volcado, r'\bfeb\b')  # Fuente o colección, no letras de un hash.
        tarjetas = [json.loads(f[0]) for f in self.db.execute('SELECT tarjeta_json FROM agenda_lectura_eventos')]
        self.assertEqual([t['id'] for t in tarjetas], [e['id'] for e in self.publica['eventos']])
        self.assertNotIn('observaciones', tarjetas[0])
        self.assertEqual(self.db.execute('SELECT revision FROM agenda_esquema').fetchone(), (12,))

    def test_detalle_deportes_conserva_parejas_resultados_y_objetivos(self):
        p = proyectar(self.n, list(self.n['fuentes']), AHORA)
        self.publicar(preparar(p))
        detalles = {i: json.loads(d) for i, d in self.db.execute('SELECT id,detalle_json FROM agenda_lectura_eventos')}
        for evento in p['eventos']:
            detalle = detalles[evento['id']]
            self.assertEqual(detalle['evento'], sin_comprobado(evento))
            self.assertEqual(set(detalle['entidades']), set(evento['objetivos']))
        self.assertTrue(any(d['evento']['resultado'] for d in detalles.values()))
        self.assertEqual(self.db.execute('PRAGMA foreign_key_check').fetchall(), [])

    def test_revision_antigua_no_crea_ni_modifica_la_lectura(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.publicar(revision=11)
        self.assertFalse(self.db.execute("SELECT name FROM sqlite_master WHERE name LIKE 'agenda_lectura_%'").fetchall())
        self.publicar()
        previo = '\n'.join(self.db.iterdump())
        with self.assertRaises(sqlite3.IntegrityError):
            self.publicar(revision=11)
        self.assertEqual('\n'.join(self.db.iterdump()), previo)

    def test_error_intermedio_revierte_y_publicacion_nueva_retira_lo_que_ya_no_es_publico(self):
        self.publicar()
        previo = '\n'.join(self.db.iterdump())
        with self.assertRaises(sqlite3.OperationalError):
            self.publicar(extra=[('INSERT INTO tabla_inexistente VALUES (1)', ())])
        self.assertEqual('\n'.join(self.db.iterdump()), previo)
        vacia = proyectar(self.n, [], AHORA)
        self.publicar(preparar(vacia))
        for tabla in ('eventos', 'entidades', 'facetas', 'tramos', 'activos', 'chips'):
            self.assertEqual(self.db.execute(f'SELECT count(*) FROM agenda_lectura_{tabla}').fetchone()[0], 0)

    def test_no_se_publica_revision_sin_seleccion_explicita(self):
        with self.assertRaises(Exception):
            preparar(proyectar(self.n))
        original = deepcopy(self.preparada)
        planificar(self.preparada, 12)
        self.assertEqual(original, self.preparada)

    def test_cli_publica_sql_con_revision_cargada_y_fuentes_explicitas(self):
        with patch('agenda.turso.Almacen') as almacen:
            remoto = almacen.return_value
            remoto.cargar.return_value = {'nucleo': self.n}
            remoto.revision = 12
            # Sin lectura previa: una consulta del estado y un reemplazo completo.
            remoto.cliente.transaccion.side_effect = lambda pasos, escritura=True: None if escritura else [{'rows': []}]
            main(['--turso', '--fuentes', 'cultura-galicia', '--lectura-sql'])
            escrituras = [c for c in remoto.cliente.transaccion.call_args_list if c.kwargs.get('escritura', True)]
            self.assertEqual(len(escrituras), 1)
            pasos = escrituras[0].args[0]
            for sql, args in pasos:
                self.db.execute(sql, args)
            self.assertEqual(self.db.execute('SELECT origen_revision FROM agenda_lectura_control').fetchone(), (12,))

    def test_cli_publica_las_estadisticas_despues_de_la_agenda_y_solo_con_lectura_sql(self):
        for sql, pasos in ((['--lectura-sql'], ['agenda', 'estadisticas']), ([], ['agenda'])):
            hechos = []
            with patch('agenda.turso.Almacen') as almacen, \
                    patch('agenda.publicacion.subir', lambda datos: hechos.append('agenda')), \
                    patch('agenda.estadisticas.publicar', lambda preparada: hechos.append('estadisticas')):
                remoto = almacen.return_value
                remoto.cargar.return_value = {'nucleo': self.n}
                remoto.revision = 12
                remoto.cliente.transaccion.side_effect = lambda p, escritura=True: None if escritura else [{'rows': []}]
                main(['--turso', '--fuentes', 'cultura-galicia', '--publicar', *sql])
            self.assertEqual(hechos, pasos)

    def tablas(self, db=None):
        db = db or self.db
        return {t: sorted(db.execute(f'SELECT * FROM agenda_lectura_{t}').fetchall())
                for t in ('control', 'eventos', 'facetas', 'tramos', 'activos', 'chips', 'entidades', 'huellas',
                          'disponibilidad')}

    def previo(self):
        return estado(lambda pasos: [self.db.execute(sql, args).fetchall() for sql, args in pasos])

    def completa(self, preparada):
        """Base nueva con la lectura entera, para comparar con la diferencial."""
        otra = LecturaSQL('test_detalle_deportes_conserva_parejas_resultados_y_objetivos')
        otra.setUp()
        otra.publicar(preparada)
        return otra.tablas()

    def con_otro_evento(self):
        p = deepcopy(self.preparada)
        e = p['eventos'][0]
        p['eventos'].append(['otro', *e[1:]])
        p['facetas'] += [['otro', *f[1:]] for f in p['facetas'] if f[0] == e[0]]
        p['tramos'] += [[*t[:3], 'otro'] for t in p['tramos'] if t[3] == e[0]]
        p['activos'] += [[*t[:3], 'otro'] for t in p['activos'] if t[3] == e[0]]
        p['entidades'].append(['participante:otra', 'participante', ' otra ', '{}'])
        return p

    def test_sin_cambios_la_publicacion_diferencial_solo_renueva_el_control(self):
        self.assertIsNone(self.previo())
        self.publicar()
        antes = self.tablas()
        pasos = planificar(self.preparada, 12, self.previo())
        tocadas = [sql for sql, _ in pasos if 'agenda_lectura_control' not in sql and not sql.lstrip().startswith('CREATE')]
        self.assertEqual(tocadas, [])
        self.publicar(previo=self.previo())
        self.assertEqual(self.tablas(), antes)

    def test_recoger_otra_vez_lo_mismo_no_reescribe_nada(self):
        # «Comprobado» avanza en cada pasada, también en el origen de las resoluciones de recintos.
        def recoger(n, ahora):
            for modulo in (madrid, kulturklik):
                n = modulo.importar(n, muestra(modulo.__name__.rsplit('.', 1)[-1]), ahora)
            return n
        primera = recoger(None, AHORA)
        segunda = recoger(primera, LUEGO)
        fuentes = sorted(primera['fuentes'])
        self.publicar(preparar(proyectar(primera, fuentes, AHORA)))
        pasos = planificar(preparar(proyectar(segunda, fuentes, LUEGO)), 12, self.previo())
        # Un día después, lo que ya pasó deja de estar disponible: cambia solo esa tabla.
        tocadas = [sql for sql, _ in pasos if not any(t in sql for t in ('agenda_lectura_control', 'agenda_lectura_disponibilidad'))
                   and not sql.lstrip().startswith('CREATE')]
        self.assertEqual(tocadas, [])

    def test_ausencia_cultural_retira_tarjeta_detalle_facetas_y_tramos_y_reaparece(self):
        filas = muestra('madrid')
        n = madrid.importar(None, filas, AHORA)
        ids = [str(f['ID-EVENTO']) for f in filas]
        n = presencia.registrar(n, 'madrid', ids, AHORA, madrid.URL)
        preparada = preparar(proyectar(n, ['madrid'], AHORA))
        self.publicar(preparada)
        # Una comprobación idéntica no cambia las huellas de lectura.
        repetida = presencia.registrar(n, 'madrid', ids, LUEGO, madrid.URL)
        pasos = planificar(preparar(proyectar(repetida, ['madrid'], AHORA)), 12, self.previo())
        self.assertFalse(any(sql.startswith(('INSERT INTO agenda_lectura_eventos',
                                             'DELETE FROM agenda_lectura_')) for sql, _ in pasos))
        n = presencia.registrar(repetida, 'madrid', [], LUEGO, madrid.URL, aceptar_caida=True)
        self.publicar(preparar(proyectar(n, ['madrid'], AHORA)), previo=self.previo())
        for tabla in ('eventos', 'facetas', 'tramos', 'activos', 'chips'):
            self.assertEqual(self.db.execute(f'SELECT count(*) FROM agenda_lectura_{tabla}').fetchone()[0], 0)
        self.assertFalse(self.db.execute("SELECT id FROM agenda_lectura_entidades WHERE tipo='evento'").fetchall())
        n = presencia.registrar(n, 'madrid', ids, '2026-10-28T12:00:00Z', madrid.URL)
        self.publicar(preparar(proyectar(n, ['madrid'], AHORA)), previo=self.previo())
        self.assertEqual(self.tablas(), self.completa(preparada))

    def test_cambios_y_retiradas_dejan_la_misma_lectura_que_un_reemplazo_completo(self):
        ampliada = self.con_otro_evento()
        self.publicar(ampliada)
        cambiada = deepcopy(ampliada)
        cambiada['eventos'][0][1] += 'cambio '
        pasos = planificar(cambiada, 12, self.previo())
        eventos = [args[0] for sql, args in pasos if sql.startswith('INSERT INTO agenda_lectura_eventos')]
        self.assertEqual(eventos, [cambiada['eventos'][0][0]])
        self.publicar(cambiada, previo=self.previo())
        self.assertEqual(self.tablas(), self.completa(cambiada))
        self.publicar(self.preparada, previo=self.previo())
        self.assertEqual(self.tablas(), self.completa(self.preparada))
        self.assertEqual(self.db.execute('PRAGMA foreign_key_check').fetchall(), [])

    def test_cambiar_solo_facetas_no_reescribe_fila_ni_tramos(self):
        self.publicar()
        cambiada = deepcopy(self.preparada)
        evento = cambiada['eventos'][0][0]
        cambiada['facetas'].append([evento, 'formato', 'concierto'])
        pasos = planificar(cambiada, 12, self.previo())
        sqls = [sql for sql, _ in pasos]
        self.assertFalse(any(s.startswith(('INSERT INTO agenda_lectura_eventos', 'INSERT INTO agenda_lectura_tramos',
                                           'DELETE FROM agenda_lectura_tramos')) for s in sqls))
        self.assertIn('DELETE FROM agenda_lectura_facetas WHERE evento=?', sqls)
        self.publicar(cambiada, previo=self.previo())
        self.assertEqual(self.tablas(), self.completa(cambiada))

    def test_disponibilidad_reescribe_solo_los_territorios_que_cambian_y_retira_los_vacios(self):
        self.publicar()
        disponibilidad = dict(self.preparada['disponibilidad'])
        self.assertIn('', disponibilidad)
        self.assertIn('circuitos', json.loads(disponibilidad['']))
        cambiada = deepcopy(self.preparada)
        sitios = [t for t, _ in cambiada['disponibilidad'] if t]
        cambiada['disponibilidad'] = [[t, '{"temas":{"x":1}}' if t == sitios[0] else d]
                                      for t, d in cambiada['disponibilidad'] if t != sitios[-1]]
        pasos = planificar(cambiada, 12, self.previo())
        tocadas = [(sql.split(' VALUES')[0].split(' WHERE')[0], args[0]) for sql, args in pasos
                   if 'agenda_lectura_disponibilidad' in sql and not sql.lstrip().startswith('CREATE')]
        self.assertEqual(tocadas, [('DELETE FROM agenda_lectura_disponibilidad', sitios[-1]),
                                   ('INSERT INTO agenda_lectura_disponibilidad', sitios[0])])
        self.publicar(cambiada, previo=self.previo())
        self.assertEqual(self.tablas(), self.completa(cambiada))

    def test_guardar_y_cargar_el_nucleo_no_reescribe_filas(self):
        # Las claves vuelven ordenadas: sin normalizar, cada alternancia entre una
        # pasada que importa y otra que solo carga reescribía casi toda la lectura.
        self.publicar()
        vuelta = nucleo_r2.unir(self.n, {f: json.loads(nucleo_r2._cuerpo(d)) for f, d in nucleo_r2.partir(self.n).items()})
        self.assertEqual(vuelta, self.n)
        cargada = preparar(proyectar(vuelta, ['cultura-galicia'], AHORA))
        self.assertNotEqual([e[3:] for e in cargada['eventos']], [e[3:] for e in self.preparada['eventos']])
        self.assertEqual(cambios(cargada, self.previo()), {})

    def test_una_lista_reordenada_si_es_un_cambio_de_fila(self):
        self.publicar()
        cambiada = deepcopy(self.preparada)
        e = cambiada['eventos'][0]
        tarjeta = json.loads(e[3])
        tarjeta['fuentes'] = ['otra', *tarjeta['fuentes']]
        e[3] = json.dumps(tarjeta)
        self.assertEqual(cambios(cambiada, self.previo()), {('evento', e[0]): {'fila'}})

    def test_huellas_de_un_solo_hash_siguen_valiendo(self):
        # Lectura publicada antes de separar componentes: sin cambios no se reescriben
        # fila, facetas ni tramos; solo se añaden los chips (no existían entonces).
        from agenda.lectura import _huella
        self.publicar()
        facetas = {e[0]: sorted(f for f in self.preparada['facetas'] if f[0] == e[0]) for e in self.preparada['eventos']}
        tramos = {e[0]: sorted(t for t in self.preparada['tramos'] if t[3] == e[0]) for e in self.preparada['eventos']}
        for e in self.preparada['eventos']:
            self.db.execute("UPDATE agenda_lectura_huellas SET huella=? WHERE tipo='evento' AND id=?",
                            (_huella([e, facetas[e[0]], tramos[e[0]]]), e[0]))
        pasos = planificar(self.preparada, 12, self.previo())
        self.assertEqual({sql.split(' VALUES')[0].split(' WHERE')[0] for sql, _ in pasos if 'agenda_lectura_control' not in sql
                          and not sql.lstrip().startswith('CREATE')},
                         {'DELETE FROM agenda_lectura_chips', 'INSERT INTO agenda_lectura_chips', 'INSERT INTO agenda_lectura_huellas',
                          'DELETE FROM agenda_lectura_activos', 'INSERT INTO agenda_lectura_activos'})
        cambiada = deepcopy(self.preparada)
        cambiada['eventos'][0][1] += 'cambio '
        self.publicar(cambiada, previo=self.previo())
        self.assertEqual(self.tablas()['eventos'], self.completa(cambiada)['eventos'])
        self.assertTrue(self.db.execute("SELECT huella FROM agenda_lectura_huellas WHERE id=?",
                                        (cambiada['eventos'][0][0],)).fetchone()[0].startswith('{'))

    def test_lectura_previa_desfasada_no_modifica_nada(self):
        self.publicar()
        previo = self.previo()
        self.publicar(self.con_otro_evento(), previo=previo)
        antes = self.tablas()
        with self.assertRaises(sqlite3.IntegrityError):
            self.publicar(self.preparada, previo=previo)
        self.assertEqual(self.tablas(), antes)


    def test_republicar_lectura_vieja_anade_indice_y_activos_y_no_reescribe_lo_que_no_cambia(self):
        vieja = deepcopy(self.preparada)
        vieja.pop('proyeccion_calendario')
        vieja.pop('activos')
        vieja.pop('lectura_disponibilidad')
        vieja.pop('disponibilidad')
        self.publicar(vieja)
        self.db.execute('DROP TABLE agenda_lectura_activos')
        self.db.execute('DROP TABLE agenda_lectura_disponibilidad')
        self.db.execute('DROP INDEX agenda_lectura_chips_orden')
        for tipo, i, h in self.db.execute('SELECT tipo,id,huella FROM agenda_lectura_huellas').fetchall():
            if tipo == 'evento':
                componentes = json.loads(h)
                componentes.pop('activos')
                self.db.execute('UPDATE agenda_lectura_huellas SET huella=? WHERE tipo=? AND id=?',
                                (json.dumps(componentes), tipo, i))
        previo = self.previo()
        self.publicar(previo=previo)
        self.assertEqual(self.tablas(), self.completa(self.preparada))
        self.assertTrue(self.db.execute("SELECT name FROM sqlite_master WHERE name='agenda_lectura_chips_orden'").fetchone())
        meta, = self.db.execute('SELECT datos_json FROM agenda_lectura_control').fetchone()
        self.assertEqual(json.loads(meta)['proyeccion_calendario'], 2)
        self.assertEqual(json.loads(meta)['lectura_disponibilidad'], 1)
        self.assertNotIn('disponibilidad', json.loads(meta))
        # La siguiente publicación idéntica vuelve a ser solo control y DDL aditivo.
        pasos = planificar(self.preparada, 12, self.previo())
        self.assertFalse(any(sql.startswith(('DELETE', 'INSERT INTO agenda_lectura_activos')) for sql, _ in pasos))

    def test_un_error_al_republicar_revierte_tambien_la_marca_y_el_indice(self):
        self.publicar()
        self.db.execute('DROP INDEX agenda_lectura_chips_orden')
        antes = self.tablas()
        with self.assertRaises(sqlite3.OperationalError):
            self.publicar(previo=self.previo(), extra=[('SELECT * FROM inexistente', ())])
        self.assertEqual(self.tablas(), antes)
        self.assertFalse(self.db.execute("SELECT name FROM sqlite_master WHERE name='agenda_lectura_chips_orden'").fetchall())
