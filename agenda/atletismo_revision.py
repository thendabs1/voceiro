"""Una sola lista de casos de atletismo por revisar, en un issue que la pasada reescribe.

Un caso es una competición, no una pareja de fichas. No une ni separa nada: enseña qué
hay que pegar en los registros. Lo decidido no vuelve a salir mientras no cambien sus datos.
"""
import argparse
from collections import Counter, defaultdict
from datetime import date
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
import re
import subprocess

from . import almacen, atletismo_coincidencias as coincidencias, atletismo_propuestas as propuestas, nucleo
from .atletismo_conciliacion import ORDEN, _comprobar, _dependencias, _partes, contradicha


def sede(e):
    sitio = e.get('lugar') or {}
    return sitio.get('municipio_literal') or sitio.get('city') or sitio.get('nombre') or 'sin dato'


def huella(caso):
    """Lo que usa el comparador, con su resultado: si cambia, el caso vuelve a revisión.

    Sin fechas de recogida ni de modificación de la fuente."""
    # Veredicto y revisión son decisiones sobre los datos, no datos: registrar una
    # conciliación nueva no devuelve a revisión un caso ya cerrado.
    comparacion = {k: v for k, v in (caso.get('comparacion') or {}).items()
                   if k not in ('veredicto', 'revision_identidad')}
    if 'version' in comparacion:
        # Una regla nueva solo devuelve a revisión lo que cambia de resultado. El 5
        # es la versión de las huellas ya guardadas en los issues.
        comparacion['version'] = 5
    datos = {'motivo': caso['motivo'], 'comparacion': comparacion or caso.get('comparacion'), 'citas': [
        # Con el ID estable: una renumeración no son datos nuevos ni reabre lo revisado.
        {k: e.get(k) for k in ('fuente', 'nombre', 'inicio', 'fin', 'url', 'lugar')} | {'id': coincidencias.id_estable(e)}
        | {'modalidades': sorted(coincidencias.modalidades(e)), 'enlaces': sorted(coincidencias.enlaces(e)),
           'alcance': coincidencias.alcance(e), 'dias': sorted(coincidencias.dias(e))}
        for e in caso['citas']]}
    return sha256(json.dumps(datos, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:24]


NOMBRES = {'rfea': 'RFEA', 'fga': 'FGA', 'fca': 'FCA', 'wa': 'WA'}
APARTADOS = (
    ('grupo', '¿Son la misma cita?',
     'Si lo son, pega el bloque del caso en `agenda/atletismo-conciliaciones.json`. Antes, comprueba que '
     'ninguna ficha es solo una parte de otra: eso va en `agenda/atletismo-separaciones.json`.'),
    ('conflicto', 'Citas ya unidas con datos que no casan',
     'Están juntas y sus fuentes se contradicen. Si es un error de una fuente, oculta el aviso. Si no son la '
     'misma cita, sepáralas en `agenda/atletismo-separaciones.json`.'),
    ('interno', 'Problemas dentro de una fuente',
     'Una misma fuente tiene dos fichas que parecen la misma, o que han quedado en la misma cita.'),
    ('wa', 'World Athletics', 'WA se recoge, pero no se publica: no corre prisa.'))

PROPUESTA = 'propuesta por '


def _con_registro(n):
    """El núcleo como quedaría con el registro aplicado, sin copiarlo entero.

    Lo decidido no es un caso, aunque la base aún no lo haya aplicado. Una entrada que
    contradice una separación no cuenta: tampoco se aplica (atletismo_conciliacion).
    """
    destinos = {(r['proveedor'], r['id_externo']): r['destino']['id'] for r in n['referencias'].values()
                if r['tipo_externo'] == 'competicion' and r['contexto'] == {} and r['destino']}
    raiz = {}

    def buscar(i):
        while i in raiz:
            i = raiz[i]
        return i

    for revision in coincidencias.revisiones_identidad():
        citadas = {f: destinos.get((f, str(i))) for f, i in revision['referencias'].items()}
        conservada = citadas.get(revision['conservar'])
        if not conservada or contradicha(revision, n):
            continue
        for d in filter(None, citadas.values()):
            if buscar(d) != buscar(conservada):
                raiz[buscar(d)] = buscar(conservada)
    return {**n, 'referencias': {
        k: {**r, 'destino': {**r['destino'], 'id': buscar(r['destino']['id'])}}
        if r['destino'] and r['destino']['id'] in raiz else r for k, r in n['referencias'].items()}}


def _pareja(a, b, motivo):
    """Con la misma clave y el mismo orden que `coincidencias.incidencias`."""
    citas = sorted((a, b), key=lambda c: (c['fuente'], coincidencias.id_estable(c)))
    par = [(c['fuente'], coincidencias.id_estable(c)) for c in citas]
    return {'clave': sha256(nucleo.json_canonico(par).encode()).hexdigest()[:24], 'citas': citas,
            'motivo': motivo, 'comparacion': coincidencias.comparar(*citas)}


def _separadas(n, unas, otras):
    """Alguna separación las aparta, también si cita un ID por el que una ficha renumerada ya pasó."""
    return any(contradicha({'referencias': {a['fuente']: a['id'], b['fuente']: b['id']}}, n)
               for a in unas for b in otras if a['fuente'] != b['fuente'])


def detectar(n):
    """Las parejas de fichas por revisar y lo que hace falta para agruparlas. Es la parte lenta."""
    if not n:
        return {'nucleo': None, 'parejas': [], 'fichas': {}, 'dependencias': {}}
    n = _con_registro(n)
    parejas = {p['clave']: p for p in coincidencias.incidencias(n) if p['citas'][0]['destino'] == p['citas'][1]['destino']
               or not _separadas(n, p['citas'][:1], p['citas'][1:])}
    retiradas = {(f, i) for f, d in n['fuentes'].items() for i in (d.get('ausencias') or {}).get('ids') or {}}
    vigentes = coincidencias.vigentes(n)
    fichas = defaultdict(list)
    for c in vigentes:
        fichas[c['destino']['id']].append(c)
    for p in propuestas.proponer(vigentes, retiradas):
        distintas = [(a, b) for a, b in combinations(p['citas'], 2) if a['destino'] != b['destino']]
        if not any(_separadas(n, fichas[a['destino']['id']], fichas[b['destino']['id']]) for a, b in distintas):
            for a, b in distintas:
                nueva = _pareja(a, b, PROPUESTA + p['regla'])
                parejas.setdefault(nueva['clave'], nueva)['propuesta'] = p
    return {'nucleo': n, 'parejas': [parejas[k] for k in sorted(parejas)], 'fichas': fichas,
            'dependencias': _dependencias(n) if parejas else {}}


def agrupar(datos, parejas):
    """Competiciones por revisar, cada una con todas sus fichas y las parejas que la señalan."""
    parejas = {p['clave']: p for p in parejas}
    raiz = {}

    def buscar(i):
        while raiz.setdefault(i, i) != i:
            i = raiz[i]
        return i

    def destinos(p):
        return [c['destino']['id'] for c in p['citas']]

    # WA no junta dos casos de las federaciones: se cuelga del que ya exista o va aparte.
    con_wa = {k for k, p in parejas.items() if any(c['fuente'] == 'wa' for c in p['citas'])}
    for k in sorted(parejas.keys() - con_wa):
        x, y = map(buscar, destinos(parejas[k]))
        raiz[max(x, y)] = min(x, y)
    propias = set(raiz)
    for k in sorted(con_wa):
        if not propias & set(destinos(parejas[k])):
            x, y = map(buscar, destinos(parejas[k]))
            raiz[max(x, y)] = min(x, y)
    grupos = defaultdict(list)
    for k in sorted(parejas):
        ids = destinos(parejas[k])
        grupos[min(map(buscar, propias & set(ids) or ids))].append(parejas[k])

    salida = []
    for grupo, lista in grupos.items():
        federadas = [p for p in lista if p['clave'] not in con_wa]
        if not federadas:
            apartado = 'wa'
        elif any(a['destino'] != b['destino'] and a['fuente'] != b['fuente'] for a, b in (p['citas'] for p in federadas)):
            apartado = 'grupo'
        elif any(a['fuente'] != b['fuente'] for a, b in (p['citas'] for p in federadas)):
            apartado = 'conflicto'
        else:
            apartado = 'interno'
        ids = {i for p in lista for i in destinos(p) if i not in propias or buscar(i) == grupo}
        citas = sorted((c for i in ids for c in datos['fichas'][i]),
                       key=lambda c: (ORDEN.index(c['fuente']), coincidencias.id_estable(c)))
        # Lo que se acepta al unir: las identidades de las federaciones, con todo lo que ya reúnan.
        unir = {i for p in federadas for i in destinos(p)} if apartado == 'grupo' else ids if apartado == 'wa' else set()
        salida.append({'apartado': apartado, 'citas': citas, 'parejas': lista,
                       'origenes': sorted({origen(p['propuesta']) for p in lista if 'propuesta' in p}),
                       'unir': [c for c in citas if c['destino']['id'] in unir] if len(unir) > 1 else []})
    orden = [a[0] for a in APARTADOS]
    return sorted(salida, key=lambda c: (orden.index(c['apartado']), c['citas'][0]['inicio'] or '',
                                         c['citas'][0]['nombre'], c['parejas'][0]['clave']))


def plano(texto):
    """Texto de una fuente dentro de una tabla de Markdown: ni marcas, ni menciones, ni referencias a issues."""
    texto = re.sub(r'\s+', ' ', str(texto)).strip().replace('&', '&amp;').replace('<', '&lt;')
    return re.sub(r'([\\`*_\[\]|~])', r'\\\1', texto).replace('@', '@\u200b').replace('#', '#\u200b')


def ficha(c):
    return f"{NOMBRES[c['fuente']]} {c['id']}"


def fechas(c):
    if not c['inicio'] or not c['fin']:
        return 'sin fecha'
    a, b = (date.fromisoformat(d) for d in (c['inicio'], c['fin']))
    corta = '' if a == b else f'{a:%d}-' if (a.year, a.month) == (b.year, b.month) else f'{a:%d/%m/%Y} a '
    return f'{corta}{b:%d/%m/%Y}'


NO_SE_PUEDE = 'No hay bloque que pegar, esto hay que mirarlo aparte: '


def titulo(caso):
    c = caso['citas'][0]
    nombre = c['nombre'] if len(c['nombre']) <= 150 else c['nombre'][:149] + '…'
    return f"{plano(nombre)} · {fechas(c)}"


def origen(propuesta):
    """De qué fichas sale una propuesta, aunque luego solo quede por decidir una de sus parejas."""
    primera, *resto = map(ficha, propuesta['citas'])
    if propuesta['regla'] == 'autoridad':
        return (f"{primera} es el único Campeonato de España propio de RFEA en esas fechas; {' y '.join(resto)}, los únicos "
                'que publican FCA y FGA, como reflejo de RFEA y de la misma modalidad.')
    return f'{primera} y {resto[0]} tienen las mismas fechas y una enlaza a la otra.'


def _impedimento(datos, entrada):
    """Por qué no se podría aplicar la entrada, o None. Pegada, haría fallar la pasada."""
    if s := contradicha(entrada, datos['nucleo']):
        return f"dos de ellas están separadas en `{s['id']}`"
    partes = _partes(datos['nucleo'], entrada)
    if not partes:
        return 'falta en la base alguna de las que cita el registro'
    try:
        _comprobar(datos['nucleo'], entrada, *partes, datos['dependencias'])
    except ValueError as e:
        return str(e)


def registro(caso, datos, hoy):
    """Lo que hay que pegar para aceptar el grupo, o por qué no se puede pegar tal cual."""
    citas = caso['unir']
    repetidas = [NOMBRES[f] for f, veces in Counter(c['fuente'] for c in citas).items() if veces > 1]
    if repetidas:
        return (f"Hay más de una ficha de {' y '.join(repetidas)}: no se puede unir todo. Mira si una reúne a las "
                'otras y regístralo en `agenda/atletismo-separaciones.json`.')
    alcances = [f"{ficha(a)} y {ficha(b)} ({'una es parte de la otra' if relacion == 'dentro_de' else 'no abarcan lo mismo'})"
                for a, b in combinations(citas, 2) if a['destino'] != b['destino']
                and (relacion := coincidencias.relacion_alcance(a, b)) in ('dentro_de', 'diferente')]
    if alcances:
        return ('No se unen, porque lo dicen sus propias fichas: ' + '; '.join(alcances) + '. Si una es parte de otra, '
                'apúntalo en `agenda/atletismo-separaciones.json`.')
    # A se parece a B y B a C, pero nadie dice que A sea C: una separación, por ejemplo, o un aviso ya oculto.
    enlazadas = {frozenset(c['destino']['id'] for c in p['citas']) for p in caso['parejas']}
    sueltas = [f'{ficha(a)} y {ficha(b)}' for a, b in combinations(citas, 2)
               if a['destino'] != b['destino'] and frozenset((a['destino']['id'], b['destino']['id'])) not in enlazadas]
    if sueltas:
        return ('No se parecen todas entre sí, o ya se ocultó el aviso de alguna pareja (' + '; '.join(sueltas) + '): decide '
                'cuáles van juntas antes de tocar el registro.')
    referencias = {c['fuente']: str(coincidencias.id_estable(c)) for c in citas}
    previas = [r for r in coincidencias.revisiones_identidad()
               if {(f, str(i)) for f, i in r['referencias'].items()} & set(referencias.items())]
    if previas:
        previa = {f: str(i) for f, i in previas[0]['referencias'].items()}
        faltan = {f: i for f, i in referencias.items() if f not in previa}
        if len(previas) > 1 or not faltan or not referencias.items() <= {**faltan, **previa}.items():
            return (NO_SE_PUEDE + 'el registro ya cita alguna de estas fichas en '
                    + ', '.join(f"`{r['id']}`" for r in previas) + ', y no basta con añadir las que faltan.')
        if motivo := _impedimento(datos, {**previas[0], 'referencias': {**previas[0]['referencias'], **faltan}}):
            return NO_SE_PUEDE + motivo + '.'
        return ('Una ficha solo puede estar en una entrada del registro: '
                f"añade `{json.dumps(faltan)[1:-1]}` a las referencias de `{previas[0]['id']}`.")
    entrada = {'id': '-'.join(f'{f}-{i}' for f, i in referencias.items()), 'referencias': referencias,
               'conservar': None,
               'revision': {'fecha': hoy, 'criterio': ' '.join(['Misma competición, revisada a mano.', *caso['origenes']]),
                            'evidencias': [c['url'] for c in citas if c.get('url')]}}
    # Se conserva la identidad que más fichas reúne; a igualdad, la de ámbito mayor. Si esa no
    # se puede (una ficha renumerada solo cabe en la conservada), la siguiente.
    reunidas, motivos = Counter(c['destino']['id'] for c in citas), []
    for c in sorted(citas, key=lambda c: (-reunidas[c['destino']['id']], ORDEN.index(c['fuente']))):
        entrada['conservar'] = c['fuente']
        motivos.append(_impedimento(datos, entrada))
        if not motivos[-1]:
            break
    else:
        return NO_SE_PUEDE + motivos[0] + '.'
    return '\n'.join([f"<details><summary>Si {', '.join(map(ficha, citas))} son la misma, pega esto</summary>", '', '```json',
                      json.dumps(entrada, ensure_ascii=False, indent=2).replace('<', '\\u003c'), '```', '', '</details>'])


def _marca(parejas):
    return '<!-- voceiro:atletismo-parejas:' + ','.join(f"{p['clave']}:{huella(p)}" for p in parejas) + ' -->'


def linea(caso, marca):
    """Un caso en una línea, con su casilla."""
    return f"- [{marca}] {titulo(caso)} ({', '.join(map(ficha, caso['citas']))}) {_marca(caso['parejas'])}"


def texto_caso(caso, datos, hoy):
    lineas = [f'### {titulo(caso)}', '', f"- [ ] Ocultar este aviso mientras no cambien los datos {_marca(caso['parejas'])}", '',
              '| Ficha | Nombre | Fechas | Sede |', '|---|---|---|---|']
    for c in caso['citas']:
        # Que ningún carácter de la dirección cierre el enlace o la celda.
        url = re.sub(r'[\s()<>|]', lambda m: f'%{ord(m[0]):02X}', c.get('url') or '')
        antes = f' (antes {coincidencias.id_estable(c)})' if coincidencias.id_estable(c) != c['id'] else ''
        lineas.append(f"| {f'[{ficha(c)}]({url})' if url.startswith('https://') else ficha(c)}{antes} "
                      f"| {plano(c['nombre'])} | {fechas(c)} | {plano(sede(c))} |")
    lineas.append('')
    lineas += ['- ' + o for o in caso['origenes']]
    for a, b, rotulo in propuestas.enlaces_directos(caso['citas']):
        lineas.append(f'- {ficha(a)} enlaza a {ficha(b)} («{plano(rotulo)}»).')
    for p in caso['parejas']:
        a, b = p['citas']
        motivos = p['comparacion'].get('motivos') or ['el nombre se parece poco' if p['motivo'].startswith(PROPUESTA) else p['motivo']]
        lineas.append(f"- {ficha(a)} y {ficha(b)}: {plano('; '.join(motivos))}.")
    if caso['unir']:
        lineas += ['', registro(caso, datos, hoy)]
    return '\n'.join(lineas)


# Lo que admite GitHub en un issue, y hasta dónde se llena con el detalle de los casos.
MAXIMO, TOPE = 65536, 60000
TITULO = 'Atletismo: lista de casos por revisar'
INICIO = '<!-- voceiro:atletismo-lista -->'
AVISO = ('Este texto se reescribe entero en cada cambio y solo conserva las casillas: **escribe tus notas en un '
         'comentario**.\n\nMarcar una casilla solo oculta el aviso. No deja apuntado que sean citas distintas: si más '
         'adelante sus datos coinciden del todo, se unirán solas. Si marcas o desmarcas una y el cambio desaparece, '
         'coincidió con una actualización: repítelo.')


def _parejas(texto):
    return dict(p.split(':') for p in re.findall(r'[a-f0-9]{24}:[a-f0-9]{24}', texto))


def leer(cuerpo):
    """(vistas, pendientes): {pareja: huella} de las casillas marcadas y sin marcar de un issue ya escrito."""
    vistas, pendientes = {}, {}
    for m in re.finditer(r'<!-- voceiro:atletismo-vistas:(.*?) -->', cuerpo or ''):
        vistas.update(_parejas(m[1]))
    for m in re.finditer(r'(?m)^\s*- \[([ xX])\].*?<!-- voceiro:atletismo-parejas:(.*?) -->', cuerpo or ''):
        (pendientes if m[1] == ' ' else vistas).update(_parejas(m[2]))
    return {k: v for k, v in vistas.items() if k not in pendientes}, pendientes


def componer(datos, cuerpo, cerradas, hoy):
    """(cuerpo nuevo, casos pendientes, casos nuevos) a partir de los casos y de lo que ya dice el issue.

    Se decide por parejas y se agrupa después: ocultar A-B no esconde una ficha C que llegue
    luego. `cerradas` son las que una persona decidió cerrando su issue antiguo.
    """
    vistas, previas = leer(cuerpo)
    huellas = {p['clave']: huella(p) for p in datos['parejas']}
    vistos = agrupar(datos, [p for p in datos['parejas'] if vistas.get(p['clave']) == huellas[p['clave']]])
    pendientes = agrupar(datos, [p for p in datos['parejas'] if huellas[p['clave']]
                                 not in (vistas.get(p['clave']), cerradas.get(p['clave']))])
    # Una lectura en la que no sale no olvida la decisión.
    otras = [f'{k}:{v}' for k, v in sorted(vistas.items()) if k not in huellas]
    final = []
    if vistos:
        final += [f'<details><summary>Avisos ocultos: {len(vistos)}</summary>', '',
                  'Desmarca uno para que vuelva a la lista; si el issue está cerrado, reábrelo.', '',
                  *(linea(c, 'x') for c in vistos), '', '</details>', '']
    if otras:
        final += ['<!-- voceiro:atletismo-vistas:' + ','.join(otras) + ' -->', '']
    # Todos salen: con su detalle los que quepan y los demás en una línea.
    breves = [linea(c, ' ') for c in pendientes]
    libre = TOPE - 3000 - len('\n'.join([*final, *breves]))
    cuerpos, sin_detalle = defaultdict(list), []
    for caso, breve in zip(pendientes, breves):
        texto = texto_caso(caso, datos, hoy)
        if len(texto) - len(breve) > libre:
            sin_detalle.append(breve)
            continue
        libre -= len(texto) - len(breve)
        cuerpos[caso['apartado']].append(texto)
    lineas = [INICIO, f'**{len(pendientes)} por revisar.** ' + (
        'La lista se actualiza sola con cada pasada: un caso resuelto en los registros desaparece.'
        if pendientes else 'Nada pendiente. Este issue se reabre si aparece un caso.'), '', AVISO, '']
    for clave, nombre, ayuda in APARTADOS:
        if not cuerpos[clave]:
            continue
        cabecera = f'{nombre} ({len(cuerpos[clave])})'
        lineas += (['<details><summary>' + cabecera + '</summary>'] if clave == 'wa' else ['## ' + cabecera])
        lineas += ['', ayuda, '', '\n\n'.join(cuerpos[clave]), '', *(['</details>', ''] if clave == 'wa' else [])]
    if sin_detalle:
        lineas += [f'## Sin sitio para el detalle ({len(sin_detalle)})', '', 'Saldrá al resolver otros.', '', *sin_detalle, '']
    nuevos = [c for c in pendientes if any(previas.get(p['clave']) != huellas[p['clave']] for p in c['parejas'])]
    texto = '\n'.join([*lineas, *final])
    if len(texto) > MAXIMO:
        raise ValueError(f'La lista no cabe en un issue: {len(pendientes)} casos y {len(vistos)} ocultos')
    return texto, pendientes, nuevos


def _sin_fecha(texto):
    """La fecha propuesta para el registro cambia cada día: por sí sola no es motivo para escribir."""
    return re.sub(r'("fecha": ")\d{4}-\d{2}-\d{2}', r'\1', texto.replace('\r\n', '\n')).strip()


def _gh(argumentos, entrada=None):
    return subprocess.run(['gh', *argumentos], input=entrada, check=True,
                          capture_output=True, text=True, encoding='utf-8', timeout=120).stdout


def _api(metodo, ruta, datos=None):
    # JSON por stdin y argumentos separados: ningún texto de las fuentes se
    # interpreta como shell, opciones de gh o plantilla de comandos.
    if datos is None:
        return json.loads(_gh(['api', ruta]))
    return json.loads(_gh(['api', '--method', metodo, ruta, '--input', '-'], json.dumps(datos, ensure_ascii=False)))


def _issues(repo):
    """Issues abiertos por la pasada: cualquiera puede copiar una marca o el título en otro.

    Listado paginado, no el buscador de GitHub (puede tardar en indexar)."""
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo):
        raise ValueError('Repositorio inválido')
    paginas = json.loads(_gh(['api', '--paginate', '--slurp', f'repos/{repo}/issues?state=all&per_page=100']))
    return [i for pagina in paginas for i in pagina if 'pull_request' not in i
            and (i.get('user') or {}).get('login') == 'github-actions[bot]']


