"""Uniones sin duda de identidades guardadas, sede sin publicar e ID reutilizado por la fuente."""
from copy import deepcopy
import json
import unittest
from unittest.mock import patch

from agenda import almacen_nucleo, atletismo, atletismo_coincidencias as c, atletismo_conciliacion as conciliacion
from agenda import atletismo_revision as revision, nucleo, nucleo_r2, publicacion
from test_atletismo_coincidencias import AHORA, entrada

LUEGO = '2026-11-03T20:00:00+01:00'
REFLEJO = {'fuente': {'relacion': 'reflejo', 'evidencia': {
    'superficie': 'ficha', 'url': 'https://example.org/a', 'localizador': 'organizador', 'literal': 'RFEA'}}}
SUB16 = {'rfea': 'Campeonato de España de Short Track sub-16', 'fca': 'Campionat d’Espanya Sub16 ST',
         'fga': 'Campionato de España Sub16 Short Track 2027'}


def cita(fuente, identificador=None, sede='Antequera', **cambios):
    datos = {'nombre': SUB16.get(fuente), 'inicio': '2027-02-13', 'fin': '2027-02-14',
             'lugar': sede and {'nombre': sede}, 'metadatos': {} if fuente in ('rfea', 'wa') else deepcopy(REFLEJO),
             'url': atletismo.FUENTES[fuente][1] + '/' + (identificador or fuente)}
    return entrada(fuente, identificador or fuente, **{**datos, **cambios})


def guardar(*entradas, separadas=False):
    """Importa en orden; con `separadas`, cada una crea su identidad, como antes de la regla."""
    n = None
    for e in entradas:
        if separadas:
            with patch.object(c, 'decidir', return_value={'estado': 'nueva', 'candidatos': []}):
                n = atletismo.importar(n, e, AHORA)
        else:
            n = atletismo.importar(n, e, AHORA)
    return n


def destinos(n):
    return {(r['proveedor'], r['id_externo']): r['destino']['id'] for r in n['referencias'].values()
            if r['tipo_externo'] == 'competicion'}


class SedeSinPublicar(unittest.TestCase):
    def comparar(self, a, b):
        return c.comparar(*({**x['eventos'][0], 'fuente': x['fuente']} for x in (a, b)))

    def test_no_impide_unir_lo_que_coincide_en_lo_demas(self):
        for sede in ('A Designar', 'a designar', None):
            with self.subTest(sede=sede):
                r = self.comparar(cita('rfea', sede=sede), cita('fca', sede='Antequera (Màlaga)'))
                self.assertEqual((r['estado'], r['misma_sede'], r['motivos']), ('automatica', False, []))
                self.assertTrue(r['sede_pendiente'])
        self.assertNotIn('sede_pendiente', self.comparar(cita('rfea'), cita('fca')))

    def test_no_basta_si_algo_mas_difiere(self):
        base = cita('rfea', sede='A Designar')
        for otra in (cita('fca', inicio='2027-02-12'), cita('fca', nombre='Campionat d’Espanya Sub18 ST'),
                     cita('fca', nombre='Campionat d’Espanya de Clubs Sub16 ST')):
            r = self.comparar(base, otra)
            self.assertNotEqual(r['estado'], 'automatica')
            self.assertIn('sedes diferentes o incompletas', r['motivos'])

    def test_dos_paises_conocidos_se_contradicen_aunque_falte_la_ciudad(self):
        r = self.comparar(cita('wa', nombre='LVI Gran Premio de Cáceres de Cross', sede='TBC (ESP)'),
                          cita('rfea', nombre='LVI Gran Premio de Cáceres de Cross', sede='Lisboa (POR)'))
        self.assertEqual(r['estado'], 'revisar')

    def test_una_cita_local_sin_sede_sigue_en_revision(self):
        # Dos controles territoriales pueden llamarse igual el mismo día.
        nombre = 'Control Short Track 3 Xornada'
        for metadatos in ({}, {'fuente': {**REFLEJO['fuente'], 'relacion': 'propio'}}):
            r = self.comparar(cita('fga', nombre=nombre, sede=None, metadatos=metadatos),
                              cita('fca', nombre=nombre, sede='Sabadell', metadatos=metadatos))
            self.assertEqual((r['estado'], r['motivos']), ('revisar', ['sedes diferentes o incompletas']))

    def test_se_publica_la_sede_conocida(self):
        for orden in (('rfea', 'fca'), ('fca', 'rfea')):
            sedes = {'rfea': 'A Designar', 'fca': 'Antequera'}
            n = guardar(*(cita(f, sede=sedes[f]) for f in orden))
            e, = publicacion.proyectar(n)['eventos']
            self.assertEqual((e['lugar']['valor']['nombre'], e['lugar']['conflicto']), ('Antequera', False))
        # Tres fuentes: dos la escriben distinta y la primera guardada decía «A Designar».
        n = guardar(cita('rfea', sede='A Designar'), cita('fca', sede='Antequera (Màlaga)'), cita('fga'))
        e, = publicacion.proyectar(n)['eventos']
        self.assertIn('Antequera', e['lugar']['valor']['nombre'])
        self.assertTrue(e['lugar']['conflicto'])
        # Sin otra sede, se conserva lo que dice la fuente.
        e, = publicacion.proyectar(guardar(cita('rfea', sede='A Designar')))['eventos']
        self.assertEqual(e['lugar']['valor']['nombre'], 'A Designar')


