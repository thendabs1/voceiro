"""HTML observado de ligas FEB y fichas de partido, sin fichas personales.

No deduce la hora de encuentros ya jugados desde la fecha de jornada. La
vista de resultados acredita fecha/hora de las jornadas que sí contiene.
"""

from datetime import datetime, timezone
from decimal import Decimal
import re
from urllib.parse import parse_qs, urlparse

from bs4 import BeautifulSoup

from .competiciones import COMPETICIONES as CATALOGO


# El rótulo que lleva la página de cada una: acredita que se leyó la pedida.
COMPETICIONES = {x['feb']['id']: x['feb']['rotulo'] for x in CATALOGO.values() if 'feb' in x}


def catalogo(html):
    """Inventario anunciado por la fuente; no acredita cobertura del lector."""
    s = BeautifulSoup(html, 'html.parser')
    competiciones = {}
    for menu in s.select('.menu-item'):
        nombre = menu.select_one('.menu-item-liga')
        if nombre is None:
            continue
        for a in menu.select('a[href]'):
            u = urlparse(a['href'])
            if u.hostname not in (None, 'baloncestoenvivo.feb.es') or u.path.lower() != '/calendario.aspx':
                continue
            q = parse_qs(u.query)
            g, t = q.get('g', [''])[0], q.get('t', [''])[0]
            if not g.isdigit() or not t.isdigit():
                raise ValueError('Menú FEB sin competición y temporada acreditadas')
            competiciones[(g, t)] = {'id': g, 'nombre': texto(nombre), 'temporada': t,
                                    'url': a['href'], 'lector_contrastado': g in COMPETICIONES}
    def opciones(sufijo):
        campos = s.find_all('select', id=lambda i: i and i.endswith(sufijo))
        if len(campos) != 1:
            raise ValueError('Selector FEB ausente o ambiguo: ' + sufijo)
        return [{'id': o['value'], 'nombre': texto(o), 'seleccionado': o.has_attr('selected')}
                for o in campos[0].select('option')]
    return {'competiciones': list(competiciones.values()),
            'temporadas': opciones('temporadasDropDownList'), 'fases': opciones('gruposDropDownList')}


def texto(el):
    return el.get_text(' ', strip=True)


def identidad(enlace, tipo):
    url = urlparse(enlace['href'])
    if url.hostname not in (None, 'baloncestoenvivo.feb.es'):
        raise ValueError('Enlace FEB fuera del proveedor')
    campo = 'p' if tipo == 'partido' else 'i'
    i = parse_qs(url.query).get(campo, [None])[0]
    if i is None:
        m = re.fullmatch('/' + tipo + r'/(\d+)', url.path, re.I)
        i = m[1] if m else None
    if not i or not i.isdigit():
        raise ValueError('Enlace FEB sin identidad acreditada')
    return i


def equipo(celda):
    enlaces = celda.select('a[href]')
    if len(enlaces) != 1 or not texto(enlaces[0]):
        raise ValueError('Equipo FEB sin enlace inequívoco')
    return {'id': identidad(enlaces[0], 'equipo'), 'nombre': texto(enlaces[0])}


def seleccion(sopa, sufijo):
    campos = sopa.find_all('select', id=lambda i: i and i.endswith(sufijo))
    opciones = campos[0].select('option[selected]') if len(campos) == 1 else []
    if len(opciones) != 1:
        raise ValueError('Selección FEB no acreditada: ' + sufijo)
    return {'id': opciones[0]['value'], 'nombre': texto(opciones[0])}


def grupos(html):
    """Los grupos o fases que ofrece el selector, por su ID."""
    campos = BeautifulSoup(html, 'html.parser').find_all('select', id=lambda i: i and i.endswith('gruposDropDownList'))
    return [o['value'] for o in campos[0].select('option')] if len(campos) == 1 else []


