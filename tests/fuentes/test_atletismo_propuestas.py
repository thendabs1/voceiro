"""Propuestas de grupo: la autoridad y sus reflejos, y qué las frena."""
from copy import deepcopy
from itertools import permutations
import unittest
from unittest.mock import patch

from agenda import atletismo_coincidencias as c, atletismo_propuestas as propuestas

RAIZ = {'rfea': 'https://atletismorfea.es/calendario/campeonato/', 'fca': 'https://fcatletisme.cat/event/',
        'fga': 'https://atletismo.gal/competicions/', 'wa': 'https://worldathletics.org/competition/'}


def cita(fuente, identificador, nombre, sede='A Coruña', inicio='2027-02-27', fin='2027-02-28', modalidad='Ruta',
         destino=None, **metadatos):
    origen = {'relacion': 'propio'} if fuente == 'rfea' else {'relacion': 'reflejo', 'de': 'rfea'}
    return {'fuente': fuente, 'id': identificador, 'nombre': nombre, 'inicio': inicio, 'fin': fin,
            'url': RAIZ[fuente] + identificador, 'lugar': sede and {'nombre': sede},
            'metadatos': {'fuente': origen, 'modalidad_literal': modalidad, **metadatos},
            'destino': {'tipo': 'evento', 'id': destino or fuente + identificador}, 'lectura_ambigua': False}


def ruta():
    return [cita('rfea', '69234', 'Campeonato de España Ruta'),
            cita('fca', '91095', 'Campionat d’Espanya en Ruta (Mitja Marató Absolut i Màster, 5 Km i Milla Absolut)'),
            cita('fga', '128939', 'Campionato de España de Milla – 5 Km. – Medio Maratón 2027', 'Coruña, A')]


def castro():
    dia = {'inicio': '2026-12-13', 'fin': '2026-12-13', 'sede': 'Castro Urdiales', 'modalidad': 'Marcha'}
    return [cita('rfea', '64834', 'Campeonato de España de Marcha de Invierno de Promoción y 10 km Master',
                 alcance={'tipo': 'titulos'}, **dia),
            cita('fca', '80237', 'Campionat d’Espanya de Marxa d’Hivern de Promoció', **dia),
            cita('fca', '80239', 'Campionat d’Espanya de 10 Km Marxa en ruta Màster', **dia),
            cita('fga', '112766', 'Campionato de España de Marcha de Inverno de Promoción 2026', **dia),
            cita('fga', '112768', 'Campionato de España 10 Km Marcha Ruta Máster', **dia)]


def ourense():
    dia = {'inicio': '2027-01-30', 'fin': '2027-01-30', 'sede': 'Ourense', 'modalidad': 'Pista cubierta'}
    return [cita('rfea', '69226', 'Campeonato de España de Short Track por Clubes - Copa Joma', **dia),
            cita('rfea', '69227', 'Campeonato de España de Short Track por Clubes - Copa Iberdrola', **dia),
            cita('fca', '87404', 'Campionat d’Espanya de Clubs ST (Copa Joma i Copa Iberdrola)', **dia),
            cita('fga', '128915', 'Campionato de España de Short Track por Clubs – Copa Joma – Copa Iberdrola 2027', **dia)]


def halladas(citas, retiradas=()):
    return [(p['regla'], [x['id'] for x in p['citas']]) for p in propuestas.proponer(citas, retiradas)]


