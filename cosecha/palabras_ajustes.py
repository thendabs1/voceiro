"""Ajustes de los temas y del buscador de palabras: listas y umbrales.

Aquí se afina la SELECCIÓN (qué es un tema, qué se quita, cómo se nombra, qué
se une). El recuento de palabras.py no pasa por estas listas, así que un
cambio vale también para los días ya guardados. Reglas generales, no una por
cada caso suelto. Para ver qué entra y qué sale con un cambio:
`python scripts/examinar_palabras.py` (cosecha/README.md).
"""

import re


def _lista(texto):
    return frozenset(texto.split())


# Palabras gramaticales en castellano, catalán, gallego y euskera (sin tilde).
VACIAS = _lista("""
a al ante bajo cabe con contra de del desde durante en entre hacia hasta mediante para por segun
sin so sobre tras via el la los las lo un una unos unas y e o u ni que quien quienes cual cuales
cuyo cuya cuyos cuyas donde adonde cuando cuanto cuanta cuantos cuantas como porque pues aunque
mientras si no se su sus mi mis tu tus te me nos os le les yo el ella ellos ellas nosotros vosotros
usted ustedes ti ello este esta esto estos estas ese esa eso esos esas aquel aquella aquello aquellos
aquellas mas menos muy mucho mucha muchos muchas poco poca pocos pocas tan tanto tanta tantos tantas
tal tales todo toda todos todas otro otra otros otras mismo misma mismos mismas algo alguien algun
alguno alguna algunos algunas nada nadie ningun ninguno ninguna cada cualquier cualquiera ambos ambas
varios varias demas ya aun todavia tambien tampoco solo asi aqui ahi alli alla ahora entonces luego
antes despues siempre nunca jamas casi quiza quizas tal vez incluso ademas pero sino bien mal
es son era eran fue fueron ser sera seran seria serian sea sean siendo sido soy eres somos
esta estan estaba estaban estar estara estaran estuvo este esten estado estoy estamos
ha han he hemos has habia habian haber habra habran habria haya hayan hubo hay
hace hacen hacer hizo hicieron hara haran hecho haciendo hacia tiene tienen tener tenia tuvo tendra
tendran tengo tenemos va van voy vamos ir iba puede pueden poder podra podran podria podrian pudo puedo
debe deben deberia dice dicen decir dijo da dan dar dio quiere quieren
uno dos tres cuatro cinco seis siete ocho nueve diez cien mil millon millones primer primera
primero primeros primeras segundo segunda tercer tercera ultimo ultima ultimos ultimas nuevo nueva
nuevos nuevas gran grande grandes mejor mejores peor peores mayor mayores menor
hoy ayer manana dia dias ano anos mes meses semana semanas hora horas vez veces
els les amb per dels als no es seu seva seus seves aquest aquesta aquests aquestes aquell mes molt
molts molta moltes pero tot tota tots totes i un una uns unes o que qui com quan on perque sense fins
des cap entre sota son era ha han hi ho li ens us em et va van vaig sera seran esta estan te tenen
fa fan pot poden nou nova nous noves dia dies any anys avui dema ahir ja mai tambe nomes aixi
primer altres altre altra gran grans dos dues tres pel pels al cal sobre segons contra durant
os as do da dos das ao aos na no nas nos um unha uns unhas co coa cos coas polo pola polos polas
pero mais tamen seu sua seus suas este esta isto ese esa iso aquel non nin ou foi foron son ten
tenen ter sen ate dende desde onde cando xa novo nova novos novas moi ano anos dia dias hoxe onte
eta edo ere ez bai da dira du dute zuen ziren zen izan izango egin egingo dela duela dituzte ditu
hau hori bat bi hiru baina gabe arte baino berri urte urteko gaur atzo bere beren dio dugu
the of to in and for on with at by is it an or from as be are was
d l s n m t vs ii iii iv
""")

# Fórmulas que salen a diario o por temporada y no son noticia.
FORMULA = re.compile(
    r"\b(horoscopo|horoscop|tarot|santoral|que santo|sant del dia|euromillon\w*|bonoloto|"
    r"la primitiva|eurodreams|super ?once|cuponazo|cupon diario|triplex|eurojackpot|el gordo de la primitiva|"
    r"sudoku|crucigrama|pasatiempos|farmacias? de guardia|esquelas?|"
    r"donde ver|a que hora|que ver en|horario y (canal|donde)|canal y horario|"
    r"en directo|en vivo|ultima hora|en direct|minuto a minuto|"
    r"rebajad[oa]s?|chollos?|ofertas? (de|del|en) (amazon|lidl|aldi|carrefour|mediamarkt|dia)|"
    r"black friday|cupones|codigo promocional|"
    r"el tiempo (hoy|manana|en)|prevision del tiempo|precio de la luz (hoy|manana|por horas)|"
    r"portadas? (de|del) |vineta|frase del dia|cartas al director|programacion de tv)")

# Palabras que no dicen de qué va un titular: ni unen dos ni dan nombre.
MUDAS = _lista("""
directo vivo direct hora minuto video videos foto fotos imagen imagenes galeria podcast entrevista
opinion editorial noticia noticias titulares claves todas exclusiva exclusivo asi ultimas
lunes martes miercoles jueves viernes sabado domingo dilluns dimarts dimecres dijous divendres
dissabte diumenge luns mercores xoves venres enero febrero marzo abril mayo junio julio agosto
septiembre octubre noviembre diciembre desembre gener decembro xaneiro
euros euro persona personas persones gente numero parte caso casos cosa cosas forma manera tipo ver
""")