def cambiar_grupo(html, grupo):
    """El formulario que envía la página al elegir otro grupo: no hay URL propia de cada uno."""
    formulario = BeautifulSoup(html, 'html.parser').select_one('form#aspnetForm')
    campos = formulario.find_all('select', id=lambda i: i and i.endswith('DropDownList')) if formulario else []
    selector = next((c['name'] for c in campos if c['id'].endswith('gruposDropDownList')), None)
    if selector is None or not formulario.select_one('input[name=__VIEWSTATE]'):
        raise ValueError('Formulario de grupos FEB ausente')
    datos = {i['name']: i.get('value', '') for i in formulario.select('input[type=hidden][name]')}
    # La jornada elegida es del grupo anterior: no se envía.
    datos.update({c['name']: o['value'] for c in campos if not c['id'].endswith('jornadasDropDownList')
                  for o in c.select('option[selected]')[:1]})
    return {**datos, selector: grupo, '__EVENTTARGET': selector.replace(':', '$'), '__EVENTARGUMENT': ''}


def marcador(valor):
    if valor == '*-*':
        return None
    m = re.fullmatch(r'(\d+)\s*-\s*(\d+)', valor)
    if not m:
        raise ValueError('Marcador FEB no reconocido: ' + valor)
    return [int(m[1]), int(m[2])]


