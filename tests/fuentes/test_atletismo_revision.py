"""La lista única de casos por revisar: agrupación por competición y escritura en GitHub."""
from copy import deepcopy
import json
import unittest
from unittest.mock import patch

from agenda import atletismo, atletismo_coincidencias as c, atletismo_conciliacion as conciliacion, atletismo_revision as revision
from test_atletismo_coincidencias import alcance, entrada
from test_atletismo_uniones import cita, guardar

HOY = '2026-12-31'
REPO = 'thendabs1/voceiro'
PRUEBA = {'superficie': 'ficha', 'url': 'https://example.org/a', 'localizador': 'organizador', 'literal': 'RFEA'}
RUTA = {'rfea': 'Campeonato de España Ruta', 'fca': 'Campionat d’Espanya en Ruta (Mitja Marató, 5 Km i Milla)',
        'fga': 'Campionato de España de Milla – 5 Km. – Medio Maratón 2027'}


def ruta(fuente, **cambios):
    origen = {'relacion': 'propio'} if fuente == 'rfea' else {'relacion': 'reflejo', 'de': 'rfea'}
    return cita(fuente, sede='A Coruña', **{'nombre': RUTA[fuente], 'inicio': '2027-02-27', 'fin': '2027-02-28',
                'metadatos': {'fuente': {**origen, 'evidencia': PRUEBA}, 'modalidad_literal': 'Ruta'}, **cambios})


def trio():
    return guardar(*map(ruta, ('rfea', 'fca', 'fga')))


def casos(n):
    datos = revision.detectar(n)
    return revision.agrupar(datos, datos['parejas'])


def registro(n):
    caso, = casos(n)
    return revision.registro(caso, revision.detectar(n), HOY)


def bloque(texto):
    return json.loads(texto.split('```json\n')[1].split('\n```')[0])


def ocultar(cuerpo, *parejas):
    """El issue con una casilla marcada solo para esas parejas."""
    return cuerpo + '\n- [x] Oculto ' + revision._marca(parejas)


def discrepancia():
    """Tres fichas en una identidad; la gallega pone un día de más."""
    n = guardar(cita('rfea'), cita('fca'), cita('fga', fin='2027-02-15'), separadas=True)
    destino = next(r['destino'] for r in n['referencias'].values() if r['tipo_externo'] == 'competicion')
    for r in n['referencias'].values():
        if r['tipo_externo'] == 'competicion':
            r['destino'] = destino
    return n


class GitHub:
    """Lo justo de la API, con estado y con fallos a la enésima escritura."""
    def __init__(self, *issues):
        self.issues, self.escrituras, self.comentarios = list(issues), [], []
        self.falla_antes = self.falla_despues = None

    def __call__(self, argumentos, cuerpo=None):
        if '--paginate' in argumentos:
            return json.dumps([self.issues[:1], self.issues[1:]])
        if '--method' not in argumentos:
            return json.dumps(self.buscar(argumentos[1]))
        metodo, ruta, datos = argumentos[2], argumentos[3], json.loads(cuerpo)
        self.escrituras.append((metodo, ruta))
        if self.falla_antes == len(self.escrituras):
            raise RuntimeError('Sin conexión')
        if ruta.endswith('/comments'):
            self.comentarios.append(datos['body'])
            r = {}
        elif metodo == 'POST':
            r = issue(len(self.issues) + 1, datos['body'], title=datos['title'])
            self.issues.append(r)
        else:
            r = self.buscar(ruta)
            r.update(datos)
        if self.falla_despues == len(self.escrituras):
            raise RuntimeError('Respuesta perdida')
        return json.dumps(r)

    def buscar(self, ruta):
        return next(i for i in self.issues if i['number'] == int(ruta.rsplit('/', 1)[1]))


def issue(numero, cuerpo, estado='open', autor='github-actions[bot]', **otros):
    return {'number': numero, 'html_url': f'https://github.com/issue/{numero}', 'state': estado, 'body': cuerpo,
            'title': 'otro', 'user': {'login': autor}, 'author_association': 'NONE', **otros}


def antiguo(numero, pareja, estado='closed', huella=None, **otros):
    return issue(numero, f"<!-- voceiro:atletismo:{pareja['clave']} -->\n"
                 f'<!-- voceiro:atletismo-huella:{huella or revision.huella(pareja)} -->\nTexto', estado, **otros)


