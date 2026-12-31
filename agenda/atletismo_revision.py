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
from .atletismo_conciliacion import ORDEN, contradicha


def marcador(clave):
    return '<!-- voceiro:atletismo:' + clave + ' -->'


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


def marcador_huella(valor):
    return '<!-- voceiro:atletismo-huella:' + valor + ' -->'


# Huella de un issue por pareja que cerró la pasada, no una persona: no decide nada.
CERRADO = '0' * 24

NOMBRES = {'rfea': 'RFEA', 'fga': 'FGA', 'fca': 'FCA', 'wa': 'WA'}
APARTADOS = (
    ('grupo', '¿Son la misma cita?',
     'Si lo son, pega el bloque del caso en `agenda/atletismo-conciliaciones.json`. Antes, comprueba que '
     'ninguna ficha es solo una parte de otra: eso va en `agenda/atletismo-separaciones.json`.'),
    ('conflicto', 'Citas ya unidas con datos que no casan',
     'Están juntas y sus fuentes se contradicen. Si es un error de una fuente, marca la casilla. Si no son la '
     'misma cita, sepáralas en `agenda/atletismo-separaciones.json`.'),
    ('interno', 'Problemas dentro de una fuente',
     'Una misma fuente tiene dos fichas que parecen la misma, o que han quedado en la misma cita.'),
    ('wa', 'World Athletics', 'WA se recoge, pero no se publica: no corre prisa.'))


PROPUESTA = 'propuesta por '
CASILLA = {'grupo': 'No son la misma, o no hay nada que hacer', 'conflicto': 'Están bien juntas',
           'interno': 'Ya visto', 'wa': 'Ya visto'}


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