def leer(calendario, resultados, temporada, calendario_url, resultados_url, competicion='4', *, solo_agenda=False):
    if competicion not in COMPETICIONES:
        raise ValueError('Competición FEB aún no contrastada')
    c, r = (BeautifulSoup(html, 'html.parser') for html in (calendario, resultados))
    edicion = seleccion(c, 'temporadasDropDownList')
    fase = seleccion(c, 'gruposDropDownList')
    if edicion['id'] != temporada or seleccion(r, 'temporadasDropDownList') != edicion:
        raise ValueError('Las páginas FEB no corresponden a la temporada solicitada')
    if seleccion(r, 'gruposDropDownList') != fase:
        raise ValueError('Las páginas FEB no corresponden a la misma fase')
    if any(not sopa.select_one('span.liga') or texto(sopa.select_one('span.liga')) != COMPETICIONES[competicion]
           for sopa in (c, r)):
        raise ValueError('La cabecera FEB no corresponde a la competición solicitada')
    if not any(urlparse(a.get('href', '')).hostname in (None, 'baloncestoenvivo.feb.es')
               and parse_qs(urlparse(a.get('href', '')).query).get('g') == [competicion]
               and parse_qs(urlparse(a.get('href', '')).query).get('t') == [temporada]
               for a in c.select('a[href]')):
        raise ValueError('Competición FEB no acreditada')
    partidos = {}
    tablas = c.find_all('table', id=lambda i: i and 'calendarioRepeater' in i and i.endswith('DataGrid3'))
    if not tablas:
        raise ValueError('Calendario FEB sin tablas')
    for tabla in tablas:
        if [texto(th) for th in tabla.select('th')] != ['Local', 'Resultado', 'Visitante']:
            raise ValueError('Cambió la estructura del calendario FEB')
        for fila in tabla.select('tr')[1:]:
            celdas = fila.find_all('td', recursive=False)
            if len(celdas) != 3:
                raise ValueError('Fila de calendario FEB incompleta')
            a = celdas[1].select('a[href]')
            if len(a) != 1:
                raise ValueError('Partido FEB sin identidad')
            i, valor = identidad(a[0], 'partido'), texto(a[0])
            if i in partidos:
                raise ValueError('Partido FEB repetido en el calendario')
            fecha_hora, puntos = None, None
            sin_fecha = valor == 'Por determinar'
            if sin_fecha:
                pass
            elif 'fecha' in celdas[1].get('class', []):
                m = re.search(r'(\d{2}/\d{2}/\d{4})\s+(\d{1,2}:\d{2})$', valor)
                if not m:
                    raise ValueError('Horario FEB no reconocido')
                fecha_hora = m[1] + ' - ' + m[2]
                datetime.strptime(fecha_hora, '%d/%m/%Y - %H:%M')
            elif not solo_agenda:
                puntos = marcador(valor)
            partidos[i] = {'id': i, 'fecha_hora': fecha_hora,
                'local': equipo(celdas[0]), 'visitante': equipo(celdas[2]),
                'marcador_resultados': puntos, 'cuartos': [], **({'por_determinar': True} if sin_fecha else {})}
    if not partidos or len(partidos) > 1000:
        raise ValueError('Cantidad de partidos FEB fuera del alcance contrastado')
    tablas_resultados = r.find_all('table', id=lambda i: i and i.endswith(('jornadaDataGrid', 'proximaJornadaDataGrid')))
    if not tablas_resultados:
        raise ValueError('Página FEB sin tablas de resultados')
    for tabla in tablas_resultados:
        for fila in tabla.select('tr')[1:]:
            celdas = fila.find_all('td', recursive=False)
            if len(celdas) != 4:
                raise ValueError('Fila de resultados FEB incompleta')
            i = identidad(celdas[1].select_one('a[href]'), 'partido')
            if i not in partidos:
                raise ValueError('Resultados FEB fuera del calendario recogido')
            equipos = celdas[0].select('a[href]')
            if len(equipos) != 2 or [identidad(a, 'equipo') for a in equipos] != [
                    partidos[i][lado]['id'] for lado in ('local', 'visitante')]:
                raise ValueError('Participantes FEB discrepantes entre páginas')
            if texto(celdas[2]) == 'Por determinar':
                continue
            fecha_hora = texto(celdas[2]) + ' - ' + texto(celdas[3])
            datetime.strptime(fecha_hora, '%d/%m/%Y - %H:%M')
            partidos[i]['fecha_hora'] = fecha_hora
            partidos[i].pop('por_determinar', None)
            if not solo_agenda:
                partidos[i]['marcador_resultados'] = marcador(texto(celdas[1]))
    if solo_agenda:
        return {'version_muestra': 1, 'proveedor': 'feb', 'modo': 'agenda_html',
            'competicion': {'id': competicion, 'nombre': COMPETICIONES[competicion]},
            'edicion': edicion, 'fase': fase,
            'partidos': [{k: p[k] for k in ('id', 'fecha_hora', 'local', 'visitante', 'por_determinar') if k in p}
                         for p in partidos.values()]}
    tablas_clas = r.find_all('table', id=lambda i: i and i.endswith('clasificacionDataGrid'))
    if len(tablas_clas) != 1:
        raise ValueError('Clasificación FEB ausente o ambigua')
    tabla = tablas_clas[0]
    if [texto(th) for th in tabla.select('th')] != ['Po', 'Equipo', 'PJ', 'PG', 'PP', 'PF', 'PC', 'DIF', '%', 'R']:
        raise ValueError('Cambió la estructura de la clasificación FEB')
    filas = []
    metricas = ('partidos_jugados', 'victorias', 'derrotas', 'puntos_favor', 'puntos_contra', 'diferencia')
    for fila in tabla.select('tr')[1:]:
        celdas = fila.find_all('td', recursive=False)
        if len(celdas) != 10:
            raise ValueError('Fila de clasificación FEB incompleta')
        valores = {'baloncesto.' + codigo: int(texto(celdas[i + 2])) for i, codigo in enumerate(metricas)}
        valores['baloncesto.porcentaje_victorias'] = str(Decimal(texto(celdas[8]).removesuffix('%').replace(',', '.')))
        filas.append({**equipo(celdas[1]), 'posicion': int(texto(celdas[0])), 'metricas': valores})
    if not filas or len({f['id'] for f in filas}) != len(filas):
        raise ValueError('Clasificación FEB vacía o con equipos repetidos')
    return {'version_muestra': 1, 'proveedor': 'feb', 'modo': 'recogida_html',
        'url': calendario_url, 'competicion': {'id': competicion, 'nombre': COMPETICIONES[competicion]},
        'edicion': edicion, 'fase': fase, 'partidos': list(partidos.values()),
        'clasificacion': {'filas': filas}, 'fecha_captura_original': datetime.now(timezone.utc).date().isoformat(),
        'fragmentos': [{'url': calendario_url, 'texto': calendario}, {'url': resultados_url, 'texto': resultados}]}


if __name__ == '__main__':
    import argparse
    import json
    from pathlib import Path
    ap = argparse.ArgumentParser(description='Inventariar el menú y los selectores de una página FEB guardada; sin red')
    ap.add_argument('--entrada', required=True, help='HTML oficial guardado de calendario o resultados')
    args = ap.parse_args()
    print(json.dumps(catalogo(Path(args.entrada).read_text(encoding='utf-8')), ensure_ascii=False, indent=2))