# Siglas de dos letras que sí nombran algo.
SIGLAS_CORTAS = _lista('ia pp ue iu')

# ─── Umbrales del recuento (tamaño, no criterio) ───
EXPR_MAX = 5            # palabras de una expresión, contando las de enlace
EXPR_TITULARES = 5      # titulares distintos en la ventana para existir
EXPR_ASOCIACION = 1.5   # log2(observado / esperado por azar) mínimo

# ─── Umbrales de los temas ───
DIAS_BASE = 14          # días anteriores con los que se compara
PARECIDO_SEMILLA = 0.35 # titular ↔ titular (coseno) para empezar un tema
PARECIDO_TITULAR = 0.30 # titular ↔ centro del tema para entrar en él
PARECIDO_TEMA = 0.40    # centro ↔ centro para ser la misma noticia
PARECIDO_FINAL = 0.30   # lo mismo, en el último repaso
PARECIDO_ANGULO = 0.20  # y si además comparten dos de las que mandan
MANDAN = 5              # cuántas palabras mandan en un tema
CENTRO = 25             # palabras que definen un tema
COMUN = 600             # una palabra en más titulares no basta para comparar dos
VUELTAS = 3             # repasos de unir y volver a repartir

ALZA = 4                # veces su media diaria para que una palabra «se dispare»
ALZA_TEXTOS = 15        # y titulares distintos ese día
PESO_NOMBRE = 1.3       # cuánto más pesa un nombre propio que otra palabra
TEMA_MEDIOS = 6         # medios distintos para ser tema
TEMA_TEXTOS = 4         # titulares distintos (no copias) para ser tema

TEMAS = 30              # temas que se publican por día
DE_SIEMPRE = 0.6        # si un día normal ya llega a esta parte, no es noticia
CUBRE = 0.25            # parte de los titulares que debe nombrar la etiqueta
CONCENTRA = 2           # veces lo que sale fuera para «se concentra en»
EJEMPLOS = 6            # titulares de ejemplo, de medios distintos
EJEMPLO_PALABRAS = 5    # un ejemplo más corto no explica nada

# ─── Umbrales de las etiquetas ───
PARTES = 3              # expresiones por etiqueta, como mucho
SEGUNDA = 0.35          # nota de las siguientes frente a la primera
COMPLETA = 0.5          # «Reyes» pasa a «Reyes Magos» si cubre esta parte
POR_PALABRA = 0.35      # premio por cada palabra de más en una expresión
SUSTANTIVO = 0.12       # proporción de veces tras un artículo para ser sustantivo

# ─── Umbrales del buscador ───
TROZOS = 256            # ficheros del índice
TROZOS_TITULARES = 512  # y de titulares por palabra (con 256, 300 KB cada uno)
MIN_TITULARES = 3       # titulares para que una palabra tenga ficha
TITULARES = 25          # los más recientes que se guardan de cada palabra
JUNTAS = 12             # compañeras por palabra
JUNTAS_MIN = 3          # titulares juntas, como poco
JUNTAS_VECES = 3        # y veces lo que tocaría por azar
CON = 8                 # expresiones que contienen la palabra
LISTA = 8000            # palabras para completar mientras se escribe
MEDIO_PALABRAS = 2      # titulares del medio para que la palabra vaya en su fichero
SECCIONES = 40          # secciones por medio, las mayores
SUGERENCIAS = ['vivienda', 'precio de la luz', 'inteligencia artificial', 'incendio', 'sanidad',
               'inmigración', 'empleo', 'sequía', 'turismo', 'violencia de género']
SUGERENCIAS_TEMAS = 8   # y las de los primeros temas del último día

# ─── Umbrales de lo propio (medidos en shared/estadisticas/comunidades.js) ───
COMPARA_MIN = 1000      # titulares para comparar un grupo o una comunidad
PROPIAS = 20            # palabras que se publican, como mucho
MEDIO_MIN = 300         # titulares de un medio para buscarle palabras propias
MEDIO_CASOS = 8         # casos de la palabra en el medio
MEDIO_TEXTOS = 4        # en titulares distintos: uno repetido a diario no vale
MEDIO_VENTAJA = 3       # desviaciones sobre el resto
COM_CASOS = 10          # lo mismo, por comunidad
COM_MEDIOS = 3          # medios que la usan (dos, si no hay más)
COM_UN_MEDIO = 2 / 3    # parte máxima de un solo medio
COM_VENTAJA = 4
COM_PESO = 0.8          # un medio con más titulares que esto ES la comunidad

# Artículos y posesivos que delatan un sustantivo detrás («lo» y «al» no).
DETERMINANTES = _lista("""
el la los las un una unos unas del su sus este esta estos estas ese esa mi tu nuestro nuestra
els les dels aquest aquesta aquests aquestes al als pel pels l d
o a os as do da dos das no na nos nas ao aos unha uns unhas polo pola seu sua
""")


ARTICULOS = _lista('el la los las un una unos unas els les os as unha')


def en_temas(grupo):
    """Los temas generales van sin la prensa deportiva: un domingo, con ella,
    ocho de los veinte primeros eran partidos (con ella fuera, cinco)."""
    return grupo != 'Deportes'


def en_ambito(grupo):
    """Medios que se cuentan: prensa de España, nacional, regional y deportiva."""
    return grupo in ('Nacional', 'Deportes') or grupo.startswith('Regional')