def casos(n):
    """Competiciones por revisar, cada una con todas sus fichas y las parejas que la señalan."""
    if not n:
        return []
    n = _con_registro(n)
    parejas = {p['clave']: p for p in coincidencias.incidencias(n)}
    retiradas = {(f, i) for f, d in n['fuentes'].items() for i in (d.get('ausencias') or {}).get('ids') or {}}
    vigentes = coincidencias.vigentes(n)
    reglas = {}
    for p in propuestas.proponer([c for c in vigentes if (c['fuente'], c['id']) not in retiradas]):
        for a, b in combinations(p['citas'], 2):
            if a['destino'] != b['destino']:
                nueva = _pareja(a, b, PROPUESTA + p['regla'])
                parejas.setdefault(nueva['clave'], nueva)
                reglas[nueva['clave']] = p['regla']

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
    grupos, identidades = defaultdict(list), defaultdict(list)
    for k in sorted(parejas):
        ids = destinos(parejas[k])
        grupos[min(map(buscar, propias & set(ids) or ids))].append(parejas[k])
    for c in vigentes:
        identidades[c['destino']['id']].append(c)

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
        citas = sorted((c for i in ids for c in identidades[i]),
                       key=lambda c: (ORDEN.index(c['fuente']), coincidencias.id_estable(c)))
        # Lo que se acepta al unir: las identidades de las federaciones, con todo lo que ya reúnan.
        unir = {i for p in federadas for i in destinos(p)} if apartado == 'grupo' else ids if apartado == 'wa' else set()
        salida.append({'apartado': apartado, 'citas': citas, 'parejas': lista,
                       'reglas': sorted({reglas[p['clave']] for p in lista if p['clave'] in reglas}),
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


def titulo(caso):
    c = caso['citas'][0]
    return f"{plano(c['nombre'])} · {fechas(c)}"


def registro(caso, hoy):
    """Lo que hay que pegar para aceptar el grupo, o por qué no se puede pegar tal cual."""
    citas = caso['unir']
    repetidas = [NOMBRES[f] for f, veces in Counter(c['fuente'] for c in citas).items() if veces > 1]
    if repetidas:
        return (f"Hay más de una ficha de {' y '.join(repetidas)}: no se puede unir todo. Mira si una reúne a las "
                'otras y regístralo en `agenda/atletismo-separaciones.json`.')
    # A se parece a B y B a C, pero nadie dice que A sea C: una separación, por ejemplo, o alguien que ya lo descartó.
    enlazadas = {frozenset(c['destino']['id'] for c in p['citas']) for p in caso['parejas']}
    sueltas = [f'{ficha(a)} y {ficha(b)}' for a, b in combinations(citas, 2)
               if a['destino'] != b['destino'] and frozenset((a['destino']['id'], b['destino']['id'])) not in enlazadas]
    if sueltas:
        return ('No se parecen todas entre sí o ya se descartó alguna pareja (' + '; '.join(sueltas) + '): decide '
                'cuáles van juntas antes de tocar el registro.')
    referencias = {c['fuente']: str(coincidencias.id_estable(c)) for c in citas}
    previas = [r for r in coincidencias.revisiones_identidad()
               if {(f, str(i)) for f, i in r['referencias'].items()} & set(referencias.items())]
    if previas:
        ya = {f for r in previas for f in r['referencias']}
        faltan = {f: i for f, i in referencias.items() if f not in ya}
        return ('Una ficha solo puede estar en una entrada del registro: '
                + (f"añade `{json.dumps(faltan)[1:-1]}` a las referencias de `{previas[0]['id']}`."
                   if len(previas) == 1 and faltan else
                   'reúne en una estas: ' + ', '.join(f"`{r['id']}`" for r in previas) + '.'))
    # Se conserva la identidad que más fichas reúne; a igualdad, la de ámbito mayor.
    reunidas = Counter(c['destino']['id'] for c in citas)
    conservar = min(citas, key=lambda c: (-reunidas[c['destino']['id']], ORDEN.index(c['fuente'])))['fuente']
    motivo = {'autoridad': 'Único Campeonato de España de RFEA en esas fechas; FCA y FGA publican uno cada una, como '
                           'reflejo de RFEA y de la misma modalidad.',
              'enlace': 'Una ficha enlaza a la otra y tienen las mismas fechas.'}
    entrada = {'id': '-'.join(f'{f}-{i}' for f, i in referencias.items()), 'referencias': referencias,
               'conservar': conservar,
               'revision': {'fecha': hoy, 'criterio': 'Misma competición, revisada a mano. '
                            + ' '.join(motivo[r] for r in caso['reglas']),
                            'evidencias': [c['url'] for c in citas if c.get('url')]}}
    entrada['revision']['criterio'] = entrada['revision']['criterio'].strip()
    return '\n'.join(['<details><summary>Si son la misma, pega esto</summary>', '', '```json',
                      json.dumps(entrada, ensure_ascii=False, indent=2).replace('<', '\\u003c'), '```', '', '</details>'])


def _marca(parejas):
    return '<!-- voceiro:atletismo-parejas:' + ','.join(f"{p['clave']}:{huella(p)}" for p in parejas) + ' -->'


def texto_caso(caso, hoy):
    lineas = [f'### {titulo(caso)}', '', f"- [ ] {CASILLA[caso['apartado']]}: no enseñarlo más {_marca(caso['parejas'])}", '',
              '| Ficha | Nombre | Fechas | Sede |', '|---|---|---|---|']
    for c in caso['citas']:
        # Que ningún carácter de la dirección cierre el enlace o la celda.
        url = re.sub(r'[\s()<>|]', lambda m: f'%{ord(m[0]):02X}', c.get('url') or '')
        antes = f' (antes {coincidencias.id_estable(c)})' if coincidencias.id_estable(c) != c['id'] else ''
        lineas.append(f"| {f'[{ficha(c)}]({url})' if url.startswith('https://') else ficha(c)}{antes} "
                      f"| {plano(c['nombre'])} | {fechas(c)} | {plano(sede(c))} |")
    lineas.append('')
    if 'autoridad' in caso['reglas']:
        lineas.append('- Es el único Campeonato de España de RFEA en esas fechas, y FCA y FGA publican uno cada una '
                      'como reflejo suyo, de la misma modalidad.')
    for a, b, rotulo in propuestas.enlaces_directos(caso['citas']):
        lineas.append(f'- {ficha(a)} enlaza a {ficha(b)} («{plano(rotulo)}»).')
    for p in caso['parejas']:
        a, b = p['citas']
        motivos = p['comparacion'].get('motivos') or ['el nombre se parece poco' if p['motivo'].startswith(PROPUESTA) else p['motivo']]
        lineas.append(f"- {ficha(a)} y {ficha(b)}: {plano('; '.join(motivos))}.")
    if caso['unir']:
        lineas += ['', registro(caso, hoy)]
    if caso['apartado'] != 'wa' and any(c['fuente'] == 'wa' for p in caso['parejas'] for c in p['citas']):
        lineas += ['', 'La ficha de WA solo se parece: añádela al registro si también lo compruebas.']
    return '\n'.join(lineas)


# El tope de GitHub son 65.536 caracteres por issue; se cuenta también lo escrito a mano.
TOPE = 60000
TITULO = 'Atletismo: lista de casos por revisar'
INICIO, FIN = '<!-- voceiro:atletismo-lista:inicio -->', '<!-- voceiro:atletismo-lista:fin -->'
PIE = ('\n\n---\n**Notas a mano.** Escribe debajo de esta línea (o en un comentario): la lista de arriba se '
       'reescribe entera y ahí solo se conservan las casillas.\n')


def _parejas(texto):
    return dict(p.split(':') for p in re.findall(r'[a-f0-9]{24}:[a-f0-9]{24}', texto))


def leer(cuerpo):
    """(vistas, pendientes, antes, después) de un issue ya escrito."""
    cuerpo = (cuerpo or '').replace('\r\n', '\n')
    entero = cuerpo.count(INICIO) == cuerpo.count(FIN) == 1 and cuerpo.index(INICIO) < cuerpo.index(FIN)
    if entero:
        antes, resto = cuerpo.split(INICIO)
        bloque, despues = resto.split(FIN)
    else:
        # Alguien ha tocado las marcas: todo se trata como escrito a mano y queda debajo de la lista nueva.
        antes, bloque = '', cuerpo
        despues = PIE + re.sub(r'<!-- voceiro:atletismo-(?:lista|parejas|vistas):.*?-->', '', cuerpo) if cuerpo else PIE
    vistas, pendientes = {}, {}
    for m in re.finditer(r'<!-- voceiro:atletismo-vistas:(.*?) -->', bloque):
        vistas.update(_parejas(m[1]))
    for m in re.finditer(r'(?m)^\s*- \[([ xX])\].*?<!-- voceiro:atletismo-parejas:(.*?) -->', bloque):
        for clave, valor in _parejas(m[2]).items():
            if m[1] == ' ':
                pendientes[clave] = valor
                vistas.pop(clave, None)
            else:
                vistas[clave] = valor
    return vistas, pendientes, antes, despues


def componer(lista, cuerpo, cerradas, hoy):
    """(cuerpo nuevo, casos pendientes, casos nuevos) a partir de los casos y de lo que ya dice el issue.

    `cerradas` son las parejas que una persona decidió cerrando su issue antiguo.
    """
    vistas, previas, antes, despues = leer(cuerpo)
    pendientes, apartados, calladas, vivas = [], [], [], set()
    for caso in lista:
        abiertas = [p for p in caso['parejas'] if huella(p) not in (vistas.get(p['clave']), cerradas.get(p['clave']))]
        marcadas = [p for p in caso['parejas'] if vistas.get(p['clave']) == huella(p)]
        # Si alguien decidió una pareja, no se insiste en unirla con el resto por la regla.
        insiste = len(abiertas) < len(caso['parejas']) and all(p['motivo'].startswith(PROPUESTA) for p in abiertas)
        if abiertas and not insiste:
            pendientes.append({**caso, 'parejas': abiertas})
        elif marcadas:
            apartados.append({**caso, 'parejas': marcadas})
            vivas |= {p['clave'] for p in marcadas}
        elif abiertas:
            calladas.append(caso)
    otras = {k: v for k, v in sorted(vistas.items()) if k not in vivas
             and not any(k == p['clave'] for c in pendientes for p in c['parejas'])}
    final = []
    if apartados:
        final += ['<details><summary>Vistos: ' + str(len(apartados)) + '</summary>', '',
                  'Desmarca uno para que vuelva a la lista.', '',
                  *(f"- [x] {titulo(c)} ({', '.join(map(ficha, c['citas']))}) {_marca(c['parejas'])}" for c in apartados),
                  '', '</details>', '']
    if calladas:
        final += ['No se proponen, porque alguien cerró ya el aviso de una de sus parejas: '
                  + '; '.join(', '.join(map(ficha, c['citas'])) for c in calladas) + '.', '']
    if otras:
        final += ['<!-- voceiro:atletismo-vistas:' + ','.join(f'{k}:{v}' for k, v in otras.items()) + ' -->', '']
    libre = TOPE - len(antes) - len(despues) - len('\n'.join(final)) - 2000
    cuerpos, mostrados = defaultdict(list), []
    for caso in pendientes:
        texto = texto_caso(caso, hoy)
        libre -= len(texto) + 2
        if libre < 0:
            break
        cuerpos[caso['apartado']].append(texto)
        mostrados.append(caso)
    lineas = [INICIO, f'**{len(pendientes)} por revisar.** ' + (
        'La lista se actualiza sola con cada pasada: un caso resuelto en los registros desaparece.'
        if pendientes else 'Nada pendiente. Este issue se reabre si aparece un caso.'), '']
    for clave, nombre, ayuda in APARTADOS:
        if not cuerpos[clave]:
            continue
        cabecera = f'{nombre} ({len(cuerpos[clave])})'
        lineas += (['<details><summary>' + cabecera + '</summary>'] if clave == 'wa' else ['## ' + cabecera])
        lineas += ['', ayuda, '', '\n\n'.join(cuerpos[clave]), '', *(['</details>', ''] if clave == 'wa' else [])]
    if len(mostrados) < len(pendientes):
        lineas += [f'No caben {len(pendientes) - len(mostrados)} casos más: saldrán al resolver estos.', '']
    nuevos = [c for c in mostrados if any(previas.get(p['clave']) != huella(p) for p in c['parejas'])]
    return antes + '\n'.join([*lineas, *final, FIN]) + despues, pendientes, nuevos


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
    """Issues de quien puede escribir en el repositorio: es público y cualquiera puede copiar una marca.

    Listado paginado, no el buscador de GitHub (puede tardar en indexar)."""
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo):
        raise ValueError('Repositorio inválido')
    paginas = json.loads(_gh(['api', '--paginate', '--slurp', f'repos/{repo}/issues?state=all&per_page=100']))
    return [i for pagina in paginas for i in pagina if 'pull_request' not in i
            and ((i.get('user') or {}).get('login') == 'github-actions[bot]'
                 or i.get('author_association') in ('OWNER', 'MEMBER', 'COLLABORATOR'))]


def _antiguos(issues):
    """[(issue, {pareja: huella})] de los issues por pareja de antes de la lista; huella None si no la lleva."""
    salida = []
    for i in issues:
        texto = i.get('body') or ''
        previa = re.search(r'<!-- voceiro:atletismo-huella:([a-f0-9]{24}) -->', texto)
        claves = re.findall(r'<!-- voceiro:atletismo:([a-f0-9]{24}) -->', texto)
        if claves:
            salida.append((i, {k: previa and previa[1] for k in claves}))
    return salida


def enviar(lista, repo, hoy=None, simular=False):
    """Escribe la lista en su issue, y solo si cambia.

    El issue se reconoce por su marca o por su título, abierto o cerrado: si una
    escritura queda a medias, la siguiente pasada lo encuentra y no crea otro. Está
    abierto cuando hay casos nuevos y se cierra al quedarse sin ellos; si alguien lo
    cierra con casos dentro, sigue cerrado hasta que haya uno nuevo.
    """
    hoy = hoy or date.today().isoformat()
    issues = _issues(repo)
    # El cierre a mano de un issue por pareja sigue valiendo con los mismos datos.
    cerradas = {k: h for i, claves in _antiguos(issues) if i.get('state') == 'closed'
                for k, h in claves.items() if h}
    propios = [i for i in issues if INICIO in (i.get('body') or '') or i.get('title') == TITULO]
    if not propios:
        cuerpo, pendientes, _ = componer(lista, None, cerradas, hoy)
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
            issue = _api('GET', ruta)
        cuerpo, pendientes, nuevos = componer(lista, issue.get('body'), cerradas, hoy)
        informe = {'estado': 'sin cambios', 'url': issue['html_url'], 'pendientes': len(pendientes), 'nuevos': len(nuevos)}
        if _sin_fecha(cuerpo) == _sin_fecha(issue.get('body') or ''):
            return informe
    informe['estado'] = 'actualizada'
    if simular:
        return {**informe, 'cuerpo': cuerpo}
    datos = {'body': cuerpo}
    if not pendientes and issue['state'] == 'open':
        datos['state'] = 'closed'
    elif nuevos and issue['state'] == 'closed':
        datos['state'] = 'open'
    _api('PATCH', ruta, datos)
    if nuevos:
        # Editar un issue no avisa a nadie; un comentario, sí.
        _api('POST', ruta + '/comments', {'body': 'Casos nuevos o con datos distintos:\n\n'
                                         + '\n'.join('- ' + titulo(c) for c in nuevos)})
    return informe


def cerrar_antiguos(repo, limite=20, simular=False):
    """Cierra los issues por pareja que sigan abiertos. No lo hace la pasada: se pide a mano, una vez.

    Quedan con la huella de cierre automático, para que no cuenten como decisión de nadie:
    si el caso sigue vivo, está en la lista. Los que abrió alguien a mano, sin huella, no se tocan.
    """
    issues = _issues(repo)
    abiertos = [i for i, claves in _antiguos(issues) if i.get('state') == 'open' and all(claves.values())]
    lista = next((i for i in issues if INICIO in (i.get('body') or '')), None)
    if not simular and abiertos and not lista:
        raise ValueError('Antes de cerrar los issues por pareja tiene que existir la lista')
    if not simular:
        for i in abiertos[:limite]:
            ruta = f"repos/{repo}/issues/{int(i['number'])}"
            # Primero el cierre: si falla a medias, repetir la orden no duplica el comentario.
            _api('PATCH', ruta, {'state': 'closed', 'body': re.sub(
                r'(<!-- voceiro:atletismo-huella:)[a-f0-9]{24}', r'\g<1>' + CERRADO, i['body'])})
            _api('POST', ruta + '/comments', {'body': 'Los casos de atletismo se revisan ahora en una sola lista: '
                                             f"#{int(lista['number'])}. Si este sigue pendiente, está ahí."})
    return {'cerrados' if not simular else 'se cerrarían': [i['html_url'] for i in abiertos[:limite]],
            'quedan': max(0, len(abiertos) - limite)}


def completo(n):
    return {'rfea', 'fga', 'fca'} <= {c['fuente'] for c in coincidencias.actuales(n)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    origen = ap.add_mutually_exclusive_group(required=True)
    origen.add_argument('--nucleo', help='Exportación local v2')
    origen.add_argument('--db', help='Base SQLite dedicada')
    origen.add_argument('--turso', action='store_true')
    origen.add_argument('--cerrar-antiguos', action='store_true', help='Cerrar los issues por pareja aún abiertos')
    ap.add_argument('--salida', help='Guardar la lista en un fichero local, sin mirar GitHub')
    ap.add_argument('--issues', action='store_true', help='Poner al día el issue de la lista (requiere gh autenticado)')
    ap.add_argument('--repo', help='OWNER/REPO del issue')
    ap.add_argument('--simular', action='store_true', help='Consultar GitHub sin escribir')
    args = ap.parse_args(argv)
    if (args.issues or args.cerrar_antiguos) and not args.repo:
        ap.error('--issues y --cerrar-antiguos requieren --repo')
    if args.cerrar_antiguos:
        print(json.dumps(cerrar_antiguos(args.repo, simular=args.simular), ensure_ascii=False))
        return
    if args.nucleo:
        n = json.loads(Path(args.nucleo).read_text(encoding='utf-8'))
    elif args.turso:
        from .turso import abrir
        n = (abrir().cargar() or {}).get('nucleo')
    else:
        with almacen.abrir(args.db) as db:
            n = (almacen.cargar(db) or {}).get('nucleo')
    lista = casos(n)
    informe = {'casos': len(lista)}
    if args.salida:
        Path(args.salida).write_text(componer(lista, None, {}, date.today().isoformat())[0] + '\n', encoding='utf-8')
    if args.issues:
        # Sin las tres federaciones a la vista, que un caso falte no dice que esté resuelto.
        informe['lista'] = enviar(lista, args.repo, simular=args.simular) if completo(n) else {'estado': 'faltan federaciones'}
    print(json.dumps(informe, ensure_ascii=False))


if __name__ == '__main__':
    main()