class Casos(unittest.TestCase):
    def test_tres_fichas_son_un_caso_con_lo_que_hay_que_pegar(self):
        n = trio()
        antes = deepcopy(n)
        caso, = casos(n)
        self.assertEqual(n, antes)
        self.assertEqual((caso['apartado'], len(caso['origenes']), len(caso['parejas'])), ('grupo', 1, 3))
        self.assertEqual([x['fuente'] for x in caso['citas']], ['rfea', 'fga', 'fca'])
        entrada = bloque(registro(n))
        self.assertEqual(entrada['referencias'], {'rfea': 'rfea', 'fga': 'fga', 'fca': 'fca'})
        self.assertEqual((entrada['conservar'], entrada['revision']['fecha']), ('rfea', HOY))
        # Pegado en el registro, el caso desaparece aunque la base no lo haya aplicado aún.
        with patch.object(c, 'revisiones_identidad', return_value=[entrada]):
            self.assertEqual(casos(n), [])
        self.assertEqual(conciliacion.conciliar(n, [entrada])[1][0]['estado'], 'conciliada')

    def test_la_clave_de_una_pareja_propuesta_es_la_del_comparador(self):
        n = guardar(cita('rfea'), cita('fca'), separadas=True)
        esperada, = c.incidencias(n)
        a, b = c.vigentes(n)
        for x, y in ((a, b), (b, a)):
            p = revision._pareja(x, y, 'otro')
            self.assertEqual((p['clave'], [z['fuente'] for z in p['citas']]),
                             (esperada['clave'], [z['fuente'] for z in esperada['citas']]))

    def test_un_conflicto_de_una_cita_ya_unida_sale_una_vez(self):
        caso, = casos(discrepancia())
        self.assertEqual((caso['apartado'], len(caso['citas']), len(caso['parejas']), caso['unir']), ('conflicto', 3, 2, []))
        self.assertNotIn('```json', revision.texto_caso(caso, revision.detectar(discrepancia()), HOY))

    def test_si_ya_hay_una_entrada_con_una_de_las_fichas_se_amplia_esa(self):
        n = trio()
        entrada_previa = {'id': 'ruta-2027', 'referencias': {'rfea': 'rfea', 'fga': 'fga'}, 'conservar': 'rfea', 'revision': {}}
        with patch.object(c, 'revisiones_identidad', return_value=[entrada_previa]):
            texto = registro(n)
        self.assertIn('añade `"fca": "fca"` a las referencias de `ruta-2027`', texto)
        self.assertNotIn('```', texto)

    def test_si_no_se_parecen_todas_entre_si_no_hay_nada_que_pegar(self):
        n = guardar(cita('rfea', '69226'), cita('fca', '87404'), cita('fga', 'x'), separadas=True)
        citas = {x['fuente']: x for x in c.vigentes(n)}
        self.assertTrue(c.relacion_revisada(citas['rfea'], citas['fca']))
        caso, = casos(n)
        self.assertEqual((len(caso['citas']), len(caso['parejas'])), (3, 2))
        texto = registro(n)
        self.assertIn('RFEA 69226 y FCA 87404', texto)
        self.assertNotIn('```', texto)

    def test_dos_fichas_de_una_fuente_no_dan_nada_que_pegar(self):
        n = guardar(cita('rfea', 'a'), cita('rfea', 'b'), cita('fca'), separadas=True)
        caso, = casos(n)
        texto = revision.texto_caso(caso, revision.detectar(n), HOY)
        self.assertIn('Hay más de una ficha de RFEA', texto)
        self.assertNotIn('```json', texto)

    def test_wa_va_aparte_y_no_junta_dos_casos(self):
        solo_wa = guardar(cita('wa', nombre='Cross de Lugo Internacional'),
                          cita('rfea', nombre='Cross de Lugo Internacional'), separadas=True)
        caso, = casos(solo_wa)
        self.assertEqual(caso['apartado'], 'wa')
        # Con un caso de las federaciones, se cuelga de él y no entra en lo que se pega.
        juntas = guardar(cita('rfea'), cita('fca'), cita('wa', nombre='Campeonato de España Sub16 ST'), separadas=True)
        caso, = casos(juntas)
        self.assertEqual((caso['apartado'], [x['fuente'] for x in caso['unir']]), ('grupo', ['rfea', 'fca']))
        texto = revision.texto_caso(caso, revision.detectar(juntas), HOY)
        self.assertEqual(bloque(texto)['referencias'], {'rfea': 'rfea', 'fca': 'fca'})
        self.assertNotIn('añádela', texto)

    def test_una_ficha_de_wa_parecida_a_dos_casos_no_los_junta(self):
        n = guardar(cita('rfea', 'a'), cita('fca', 'b'), cita('rfea', 'c', fin='2027-02-13'),
                    cita('fca', 'd', fin='2027-02-13'), cita('wa', 'w', nombre='Spanish U16 Championships'), separadas=True)
        citas = {x['id']: x for x in c.vigentes(n)}
        parejas = [revision._pareja(citas[x], citas[y], 'se parecen') for x, y in ('ab', 'cd', 'aw', 'cw')]
        with patch.object(c, 'incidencias', return_value=parejas):
            lista = casos(n)
        self.assertEqual(sorted(''.join(sorted(x['id'] for x in caso['citas'] if x['fuente'] != 'wa'))
                                for caso in lista), ['ab', 'cd'])
        self.assertEqual(sum(len(caso['parejas']) for caso in lista), 4)
        # Tampoco si WA ya comparte identidad con una de ellas.
        citas['w']['destino'] = citas['b']['destino']
        parejas = [revision._pareja(citas[x], citas[y], 'se parecen') for x, y in ('ab', 'cd', 'cw')]
        with patch.object(c, 'incidencias', return_value=parejas):
            lista = casos(n)
        self.assertEqual(sorted(''.join(sorted(x['id'] for x in caso['citas'] if x['fuente'] != 'wa'))
                                for caso in lista), ['ab', 'cd'])

    def test_un_conjunto_y_su_parte_no_dan_nada_que_pegar(self):
        for tipos, relacion in ((('titulos', 'titulo'), 'una es parte de la otra'), (('publicacion', 'titulo'), 'no abarcan lo mismo')):
            with self.subTest(tipos):
                fichas = cita('rfea'), cita('fca')
                for e, tipo in zip(fichas, tipos):
                    e['eventos'][0]['metadatos'] = {**e['eventos'][0]['metadatos'], 'alcance': alcance(tipo)}
                n = guardar(*fichas, separadas=True)
                texto = registro(n)
                self.assertIn(f'RFEA rfea y FCA fca ({relacion})', texto)
                self.assertNotIn('```', texto)
                # Ni como ampliación de una entrada que ya existe.
                previa = {'id': 'previa', 'referencias': {'rfea': 'rfea', 'wa': 'x'}, 'conservar': 'rfea', 'revision': {}}
                with patch.object(c, 'revisiones_identidad', return_value=[previa]):
                    self.assertNotIn('añade', registro(n))

    def renumerar(self, n, fuente, viejo, nuevo, luego='2026-11-03T20:00:00+01:00'):
        e = cita(fuente, nuevo)
        e['eventos'][0]['renumerada_de'] = viejo
        n = atletismo.importar(n, e, luego)
        return atletismo.registrar_ausencias(n, fuente, [{
            'id': viejo, 'motivo': f'renumerada como {nuevo} (HTTP 404)', 'url': e['eventos'][0]['url'],
            'comprobado': luego, 'detalle': {'renumerada_como': nuevo}}])

    def test_el_bloque_ofrecido_se_puede_aplicar_aunque_haya_una_ficha_renumerada(self):
        n = self.renumerar(guardar(cita('rfea', '1'), cita('fca', '87001'), separadas=True), 'fca', '87001', '87002')
        entrada = bloque(registro(n))
        self.assertEqual((entrada['conservar'], entrada['referencias']['fca']), ('fca', '87001'))
        self.assertEqual(conciliacion.conciliar(n, [entrada])[1][0]['estado'], 'conciliada')
        # Con dos no hay ninguna que conservar: no se ofrece.
        n = self.renumerar(n, 'rfea', '1', '2')
        texto = registro(n)
        self.assertIn('hay que mirarlo aparte', texto)
        self.assertNotIn('```', texto)

    def test_no_se_ofrece_ampliar_una_entrada_si_la_pasada_la_rechazaria(self):
        n = self.renumerar(guardar(cita('rfea', '1'), cita('fca', '87001'), separadas=True), 'fca', '87001', '87002')
        previa = {'id': 'previa', 'referencias': {'rfea': '1'}, 'conservar': 'rfea', 'revision': {}}
        with patch.object(c, 'revisiones_identidad', return_value=[previa]):
            self.assertIn('hay que mirarlo aparte', registro(n))

    def test_no_se_ofrece_unir_con_una_identidad_que_reune_una_ficha_separada(self):
        n = guardar(cita('rfea', '69226'), cita('fca', '87404'), cita('fga', 'x'), separadas=True)
        refs = {r['id_externo']: r for r in n['referencias'].values() if r['tipo_externo'] == 'competicion'}
        refs['x']['destino'] = refs['69226']['destino']
        # El registro ya cita FCA 87404 con otra ficha de FGA: tampoco vale ampliar esa entrada dejando esta fuera.
        self.assertIn('no basta con añadir las que faltan', registro(n))
        with patch.object(c, 'revisiones_identidad', return_value=[]):
            texto = registro(n)
        self.assertIn('dos de ellas están separadas en `', texto)
        self.assertNotIn('```', texto)

    def test_una_separacion_que_cita_un_id_intermedio_tambien_aparta(self):
        # La separación cita FCA 87404, que fue 1 antes y es 3 ahora.
        n = guardar(cita('rfea', '69226'), cita('fca', '1'), separadas=True)
        self.assertEqual(len(casos(n)), 1)
        n = self.renumerar(self.renumerar(n, 'fca', '1', '87404'), 'fca', '87404', '3', '2026-11-04T20:00:00+01:00')
        self.assertEqual([x['id'] for x in c.vigentes(n)], ['69226', '3'])
        self.assertEqual(casos(n), [])

    def test_ni_una_propuesta_si_la_separada_es_otra_ficha_de_la_misma_cita(self):
        n = trio()
        self.assertEqual(len(casos(n)), 1)
        n = guardar(*map(ruta, ('rfea', 'fca', 'fga')), cita('rfea', '69226', inicio='2027-01-30', fin='2027-01-30'),
                    cita('fca', '1', inicio='2027-01-30', fin='2027-01-30'), separadas=True)
        n = self.renumerar(self.renumerar(n, 'fca', '1', '87404'), 'fca', '87404', '3', '2026-11-04T20:00:00+01:00')
        refs = {r['id_externo']: r for r in n['referencias'].values() if r['tipo_externo'] == 'competicion'}
        for una, otra in (('69226', 'rfea'), ('1', 'fca'), ('87404', 'fca'), ('3', 'fca')):
            refs[una]['destino'] = refs[otra]['destino']
        self.assertFalse([x for x in casos(n) if x['origenes']])

    def test_si_el_registro_ya_las_cita_en_dos_entradas_no_se_aconseja_reunirlas(self):
        n = guardar(cita('rfea'), cita('fca'), separadas=True)
        previas = [{'id': 'una', 'referencias': {'rfea': 'rfea', 'fga': '7'}, 'conservar': 'rfea', 'revision': {}},
                   {'id': 'otra', 'referencias': {'fca': 'fca', 'fga': '8'}, 'conservar': 'fca', 'revision': {}}]
        with patch.object(c, 'revisiones_identidad', return_value=previas):
            texto = registro(n)
        self.assertIn('hay que mirarlo aparte', texto)
        self.assertIn('`una`, `otra`', texto)
        self.assertNotIn('reúne', texto)

    def test_una_entrada_que_contradice_una_separacion_no_calla_nada(self):
        n = guardar(cita('rfea', '64834'), cita('fca', '80239'), separadas=True)
        entrada_mala = {'id': 'mal', 'referencias': {'rfea': '64834', 'fca': '80239'}, 'conservar': 'rfea', 'revision': {}}
        with patch.object(c, 'revisiones_identidad', return_value=[entrada_mala]):
            destinos = {r['destino']['id'] for r in revision._con_registro(n)['referencias'].values()
                        if r['tipo_externo'] == 'competicion'}
        self.assertEqual(len(destinos), 2)

    def test_una_ficha_retirada_no_cuenta_para_proponer(self):
        n = trio()
        n['fuentes'].setdefault('fca', {})['ausencias'] = {'ids': {'fca': {'motivo': 'ficha retirada (HTTP 403)'}}}
        self.assertEqual(casos(n), [])

    def test_el_texto_de_una_fuente_no_escapa_de_su_celda(self):
        malo = 'A | B `x` <!-- voceiro:atletismo-lista:fin -->\n@alguien #12 [z](http://x)'
        texto = revision.plano(malo)
        for trozo in ('<!--', '\n', '@a', '#1', ' | '):
            self.assertNotIn(trozo, texto)