def _cerradas(issues):
    """{pareja: huella} que alguien decidió cerrando su issue, de cuando había uno por pareja.

    Vale mientras no cambien los datos. La pasada cerraba los suyos con la huella a ceros."""
    return {clave: previa[1] for i in issues if i.get('state') == 'closed'
            if (previa := re.search(r'<!-- voceiro:atletismo-huella:([a-f0-9]{24}) -->', i.get('body') or ''))
            for clave in re.findall(r'<!-- voceiro:atletismo:([a-f0-9]{24}) -->', i['body'])}


def enviar(datos, repo, hoy=None, simular=False):
    """Escribe la lista en su issue, y solo si cambia.

    El issue se reconoce por su marca o por su título, abierto o cerrado: si una
    escritura queda a medias, la siguiente pasada lo encuentra y no crea otro. Está
    abierto cuando hay casos nuevos y se cierra al quedarse sin ellos; si alguien lo
    cierra con casos dentro, sigue cerrado hasta que haya uno nuevo. GitHub no deja
    escribir solo si nadie ha tocado el issue: se relee justo antes, y una casilla
    marcada o desmarcada en esos pocos segundos vuelve a como estaba.
    """
    hoy = hoy or date.today().isoformat()
    issues = _issues(repo)
    cerradas = _cerradas(issues)
    propios = [i for i in issues if INICIO in (i.get('body') or '') or i.get('title') == TITULO]
    if not propios:
        cuerpo, pendientes, _ = componer(datos, None, cerradas, hoy)
        informe = {'estado': 'creada' if pendientes else 'sin casos', 'pendientes': len(pendientes), 'nuevos': len(pendientes)}
        if pendientes and simular:
            informe['cuerpo'] = cuerpo
        elif pendientes:
            informe['url'] = _api('POST', f'repos/{repo}/issues', {'title': TITULO, 'body': cuerpo})['html_url']
        return informe
    issue = min(propios, key=lambda i: i['number'])
    ruta = f"repos/{repo}/issues/{int(issue['number'])}"
    for fresco in (False, True):
        # Se vuelve a leer justo antes de escribir: alguien puede estar marcando casillas.
        if fresco:
            if nuevos and not simular:
                # Editar un issue no avisa a nadie; un comentario, sí. Va antes: si algo falla después, se
                # repite en la siguiente pasada, y un aviso repetido es mejor que uno perdido.
                _api('POST', ruta + '/comments', {'body': '\n'.join([
                    'Casos nuevos o con datos distintos:', '', *('- ' + titulo(c) for c in nuevos[:50]),
                    *([f'- Y {len(nuevos) - 50} más, en la lista.'] if len(nuevos) > 50 else [])])})
            issue = _api('GET', ruta)
        cuerpo, pendientes, nuevos = componer(datos, issue.get('body'), cerradas, hoy)
        informe = {'estado': 'sin cambios', 'url': issue['html_url'], 'pendientes': len(pendientes), 'nuevos': len(nuevos)}
        if _sin_fecha(cuerpo) == _sin_fecha(issue.get('body') or ''):
            return informe
    informe['estado'] = 'actualizada'
    if simular:
        return {**informe, 'cuerpo': cuerpo}
    cambio = {'body': cuerpo}
    if not pendientes and issue['state'] == 'open':
        cambio['state'] = 'closed'
    elif nuevos and issue['state'] == 'closed':
        cambio['state'] = 'open'
    _api('PATCH', ruta, cambio)
    return informe


