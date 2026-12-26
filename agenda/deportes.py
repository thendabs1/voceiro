"""Las colecciones deportivas de agenda: despacho de recogida e importación."""

from . import blacktop, espn, espn_baloncesto, espn_f1, espn_futbol, espn_tenis, feb, motogp, recogida



TIPOS_ESPN = {'tennis': 'tenis', 'soccer': 'futbol', 'basketball': 'baloncesto', 'racing': 'f1'}
COLECCIONES = {
    **{c: (TIPOS_ESPN[d], liga) for c, (d, liga) in espn.COLECCIONES.items()},
    **{c: ('feb', i) for i, c in feb.CODIGOS.items()},
    'ocblacktop-wrc': ('wrc', None),
    # Las tres categorías salen del mismo listado anual de MotoGP.
    'motogp': ('motogp', 'motogp'), 'moto2': ('motogp', 'moto2'), 'moto3': ('motogp', 'moto3'),
}


def importar(anterior, coleccion, pagina, observado, url=None, temporada=None):
    if coleccion not in COLECCIONES:
        raise ValueError('Colección deportiva desconocida')
    deporte, liga = COLECCIONES[coleccion]
    if deporte == 'tenis':
        return espn_tenis.importar_agenda(anterior, pagina, liga, observado, url)
    if deporte == 'futbol':
        return espn_futbol.importar(anterior, pagina, liga, observado, url)
    if deporte == 'baloncesto':
        return espn_baloncesto.importar(anterior, pagina, liga, observado, url)
    if deporte == 'feb':
        if not isinstance(pagina, dict) or (pagina.get('competicion') or {}).get('id') != liga:
            raise ValueError('Competición FEB distinta de la seleccionada')
        if temporada is not None and str((pagina.get('edicion') or {}).get('id')) != str(temporada):
            raise ValueError('Temporada FEB distinta de la seleccionada')
        return feb.importar_agenda(anterior, pagina, observado)
    if deporte == 'f1':
        return espn_f1.importar(anterior, pagina, observado, url)
    if deporte == 'motogp':
        return motogp.importar(anterior, pagina, observado, url, temporada, competicion=liga)
    return blacktop.importar(anterior, pagina, observado, url, temporada)


def recoger(coleccion, *, fecha=None, temporada=None):
    if coleccion not in COLECCIONES:
        raise ValueError('Colección deportiva desconocida')
    if coleccion in espn.COLECCIONES:
        if not fecha:
            raise ValueError('La recogida ESPN requiere una fecha explícita')
        return espn.recoger(coleccion, fecha)
    if not temporada:
        raise ValueError('La recogida requiere una temporada explícita')
    tipo, liga = COLECCIONES[coleccion]
    if tipo == 'feb':
        return recogida.feb(temporada, liga, solo_agenda=True), None
    return (motogp if tipo == 'motogp' else blacktop).recoger(temporada)