class Lista(unittest.TestCase):
    def pasada(self, gh, n, hoy=HOY, **opciones):
        antes = len(gh.escrituras)
        with patch.object(revision, '_gh', side_effect=gh):
            r = revision.enviar(revision.detectar(n), REPO, hoy, **opciones)
        return r['estado'], gh.escrituras[antes:]

    def test_crea_una_sola_lista_y_sin_cambios_no_escribe(self):
        gh, n = GitHub(), trio()
        self.assertEqual(self.pasada(gh, n), ('creada', [('POST', f'repos/{REPO}/issues')]))
        for hoy in (HOY, '2027-01-20'):  # La fecha propuesta no es un cambio.
            self.assertEqual(self.pasada(gh, n, hoy), ('sin cambios', []))
        # GitHub devuelve CRLF si alguien edita el texto desde la web.
        gh.issues[0]['body'] = gh.issues[0]['body'].replace('\n', '\r\n')
        self.assertEqual(self.pasada(gh, n), ('sin cambios', []))
        self.assertEqual(gh.issues[0]['body'].count('### '), 1)

    def test_sin_casos_ni_lista_no_crea_nada(self):
        gh = GitHub()
        self.assertEqual(self.pasada(gh, guardar(cita('rfea'))), ('sin casos', []))

    def test_un_caso_resuelto_desaparece_y_la_lista_vacia_se_cierra(self):
        gh, n = GitHub(), trio()
        self.pasada(gh, n)
        with patch.object(c, 'revisiones_identidad', return_value=[bloque(registro(n))]):
            estado, escrituras = self.pasada(gh, n)
            self.assertEqual((estado, [m for m, _ in escrituras]), ('actualizada', ['PATCH']))
            self.assertEqual(self.pasada(gh, n), ('sin cambios', []))
        self.assertEqual(gh.issues[0]['state'], 'closed')
        self.assertNotIn('### ', gh.issues[0]['body'])
        # Si vuelve a haber un caso, la misma lista se reabre y avisa con un comentario.
        self.pasada(gh, n)
        self.assertEqual((len(gh.issues), gh.issues[0]['state'], len(gh.comentarios)), (1, 'open', 1))
        self.assertIn('Campeonato de España Ruta', gh.comentarios[0])

    def test_un_fallo_a_medias_no_duplica_la_lista(self):
        n = trio()
        for momento in ('falla_antes', 'falla_despues'):
            with self.subTest(momento):
                gh = GitHub()
                setattr(gh, momento, 1)
                with self.assertRaises(RuntimeError):
                    self.pasada(gh, n)
                gh.falla_antes = gh.falla_despues = None
                self.pasada(gh, n)
                self.pasada(gh, n)
                self.assertEqual(len(gh.issues), 1)

    def test_un_fallo_a_medias_repite_el_aviso_en_vez_de_perderlo(self):
        n = trio()
        for escritura, momento, avisos in ((2, 'falla_antes', 1), (2, 'falla_despues', 2), (3, 'falla_antes', 2)):
            with self.subTest(escritura=escritura, momento=momento):
                gh = GitHub()
                self.pasada(gh, guardar(cita('rfea'), cita('fca', fin='2027-02-15'), separadas=True))
                setattr(gh, momento, escritura)
                with self.assertRaises(RuntimeError):
                    self.pasada(gh, n)
                gh.falla_antes = gh.falla_despues = None
                self.assertEqual([m for m, _ in self.pasada(gh, n)[1]], ['POST', 'PATCH'])
                self.assertEqual(len(gh.comentarios), avisos)
                self.assertEqual(self.pasada(gh, n), ('sin cambios', []))

    def test_la_casilla_quita_el_caso_y_el_texto_dice_donde_escribir_y_que_no_hace(self):
        gh, n = GitHub(), trio()
        self.pasada(gh, n)
        cuerpo = gh.issues[0]['body']
        self.assertIn('escribe tus notas en un comentario', cuerpo)
        self.assertIn('No deja apuntado que sean citas distintas', cuerpo)
        self.assertIn('Si marcas o desmarcas una y el cambio desaparece', cuerpo)
        self.assertNotIn('No son la misma', cuerpo)
        gh.issues[0]['body'] = cuerpo.replace('- [ ]', '- [x]')
        self.pasada(gh, n)
        cuerpo = gh.issues[0]['body']
        self.assertNotIn('### ', cuerpo)
        self.assertIn('Avisos ocultos: 1', cuerpo)
        self.assertEqual(self.pasada(gh, n), ('sin cambios', []))
        # Desmarcarla lo devuelve.
        gh.issues[0]['body'] = cuerpo.replace('- [x]', '- [ ]')
        self.pasada(gh, n)
        self.assertIn('### ', gh.issues[0]['body'])

    def test_lo_visto_vuelve_solo_si_cambian_sus_datos(self):
        gh, n = GitHub(), discrepancia()
        self.pasada(gh, n)
        gh.issues[0]['body'] = gh.issues[0]['body'].replace('- [ ]', '- [x]')
        self.pasada(gh, n)
        # Una lectura en la que no sale no olvida la decisión.
        self.pasada(gh, guardar(cita('rfea')))
        self.pasada(gh, n)
        self.assertNotIn('### ', gh.issues[0]['body'])
        with patch.object(c, 'vigentes', side_effect=lambda n, real=c.vigentes: [
                {**x, 'fin': '2027-02-16'} if x['fuente'] == 'fga' else x for x in real(n)]):
            self.pasada(gh, n)
        self.assertIn('### ', gh.issues[0]['body'])

    def test_si_alguien_borra_la_marca_no_nace_otra_lista(self):
        gh, n = GitHub(), trio()
        self.pasada(gh, n)
        gh.issues[0]['body'] = gh.issues[0]['body'].replace(revision.INICIO, '').replace('- [ ]', '- [x]')
        self.pasada(gh, n)
        self.assertEqual((len(gh.issues), gh.issues[0]['body'].count(revision.INICIO)), (1, 1))
        self.assertIn('Avisos ocultos: 1', gh.issues[0]['body'])

    def test_se_relee_antes_de_escribir(self):
        gh, n = GitHub(), trio()
        self.pasada(gh, guardar(cita('rfea', 'x'), cita('fca', 'y', fin='2027-02-15'), separadas=True))
        real = gh.buscar

        def otra_mano(ruta):
            i = real(ruta)
            i['body'] = i['body'].replace('- [ ]', '- [x]')
            return i
        gh.buscar = otra_mano
        # La casilla se marca después del listado: la relectura la ve y no se pierde.
        self.pasada(gh, guardar(cita('rfea', 'x'), cita('fca', 'y', fin='2027-02-15'),
                                *map(ruta, ('rfea', 'fca', 'fga')), separadas=True))
        self.assertIn('Avisos ocultos: 1', gh.issues[0]['body'])

    def test_cerrada_a_mano_sigue_cerrada_hasta_que_haya_algo_nuevo(self):
        gh, n = GitHub(), trio()
        self.pasada(gh, n)
        gh.issues[0]['state'] = 'closed'
        self.assertEqual(self.pasada(gh, n), ('sin cambios', []))
        self.pasada(gh, guardar(*map(ruta, ('rfea', 'fca', 'fga')), cita('rfea', 'x'), cita('fca', 'y', fin='2027-02-15')))
        self.assertEqual(gh.issues[0]['state'], 'open')

    def test_solo_cuentan_los_issues_de_la_pasada(self):
        """Ni un ejemplo de quien mantiene el repositorio ni la copia de un extraño."""
        n = trio()
        for asociacion in ('OWNER', 'NONE'):
            quien = {'autor': 'alguien', 'author_association': asociacion}
            gh = GitHub(issue(1, 'Ejemplo: ' + revision.INICIO, **{**quien, 'title': revision.TITULO}),
                        antiguo(2, casos(n)[0]['parejas'][0], **quien))
            self.assertEqual(self.pasada(gh, n)[0], 'creada')
            self.assertEqual(gh.issues[0]['body'], 'Ejemplo: ' + revision.INICIO)
            self.assertIn('```json', gh.issues[2]['body'])

    def test_simular_no_escribe(self):
        gh, n = GitHub(), trio()
        self.assertEqual(self.pasada(gh, n, simular=True), ('creada', []))

    def test_lo_que_no_cabe_sale_en_una_linea_sin_tapar_lo_demas(self):
        enorme = [cita('rfea', 'x', nombre='Cross ' + 'muy largo ' * 2900), cita('fca', 'y', nombre='Cross ' + 'muy largo ' * 2900)]
        datos = revision.detectar(guardar(*map(ruta, ('rfea', 'fca', 'fga')), *enorme, separadas=True))
        cuerpo, pendientes, nuevos = revision.componer(datos, None, {}, HOY)
        self.assertEqual((len(pendientes), len(nuevos), cuerpo.count('\n### ')), (2, 2, 1))
        self.assertLess(len(cuerpo), 65536)
        self.assertIn('### Campeonato de España Ruta', cuerpo)
        self.assertIn('## Sin sitio para el detalle (1)', cuerpo)
        # También en una línea se puede ocultar, y no se avisa dos veces.
        self.assertEqual(revision.componer(datos, cuerpo, {}, HOY)[2], [])
        self.assertEqual(revision.componer(datos, cuerpo.replace('- [ ]', '- [x]'), {}, HOY)[1], [])

    def test_un_titulo_enorme_no_desborda_la_lista_ni_el_aviso(self):
        nombre = 'Cross ' + 'muy largo & ' * 7000
        gh = GitHub()
        self.pasada(gh, trio())
        self.pasada(gh, guardar(*map(ruta, ('rfea', 'fca', 'fga')), cita('rfea', 'x', nombre=nombre),
                                cita('fca', 'y', nombre=nombre), separadas=True))
        self.assertIn('Sin sitio para el detalle (1)', gh.issues[0]['body'])
        self.assertLess(len(gh.issues[0]['body']), 10000)
        self.assertLess(len(gh.comentarios[0]), 2000)

    def test_si_la_lista_no_cabe_no_se_escribe_ni_se_avisa(self):
        gh = GitHub()
        self.pasada(gh, guardar(cita('rfea'), cita('fca', fin='2027-02-15'), separadas=True))
        marcas = ','.join(f'{i:024x}:{i:024x}' for i in range(1400))
        gh.issues[0]['body'] += f'\n<!-- voceiro:atletismo-vistas:{marcas} -->'
        antes = len(gh.escrituras)
        with self.assertRaisesRegex(ValueError, 'no cabe en un issue'):
            self.pasada(gh, trio())
        self.assertEqual(len(gh.escrituras), antes)

    def test_si_solo_queda_una_pareja_de_la_propuesta_dice_cual_y_de_donde_sale(self):
        datos = revision.detectar(trio())
        con_rfea = [p for p in datos['parejas'] if 'rfea' in {x['fuente'] for x in p['citas']}]
        texto = revision.componer(datos, ocultar('', *con_rfea), {}, HOY)[0]
        entrada = bloque(texto)
        self.assertEqual(entrada['referencias'], {'fga': 'fga', 'fca': 'fca'})
        self.assertIn('Si FGA fga, FCA fca son la misma, pega esto', texto)
        self.assertIn('RFEA rfea es el único Campeonato de España propio de RFEA en esas fechas; FCA fca y FGA fga, los únicos',
                      entrada['revision']['criterio'])

    def test_ocultar_una_pareja_no_esconde_la_ficha_que_llega_despues(self):
        n = trio()
        datos = revision.detectar(n)
        rfea_fga = next(p for p in datos['parejas'] if {x['fuente'] for x in p['citas']} == {'rfea', 'fga'})
        for cuerpo, cerradas in ((ocultar('', rfea_fga), {}), (None, {rfea_fga['clave']: revision.huella(rfea_fga)})):
            texto, (caso,), _ = revision.componer(datos, cuerpo, cerradas, HOY)
            self.assertEqual((len(caso['parejas']), len(caso['citas'])), (2, 3))
            self.assertIn('ya se ocultó el aviso de alguna pareja (RFEA rfea y FGA fga)', texto)
            self.assertNotIn('```json', texto)

    def test_ocultar_una_pareja_no_impide_aceptar_otra(self):
        n = guardar(cita('rfea', 'a'), cita('rfea', 'b'), cita('fca', 'c'), separadas=True)
        datos = revision.detectar(n)
        con_a = [p for p in datos['parejas'] if 'a' in {x['id'] for x in p['citas']}]
        self.assertEqual((len(datos['parejas']), len(con_a)), (3, 2))
        texto, (caso,), _ = revision.componer(datos, ocultar('', *con_a), {}, HOY)
        self.assertEqual([x['id'] for x in caso['citas']], ['b', 'c'])
        self.assertEqual(bloque(texto)['referencias'], {'rfea': 'b', 'fca': 'c'})

    def test_lo_enviado_a_github_va_por_stdin_y_no_como_argumento(self):
        with patch.object(revision.subprocess, 'run') as run:
            run.return_value.stdout = '{}'
            revision._api('PATCH', 'repos/a/b/issues/1', {'body': '$(comando) `literal`\n--opcion'})
            revision._api('GET', 'repos/a/b/issues/1')
        escribir, leer = run.call_args_list
        self.assertEqual(escribir.args[0], ['gh', 'api', '--method', 'PATCH', 'repos/a/b/issues/1', '--input', '-'])
        self.assertEqual(json.loads(escribir.kwargs['input']), {'body': '$(comando) `literal`\n--opcion'})
        self.assertEqual((leer.args[0], leer.kwargs['input']), (['gh', 'api', 'repos/a/b/issues/1'], None))


