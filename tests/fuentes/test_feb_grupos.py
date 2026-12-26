"""Segunda FEB y LF2: una competición en dos grupos, que la FEB sirve de uno en uno."""

from pathlib import Path
import unittest
from unittest.mock import patch

from agenda import deportes, feb_html, proveedores, publicacion, recogida


MUESTRAS = Path(__file__).parent / 'muestras_calendario'
OBSERVADO, DESPUES = '2026-12-26T10:00:00+01:00', '2026-12-28T10:00:00+01:00'


def pagina(tipo, grupo):
    return (MUESTRAS / f'feb-segunda-{tipo}-{grupo}.html').read_text(encoding='utf-8')


def recoger(segundo='b'):
    pedidos = []

    def descargar(url, cabeceras=None, *, binario=False, formulario=None):
        pedidos.append((url, formulario))
        return pagina('calendario' if '/calendario/' in url else 'resultados', segundo if formulario else 'a')
    with patch('agenda.recogida.descargar', descargar):
        return deportes.recoger('feb-segunda', temporada='2026')[0], pedidos


class Grupos(unittest.TestCase):
    def test_lee_los_dos_grupos_con_el_formulario_de_cada_pagina(self):
        datos, pedidos = recoger()
        self.assertEqual([bool(f) for _, f in pedidos], [False, False, True, True])
        campos = pedidos[2][1]
        selector = '_ctl0:MainContentPlaceHolderMaster:gruposDropDownList'
        self.assertEqual((campos[selector], campos['__EVENTTARGET']), ('90000', selector.replace(':', '$')))
        self.assertEqual(campos['__VIEWSTATE'], 'recortado-a')
        self.assertFalse([c for c in pedidos[3][1] if 'jornadas' in c])
        self.assertEqual([datos['fase']['id'], *(o['fase']['id'] for o in datos['otras_fases'])], ['89999', '90000'])
        self.assertEqual(proveedores.describir('feb-segunda', datos)['seleccion']['competicion'], '2')
        p = publicacion.proyectar(deportes.importar(None, 'feb-segunda', datos, OBSERVADO))
        self.assertEqual(len(p['eventos']), len(datos['partidos']) + len(datos['otras_fases'][0]['partidos']))
        self.assertEqual({c for e in p['entidades'].values() for c in e['codigos']}, {'feb-segunda'})

    def test_no_acepta_que_vuelva_el_mismo_grupo(self):
        with self.assertRaisesRegex(ValueError, 'otro grupo'):
            recoger(segundo='a')

    def test_por_determinar_no_tiene_fecha_ni_conserva_la_anterior(self):
        datos, _ = recoger()
        p = next(p for p in datos['partidos'] if p.get('por_determinar'))
        self.assertIsNone(p['fecha_hora'])
        antes = {**datos, 'partidos': [{**{k: v for k, v in x.items() if k != 'por_determinar'},
                                        'fecha_hora': x['fecha_hora'] or '10/01/2027 - 12:00'} for x in datos['partidos']]}
        n = deportes.importar(None, 'feb-segunda', antes, OBSERVADO)
        n = deportes.importar(n, 'feb-segunda', datos, DESPUES)
        sin_fecha = [e for e in publicacion.proyectar(n)['eventos']
                     if not e['programacion']['valor']['cuando']['inicio']['fecha']]
        self.assertEqual(len(sin_fecha), 1)

    def test_un_formulario_no_pasa_por_el_relay(self):
        with patch.dict('os.environ', {'RELAY_CLAVE': 'x'}), self.assertRaisesRegex(ValueError, 'formularios'):
            recogida.descargar('https://fcatletisme.cat/', formulario={'a': 'b'})

    def test_sin_formulario_no_se_inventa(self):
        with self.assertRaisesRegex(ValueError, 'Formulario'):
            feb_html.cambiar_grupo('<select id="x_gruposDropDownList"></select>', '1')


if __name__ == '__main__':
    unittest.main()