def completo(n):
    return {'rfea', 'fga', 'fca'} <= {c['fuente'] for c in coincidencias.actuales(n)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    origen = ap.add_mutually_exclusive_group(required=True)
    origen.add_argument('--nucleo', help='Exportación local v2')
    origen.add_argument('--db', help='Base SQLite dedicada')
    origen.add_argument('--turso', action='store_true')
    ap.add_argument('--salida', help='Guardar la lista en un fichero local, sin mirar GitHub')
    ap.add_argument('--issues', action='store_true', help='Poner al día el issue de la lista (requiere gh autenticado)')
    ap.add_argument('--repo', help='OWNER/REPO del issue')
    ap.add_argument('--simular', action='store_true', help='Consultar GitHub sin escribir')
    args = ap.parse_args(argv)
    if args.issues and not args.repo:
        ap.error('--issues requiere --repo')
    if args.nucleo:
        n = json.loads(Path(args.nucleo).read_text(encoding='utf-8'))
    elif args.turso:
        from .turso import abrir
        n = (abrir().cargar() or {}).get('nucleo')
    else:
        with almacen.abrir(args.db) as db:
            n = (almacen.cargar(db) or {}).get('nucleo')
    datos = detectar(n)
    informe = {'casos': len(agrupar(datos, datos['parejas']))}
    if args.salida:
        Path(args.salida).write_text(componer(datos, None, {}, date.today().isoformat())[0] + '\n', encoding='utf-8')
    if args.issues:
        # Sin las tres federaciones a la vista, que un caso falte no dice que esté resuelto.
        informe['lista'] = enviar(datos, args.repo, simular=args.simular) if completo(n) else {'estado': 'faltan federaciones'}
    print(json.dumps(informe, ensure_ascii=False))


if __name__ == '__main__':
    main()