class Antiguos(unittest.TestCase):
    """Los issues por pareja de antes de la lista."""
    def pasada(self, gh, n):
        with patch.object(revision, '_gh', side_effect=gh):
            return revision.enviar(revision.detectar(n), REPO, HOY)

    def test_lo_que_alguien_decidio_cerrando_su_issue_no_vuelve(self):
        n = discrepancia()
        parejas = casos(n)[0]['parejas']
        gh = GitHub(*(antiguo(i, p) for i, p in enumerate(parejas, 1)))
        self.assertEqual(self.pasada(gh, n)['estado'], 'sin casos')
        # Decidida solo una, el caso sale con la otra.
        gh = GitHub(antiguo(1, parejas[0]))
        self.assertEqual(self.pasada(gh, n)['estado'], 'creada')
        self.assertNotIn(parejas[0]['clave'], gh.issues[1]['body'])
        self.assertIn(parejas[1]['clave'], gh.issues[1]['body'])

    def test_abierto_cerrado_por_la_pasada_o_con_otros_datos_no_decide(self):
        n = discrepancia()
        a, b = casos(n)[0]['parejas']
        gh = GitHub(antiguo(1, a, 'open'), antiguo(2, a, huella='0' * 24), antiguo(3, b, huella='1' * 24))
        self.pasada(gh, n)
        self.assertIn(a['clave'], gh.issues[3]['body'])
        self.assertIn(b['clave'], gh.issues[3]['body'])
        self.assertEqual([m for m, _ in gh.escrituras], ['POST'])


class Huella(unittest.TestCase):
    def caso(self, **cambios):
        return {'clave': 'a' * 24, 'motivo': 'Sede diferente', 'comparacion': {'estado': 'revisar'},
                'citas': [{'fuente': 'rfea', **entrada('rfea', **cambios)['eventos'][0]}]}

    def test_cambia_con_los_datos_y_no_con_la_version_del_comparador(self):
        base = revision.huella(self.caso())
        self.assertNotEqual(base, revision.huella(self.caso(fin='2026-12-06')))
        self.assertNotEqual(base, revision.huella(self.caso(metadatos={'modalidad_literal': 'Trail Running'})))

        def con(**k):
            return revision.huella({**self.caso(), 'comparacion': {'estado': 'revisar', **k}})
        self.assertEqual(con(version=5), con(version=c.VERSION))
        self.assertNotEqual(con(version=5), con(version=5, misma_sede=True))


if __name__ == '__main__':
    unittest.main()