class Uniones(unittest.TestCase):
    def trio(self):
        return guardar(cita('rfea', sede='A Designar'), cita('fca', sede='Antequera (Màlaga)'),
                       cita('fga', sede=None), separadas=True)

    def test_une_el_trio_y_el_almacen_lo_acepta(self):
        anterior = self.trio()
        self.assertEqual(len(set(destinos(anterior).values())), 3)
        self.assertEqual(len(c.incidencias(anterior)), 3)
        entrada_registro, = conciliacion.automaticas(anterior)
        # Conserva la identidad que ya tenía sede publicada.
        self.assertEqual(entrada_registro['conservar'], 'fca')
        n, informe = conciliacion.conciliar(anterior, [entrada_registro])
        self.assertEqual([x['estado'] for x in informe], ['conciliada'])
        self.assertEqual(set(destinos(n).values()), {destinos(anterior)['fca', 'fca']})
        self.assertEqual(c.incidencias(n), [])
        self.assertEqual(conciliacion.automaticas(n), [])
        self.assertTrue(almacen_nucleo.planificar(anterior, n))
        self.assertEqual(nucleo_r2.unir(n, nucleo_r2.partir(n)), n)
        e, = publicacion.proyectar(n)['eventos']
        self.assertEqual(e['lugar']['valor']['nombre'], 'Antequera (Màlaga)')

    def test_el_almacen_no_se_fia_de_la_marca(self):
        anterior = guardar(cita('rfea'), cita('fca', nombre='Campionat d’Espanya Sub16 ST per Clubs'), separadas=True)
        falsa = {'id': 'auto-x', 'referencias': {'fca': 'fca', 'rfea': 'rfea'}, 'conservar': 'rfea',
                 'automatica': {'version': c.VERSION},
                 'revision': {'fecha': '2026-12-27', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        n, _ = conciliacion.conciliar(anterior, [falsa])
        with self.assertRaisesRegex(ValueError, 'pendiente de revisión'):
            almacen_nucleo.planificar(anterior, n)

    def test_una_duda_deja_todo_el_grupo_en_revision(self):
        # FGA y FCA coinciden, pero RFEA solo se parece: el tercero se decide a mano.
        n = guardar(cita('fca'), cita('fga'), cita('rfea', nombre='Campeonato de España Joma Iberdrola Short Track sub-16'),
                    separadas=True)
        self.assertEqual(c.uniones(c.vigentes(n)), [])

    def test_dos_citas_de_una_fuente_no_se_unen_a_traves_de_otra(self):
        n = guardar(cita('rfea', 'a'), cita('rfea', 'b'), cita('fca'), separadas=True)
        self.assertEqual(c.uniones(c.vigentes(n)), [])

    def test_respeta_las_separaciones(self):
        n = guardar(cita('rfea'), cita('fca'), separadas=True)
        s = {'id': 's', 'referencia': {'fuente': 'rfea', 'id': 'rfea'}, 'contenida_en': [['fca', 'fca']],
             'revision': {'fecha': '2026-12-27', 'criterio': 'x', 'evidencias': ['https://example.org']}}
        self.assertEqual(len(c.uniones(c.vigentes(n))), 1)
        with patch.object(c, 'separaciones', return_value=[s]):
            self.assertEqual(c.uniones(c.vigentes(n)), [])

    def test_lo_que_exige_mover_sesiones_queda_en_revision_sin_fallar(self):
        con_sesion = cita('fca')
        con_sesion['eventos'][0]['programa'] = [{'id': 's', 'nombre': 'Final', 'tipo_sesion': 'final',
                                                 'inicio': '2027-02-13', 'fin': '2027-02-13'}]
        n = guardar(con_sesion, cita('rfea'), separadas=True)
        self.assertEqual(len(c.uniones(c.vigentes(n))), 1)
        self.assertEqual(conciliacion.automaticas(n), [])

    def test_la_pasada_las_aplica_tras_el_registro_y_una_vez(self):
        guardados = []

        class Remoto:
            nucleo = self.trio()

            def cargar(self):
                return {'version': 1, 'nucleo': deepcopy(Remoto.nucleo)}

            def guardar(self, calendario, **opciones):
                guardados.append(opciones)
                Remoto.nucleo = calendario['nucleo']

        with patch('agenda.turso.abrir', return_value=Remoto()):
            conciliacion.main(['--turso'])
            self.assertEqual(guardados, [])
            conciliacion.main(['--turso', '--registro', '--simular'])
            self.assertEqual(guardados, [])
            conciliacion.main(['--turso', '--registro'])
            conciliacion.main(['--turso', '--registro'])
        self.assertEqual(guardados, [{'solo_nucleo': True}])
        self.assertEqual(len(publicacion.proyectar(Remoto.nucleo)['eventos']), 1)


class IdReutilizado(unittest.TestCase):
    """FCA renumeró 89505 (Cursa de Parets) como 87352 y dio el 89505 a otra competición."""
    PARETS = {'nombre': '20a Cursa de Parets (5 i 10 Km)', 'inicio': '2026-11-22', 'fin': '2026-11-22',
              'url': atletismo.FUENTES['fca'][1] + '/parets', 'metadatos': {}}
    LLANCAMENTS = {'nombre': 'Campionat de Catalunya de Llançaments Llargs Màster', 'inicio': '2027-02-07',
                   'fin': '2027-02-07', 'url': atletismo.FUENTES['fca'][1] + '/llancaments', 'metadatos': {}}

    def renumerada(self):
        n = guardar(cita('fca', '89505', 'Parets del Vallès', **self.PARETS))
        nueva = cita('fca', '87352', 'Parets del Vallès', **self.PARETS)
        nueva['eventos'][0]['renumerada_de'] = '89505'
        n = atletismo.importar(n, nueva, LUEGO)
        return atletismo.registrar_ausencias(n, 'fca', [{'id': '89505', 'motivo': 'renumerada como 87352 (HTTP 400)',
            'url': self.PARETS['url'], 'comprobado': LUEGO, 'detalle': {'renumerada_como': '87352'}}])

    def comprobar(self, anterior, n):
        d = destinos(n)
        self.assertEqual(d['fca', '87352'], destinos(anterior)['fca', '87352'])
        self.assertNotEqual(d['fca', '89505'], d['fca', '87352'])
        vistos = {e['id']: (e['nombres']['und'], e['programacion']['valor']['cuando']['inicio']['fecha'],
                            e['lugar']['valor']['nombre']) for e in publicacion.proyectar(n)['eventos']}
        self.assertEqual(vistos, {
            d['fca', '87352']: (self.PARETS['nombre'], '2026-11-22', 'Parets del Vallès'),
            d['fca', '89505']: (self.LLANCAMENTS['nombre'], '2027-02-07', 'a designar')})
        self.assertEqual(c.incidencias(n), [])
        self.assertTrue(almacen_nucleo.planificar(anterior, n))
        self.assertEqual(nucleo_r2.unir(n, nucleo_r2.partir(n)), n)

    def test_da_identidad_nueva_a_la_otra_cita(self):
        anterior = self.renumerada()
        otra = cita('fca', '89505', 'a designar', **self.LLANCAMENTS)
        n = atletismo.importar(anterior, otra, '2026-12-09T10:00:00+00:00')
        self.comprobar(anterior, n)
        # Estable en las siguientes lecturas.
        otra_vez = atletismo.importar(n, otra, '2026-12-10T10:00:00+00:00')
        self.assertEqual(destinos(otra_vez), destinos(n))

    def test_corrige_lo_que_ya_se_guardo_mezclado(self):
        otra = cita('fca', '89505', 'a designar', **self.LLANCAMENTS)
        with patch.object(c, 'reutilizados', return_value={}):
            mezclado = atletismo.importar(self.renumerada(), otra, '2026-12-09T10:00:00+00:00')
        self.assertEqual(len(publicacion.proyectar(mezclado)['eventos']), 1)
        self.comprobar(mezclado, atletismo.importar(mezclado, otra, '2026-12-27T10:00:00+00:00'))

    def test_las_dos_en_la_misma_lectura(self):
        anterior = self.renumerada()
        las_dos = cita('fca', '89505', 'a designar', **self.LLANCAMENTS)
        las_dos['eventos'] += cita('fca', '87352', 'Parets del Vallès', **self.PARETS)['eventos']
        self.comprobar(anterior, atletismo.importar(anterior, las_dos, '2026-12-09T10:00:00+00:00'))

    def test_un_aplazamiento_o_la_misma_ficha_no_cambian_de_identidad(self):
        for cambios in ({'inicio': '2027-02-07', 'fin': '2027-02-07', 'url': self.LLANCAMENTS['url']},
                        {**self.LLANCAMENTS, 'url': self.PARETS['url']}):
            n = self.renumerada()
            e = cita('fca', '89505', 'Parets del Vallès', **{**self.PARETS, **cambios})
            self.assertEqual(c.reutilizados(n, 'fca', e['eventos']), {})

    def test_el_almacen_exige_que_otra_cita_conserve_la_identidad(self):
        anterior = guardar(cita('fca', '89505', 'Parets del Vallès', **self.PARETS))
        n = deepcopy(anterior)
        r = next(r for r in n['referencias'].values() if r['tipo_externo'] == 'competicion')
        r['destino'] = {'tipo': 'evento', 'id': '00000000-0000-5000-8000-000000000000'}
        with patch.object(nucleo, 'validar'), patch.object(nucleo, 'recalcular_selecciones'):
            with self.assertRaisesRegex(ValueError, 'pendiente de revisión'):
                almacen_nucleo.planificar(anterior, n)


class CierreDeIssues(unittest.TestCase):
    def caso(self, clave='a' * 24):
        return {'clave': clave, 'motivo': 'Sede diferente', 'comparacion': {'estado': 'revisar'},
                'citas': [{**cita('rfea')['eventos'][0], 'fuente': 'rfea'}]}

    def issue(self, numero, clave, estado='open', cuerpo=None):
        return {'html_url': f'https://github.com/issue/{numero}', 'number': numero, 'state': estado,
                'body': cuerpo or revision.cuerpo(self.caso(clave)) + '\n\nNota a mano.'}

    def enviar(self, casos, issues, **opciones):
        llamadas = []

        def gh(argumentos, cuerpo=None):
            llamadas.append((argumentos, cuerpo and json.loads(cuerpo)))
            return json.dumps([issues]) if '--paginate' in argumentos else json.dumps({'html_url': 'https://github.com/issue/9'})
        with patch.object(revision, '_gh', side_effect=gh):
            return revision.enviar(casos, 'thendabs1/voceiro', **opciones), llamadas[1:]

    def test_cierra_solo_los_abiertos_cuya_pareja_ya_no_sale(self):
        issues = [self.issue(1, 'a' * 24), self.issue(2, 'b' * 24), self.issue(3, 'c' * 24, 'closed'),
                  self.issue(4, 'd' * 24, cuerpo=revision.marcador('d' * 24) + '\nAbierto a mano')]
        r, llamadas = self.enviar([self.caso('a' * 24)], issues, cerrar=True)
        self.assertEqual(r['cerrados'], ['https://github.com/issue/2'])
        (comentario, _), (parche, datos) = llamadas
        self.assertIn('repos/thendabs1/voceiro/issues/2/comments', comentario)
        self.assertIn('repos/thendabs1/voceiro/issues/2', parche)
        self.assertEqual(datos['state'], 'closed')
        self.assertIn('Nota a mano.', datos['body'])
        # Si vuelve a salir con los mismos datos, se reabre.
        r, llamadas = self.enviar([self.caso('b' * 24)], [{**issues[1], **datos}], cerrar=True)
        self.assertEqual((r['reabiertos'], llamadas[-1][1]['state']), (['https://github.com/issue/2'], 'open'))

    def test_sin_cerrar_o_agotado_el_limite_no_cierra(self):
        issues = [self.issue(i, x * 24) for i, x in enumerate('abc', 1)]
        self.assertEqual(self.enviar([self.caso('d' * 24)], issues)[0]['cerrados'], [])
        r, _ = self.enviar([], issues, cerrar=True, limite=2)
        self.assertEqual((len(r['cerrados']), r['pendientes']), (2, 1))


if __name__ == '__main__':
    unittest.main()