class Autoridad(unittest.TestCase):
    def test_propone_lo_que_el_comparador_no_ve_sin_depender_del_orden(self):
        citas = ruta()
        self.assertEqual({c.comparar(a, b)['estado'] for a, b in zip(citas, citas[1:])}, {'distintas'})
        for orden in permutations(citas):
            self.assertEqual(halladas(list(orden)), [('autoridad', ['69234', '91095', '128939'])])

    def test_se_abstiene_si_falta_unicidad_autoridad_modalidad_o_algo_se_contradice(self):
        def cambia(i, **cambios):
            citas = ruta()
            citas[i] = {**citas[i], **cambios}
            return citas

        def metadatos(i, **cambios):
            citas = ruta()
            citas[i]['metadatos'].update(cambios)
            return citas
        casos = {
            'falta una': ruta()[:2], 'dos de RFEA': [*ruta(), cita('rfea', '1', 'Campeonato de España de Milla')],
            'otra ciudad': cambia(1, lugar={'nombre': 'Valladolid'}), 'otro día': cambia(2, fin='2027-02-27'),
            'otro país': cambia(1, lugar={'nombre': 'A Designar (POR)'}) [:1] + [
                cambia(1, lugar={'nombre': 'A Coruña (POR)'})[1], cambia(2, lugar={'nombre': 'A Coruña (ESP)'})[2]],
            'lectura ambigua': cambia(0, lectura_ambigua=True), 'no es reflejo': metadatos(1, fuente={'relacion': 'propio'}),
            'reflejo sin decir de quién': metadatos(1, fuente={'relacion': 'reflejo'}),
            'reflejo de otra': metadatos(1, fuente={'relacion': 'reflejo', 'de': 'ea'}),
            'RFEA no es la autoridad': metadatos(0, fuente={'relacion': 'reflejo', 'de': 'ea'}),
            'modalidad desconocida': metadatos(2, modalidad_literal=''), 'otra modalidad': metadatos(2, modalidad_literal='Marcha'),
            'días distintos': [*metadatos(0, temporalidad={'dias': ['2027-02-27']})[:2],
                               metadatos(2, temporalidad={'dias': ['2027-02-27', '2027-02-28']})[2]],
            'edades distintas': [*cambia(0, nombre='Campeonato de España sub-16')[:1],
                                 *cambia(1, nombre='Campionat d’Espanya sub-20')[1:]],
            'promoción y máster': [{**x, 'metadatos': {**x['metadatos'], 'alcance': {}}} for x in castro()
                                   if x['id'] in ('64834', '80237', '112768')],
            'por clubes e individual': [cambia(0)[0], cambia(1, nombre='Campionat d’Espanya de Ruta per Clubs')[1],
                                        cambia(2, nombre='Campionato de España de Ruta Individual')[2]],
            'ya unidas': [{**x, 'destino': {'tipo': 'evento', 'id': 'uno'}} for x in ruta()]}
        for nombre, citas in casos.items():
            # Sin el registro: lo tiene que frenar la regla.
            with self.subTest(nombre), patch.object(c, 'separaciones', return_value=[]):
                self.assertEqual(halladas(citas), [])

    def test_callar_la_sede_o_el_pabellon_no_contradice(self):
        citas = ruta()
        citas[0]['lugar'], citas[1]['lugar'], citas[2]['lugar'] = (
            {'nombre': 'Barcelona-SE'}, {'nombre': 'Barcelona (Estadi Joan Serrahima)'}, None)
        self.assertEqual(len(halladas(citas)), 1)

    def test_castro_no_se_propone_ni_con_lecturas_parciales_ni_sin_su_separacion(self):
        with patch.object(c, 'separaciones', return_value=[]):
            for quitar in [()] + [(a, b) for a in ('80237', '80239') for b in ('112766', '112768')]:
                with self.subTest(quitar=quitar):
                    self.assertEqual(halladas([x for x in castro() if x['id'] not in quitar]), [])

    def test_ourense_a_medias_solo_lo_frena_su_separacion(self):
        """El límite conocido de la regla, y por qué solo propone."""
        for falta, queda in (('69226', '69227'), ('69227', '69226')):
            citas = [x for x in ourense() if x['id'] != falta]
            self.assertEqual(halladas(citas), [])
            with patch.object(c, 'separaciones', return_value=[]):
                self.assertEqual(halladas(citas), [('autoridad', [queda, '87404', '128915'])])
        self.assertEqual(halladas(ourense()), [])

    def test_una_separacion_aparta_la_identidad_entera(self):
        citas = ruta()
        citas[1]['destino'] = {'tipo': 'evento', 'id': 'compartida'}
        otra = {**ourense()[2], 'destino': {'tipo': 'evento', 'id': 'compartida'}}
        copa = {**ourense()[0], 'destino': citas[0]['destino']}
        self.assertEqual(halladas([*citas, otra, copa]), [])
        # También si la separada es una ficha que no se propondría: sin fechas o retirada.
        self.assertEqual(halladas([*citas, otra, {**copa, 'inicio': None, 'fin': None}]), [])
        self.assertEqual(halladas([*citas, otra, copa], {('rfea', copa['id'])}), [])
        self.assertEqual(len(halladas([*citas, otra])), 1)


class Enlaces(unittest.TestCase):
    def miting(self, **cambios):
        dia = {'inicio': '2027-02-06', 'fin': '2027-02-06', 'sede': 'Sabadell', 'modalidad': 'Pista cubierta'}
        return [cita('rfea', '69390', 'Meeting Internacional de Catalunya', **dia, enlaces_ficha=[
                    {'nombre': 'Sitio oficial', 'url': RAIZ['fca'] + '87409'}]),
                {**cita('fca', '87409', '12è Míting Internacional de Catalunya ST', **dia), **cambios}]

    def test_el_sitio_oficial_de_rfea_se_lee_y_propone_con_las_mismas_fechas(self):
        citas = self.miting()
        self.assertEqual([(a['id'], b['id'], r) for a, b, r in propuestas.enlaces_directos(citas)],
                         [('69390', '87409', 'Sitio oficial')])
        self.assertEqual(halladas(citas), [('enlace', ['69390', '87409'])])
        self.assertEqual(halladas(self.miting(fin='2027-02-07')), [])

    def test_un_enlace_no_cruza_una_separacion(self):
        citas = castro()
        citas[2]['metadatos']['web_organizador'] = citas[0]['url']
        citas[0]['metadatos'].pop('alcance')
        self.assertEqual(halladas(citas), [])
        with patch.object(c, 'separaciones', return_value=[]):
            self.assertEqual(halladas(citas), [('enlace', ['64834', '80239'])])

    def test_ni_la_inscripcion_ni_la_propia_ficha_son_enlaces_a_otra(self):
        a, b = self.miting()
        a['metadatos']['enlaces_ficha'] = [{'nombre': 'Inscripción', 'url': 'https://example.org/87409'},
                                           {'nombre': 'Ficha', 'url': a['url']}, {'nombre': 'Rota', 'url': None}]
        self.assertEqual(propuestas.enlaces_directos([a, b]), [])

    def test_no_toca_las_citas(self):
        citas = [*ruta(), *self.miting()]
        antes = deepcopy(citas)
        propuestas.proponer(citas)
        self.assertEqual(citas, antes)


if __name__ == '__main__':
    unittest.main()
