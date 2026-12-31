# Interfaz

## Construcción

`plantilla.html` contiene el HTML y el arranque temprano del tema.
`python3 scripts/generar_front.py` genera los archivos que se sirven en Pages:

- `app/*.js`, por orden de nombre, se ensamblan en `public/app.js`.
- `estilos/*.css` y `shared/tema/paleta.css` se ensamblan en `public/estilos.css`.
- `idiomas/*.js` se publican como módulos independientes en `public/idiomas/`.
- Los módulos de `shared/` se copian a `public/`.

Las piezas de `app/` comparten ámbito y conservan el orden de inicialización;
son secciones de una aplicación, como las de `lector/src/`. Un cambio de este
modelo requiere hacer explícitas sus dependencias. Los imports de esas piezas
se resuelven desde el `app.js` publicado, no desde el directorio de las fuentes.

«Ver titulares anteriores» amplía manualmente el archivo de un único medio
elegido en la búsqueda (`medio:` o `web:`), en tramos de siete entradas de días
del manifest y respetando los filtros. Grupos y modos conservan su carga
inicial, sin ampliación manual. El scroll solo muestra titulares ya descargados.
Un fallo de descarga conserva el cursor y permite reintentar; los 404 de los
ficheros de medio se consideran días sin titulares. La ampliación respeta el
límite de memoria (con una estimación conservadora antes de deduplicar).

El estado de resultados, la paginación y la prensa están separados. Los chips
y el pase también tienen archivos propios. `99-inicio.js` inicia la aplicación.

No editar las salidas de `public/` a mano. La generación añade una versión
común a las referencias JS y CSS, incluidas las traducciones y los imports
dinámicos, para evitar mezclar versiones cacheadas.

CI genera el frontend antes de probarlo. En la cosecha se conserva el frontend
anterior si el candidato no se construye o no supera las comprobaciones.

## Calendario

El calendario está activado mediante `CALENDARIO_ACTIVO = true`, con vistas
de Agenda y Deportes, órdenes y sugerencias. El botón Agenda abre la del sitio;
el de Deportes, el cuadro general, desde el que se llega al calendario de todas. La revisión de la interfaz
sigue abierta; este estado del código no acredita el despliegue publicado.

`app/14-calendario.js` ya consulta la API `/calendario/*` de los backends de
datos. Carga el catálogo bajo demanda, páginas de 20 citas en agenda,
resúmenes para semana y mes y el detalle al abrir una cita. Las citas sin
fecha confirmada se consultan aparte. El cliente conserva el resultado de
la misma consulta mientras lo renueva y respeta los errores 4xx y el tiempo
de espera de 429, sin repetirlos en el otro backend.

`shared/calendario/` reúne las fechas y la interpretación de consultas. Una
fecha civil sin hora conserva su significado; solo se convierten instantes
con zona acreditada. Los filtros de noticias y los de agenda tienen ámbitos
distintos. Los resultados y clasificaciones deportivos se sirven como
consultas puntuales; los resultados permiten cambiar de fecha y abrir
la ficha de partido ([funcionamiento](../agenda/resultados-revision-2026-11-02.md)).

El [manual de agenda](../agenda/README.md) documenta rutas, publicación,
control de temporadas y trabajo pendiente.

## Modos y cabecera

El [contrato de modos](ASISTENTE-MODOS.md) describe las reglas y la prueba
del asistente. El feed usa una franja superior con marca, actualización,
contador, tiempo y estadísticas. La marca y la hora de la edición (↻, con
fecha solo si no es de hoy) recargan; el nombre de la vista y
su flecha son un solo botón que abre los modos. Guardadas está a la
izquierda del buscador. El menú ⋯ lleva siempre el pase y el ojo; por debajo
de 900 px de columna reúne también información y controles secundarios,
conservando sus estados. El total del archivo está en Estadísticas.

## Panel de estadísticas

`app/14-estadisticas.js` lleva el estado, la carga (solo al abrir) y la barra;
`14-estadisticas-temas.js`, `14-estadisticas-medios.js`,
`14-estadisticas-palabras.js` y `14-estadisticas-agenda.js`, las cuatro pantallas;
de ellas salen «Comparar medios» (`14-estadisticas-comparar.js`) y «Por comunidad»
(`14-estadisticas-comunidades.js`), sin pestaña propia. Se
abre siempre en «Temas», o en «Medios» si se pide un medio. La barra tiene las pantallas,
‹ día › (en «Agenda», ‹ semana ›) y cerrar, igual en las cuatro; en «Medios», la selección, el buscador y
«Comparar» van en una fila encima de la lista. La selección
es una sola: todos, un modo (grupos y excepciones, sin sus palabras) o un grupo
o familia; sin elegirla, sigue al modo activo.

Da cifras y rótulos, sin frases redactadas; notas, solo «sin leer»,
«provisional», «sin comparación», «sin datos» y, en «Agenda», «sin fechas
publicadas» y por qué dos cifras no suman.

**Temas.** Lee los `palabras-temas*.json` (su
[contrato](../cosecha/README.md)). A la izquierda, los temas del día en el orden del fichero, con un
titular de ejemplo, medios, titulares y serie; a la derecha, el detalle con
todas sus noticias. En móvil el detalle ocupa el sitio de la lista, en la misma
página. Los titulares de un día se piden cuando hay un tema abierto, no antes.

- Cada fichero se guarda con su nombre (`EST_FICHEROS`) y la pantalla lee solo
  los del día y el tema elegidos: una respuesta tardía no pisa a otra.
- Un 404 es «Sin temas calculados»; un fallo ofrece reintentar. Si los titulares
  de un tema no son los que dice su ficha, o los dos ficheros no llevan el mismo
  `generado`, son de noches distintas: no se mezclan.
- Lo que se ve no caduca solo. Al cambiar de día, de pantalla o de selección, o
  al abrir, lo de hace más de una hora se renueva, los dos ficheros del día a la
  vez; si falla, queda lo que había.
- Si el contenido está mal, se tira lo guardado y sale «Reintentar».
- `estMontarNoticias` (`14-estadisticas-noticias.js`) recibe titulares ya
  descargados, no sabe de temas y los pone por tramos al bajar.

**Palabras.** Cuánto sale una palabra en los titulares. Desde 761 px, arriba y a
todo lo ancho, la caja y, al lado, las sugerencias o coincidencias en línea; debajo
de ellas, las expresiones de la palabra elegida, con fondo. Después, la ficha: a la
izquierda los últimos titulares, con el medio y la hora al lado, y a la derecha
(`.est-datos`) las cifras del periodo, la curva por mil titulares de cada día, con
el día de la barra marcado, los medios, con qué sale y las formas contadas. Si las
dos columnas no caben (hacia 940 px, según la letra), los datos van debajo. El orden
del HTML es el que se ve: sin `order`. Se desplaza la página, no la ficha.

- El tipo de cada palabra (palabra, expresión) va en el texto accesible; el rótulo
  «Tema» se ve siempre. Los temas son solo los del día elegido, y al pulsarlos se
  abren en «Temas».
- Al entrar salen las 12 primeras sugerencias del índice (`EST_SUGERENCIAS_ENTRADA`).
- La línea llega a unas cuatro filas y luego se desplaza, también con Tab o las
  flechas. Al rehacerla sigue donde estaba, con la elegida a la vista
  (`estLineaALaVista`). Los avisos de comparar, de carga y de error van en ella.
- «Comparar» suma hasta tres en la misma curva, con trazo y nombre distintos, y la
  tabla al lado.
- En móvil es una lista, con el tipo escrito y las expresiones debajo de su palabra.
  La ficha ocupa su sitio, como en «Temas», con la misma carga, foco y noticias; los
  titulares van tras la curva, los cinco primeros.
- Las expresiones con la palabra abierta siguen ahí al abrir una de ellas. En
  toda la lista sobra la que va dentro de otra más larga (`estContenidas`), seguida o
  no, si la larga tiene el 80 % de sus titulares o más: «Unidos a Cuba», «tumba de Azaña». Si se escribe tal cual, sale.
  Se conserva la corta si la larga añade una negación o una cantidad («saben ganar»),
  y si lleva cifras y el recuento difiere, salvo que se quede partida en la cifra:
  «condena a 12», de «condena a 12 años», sobra.
- La lógica está aparte, sin pantalla, en `14-estadisticas-buscador.js`: cómo se
  parte lo escrito, en qué trozo está, qué se responde y qué se sugiere.
- «0 titulares» solo si es seguro. Con 1 o 2 se da la cifra; una expresión que no
  está sale poco o nada, y no se sabe cuál; las muy corrientes y los números de
  una o dos cifras no se cuentan. Un fallo ofrece reintentar.
- Cada cifra se divide entre los totales de su mismo fichero. Al comparar, solo
  los días comunes, y si los periodos difieren cada fila lleva el suyo. Un día sin
  dato, o sin titulares de nadie, corta el trazo y va a rayas.
- Bajo la caja van el periodo de `palabras.json` y el ámbito «Prensa de España».
  La lista solo lleva cifras de ficheros
  de su misma noche (`estMismaNoche`). Con la misma condición, los días desde
  `provisional_desde` llevan en la curva un punto hueco. Si el trozo es de otra
  noche, se indica que no consta qué días son provisionales.
- Lo escrito va primero con su clave; a cuál lleva lo dice su trozo. Un trozo mal
  formado estropea su palabra, no las otras (`estFicherosDe`).
- Los medios van por mil titulares suyos; con menos de `EST_MINIMO_MEDIO` (300),
  detrás y sin esa cifra: con 20 titulares, uno solo ya son 50 por mil.
- Lo que baja, comprimido (muestra del 31/12/2026): 7 KB al entrar, con las
  sugerencias y su cifra (si faltara, van sin ella, nunca con un 0); 74 KB, una vez,
  de `palabras-lista.json`, que completa lo escrito, al ir a la caja; unos 170 KB por
  palabra, casi todo sus titulares, y nada si ya se vio. Al teclear no se pide nada.
  En escritorio se abre la primera sugerencia; en móvil, ninguna.

**Comparar medios.** Se abre desde «Medios», con el medio abierto ya elegido: dos
o tres, una columna cada uno. Lee el `palabras-medio-*.json` de cada uno; las cuentas,
en `shared/estadisticas/comparar.js`.

- Las seis palabras de cada medio son las que usa más que cada uno de los otros
  (no más que los de su grupo, que es lo que da `propias`). Se eligen por esa
  ventaja y se enseñan por su cifra, todas en la misma escala. Entre idiomas
  distintos, solo nombres propios.
- `palabras` tiene un corte: la que un medio no trae es «< X», no un cero.
- Un * marca las que en un tercio o más de sus titulares llevaba también otro
  medio. No se sabe cuál: no se dice.
- El periodo va una vez, en el título; si los ficheros son de noches distintas,
  cada medio lleva el suyo. Los titulares por día, frente a la media del propio
  medio, para que quepan juntos uno de 60 y otro de 400. Los rescatados de un día
  sin leer se dicen en su texto y no entran en la media.
- Con teclado, un medio se añade con Intro: con la lista cerrada, cada letra o
  flecha ya cambia su valor.
- Lo que baja, comprimido (muestra del 31/12/2026): El País, ABC y Faro de Vigo,
  185 KB los tres; el fichero mayor, 118 KB. Lo ya visto no se repite.

**Por comunidad.** Cuánto sale una palabra en la prensa regional de cada comunidad
y, en el detalle, las que más usa esa prensa. Se abre desde la ficha de una
palabra o desde un grupo regional de «Medios», con su comunidad elegida; volver
lleva a donde se estaba. La caja cambia de palabra y conserva la comunidad. Lee
`palabras-comunidades.json` y los trozos de la palabra; las cuentas, en
`shared/estadisticas/comunidades.js`.

- La comunidad es la del medio, no la del asunto.
- «Pocos datos», «otro idioma» y «sin datos» son cosas distintas y ninguna es un
  cero, que lleva su 0,0. Las de pocos datos se agrupan al final de la lista.
  Al desplegar el recuento se puede abrir cada detalle y ver el motivo.
- Si `palabras-comunidades.json` y los trozos no son de la misma noche no hay
  cifra: lo que ayer daba para una puede no darlo hoy. Se reintentan juntos.
- Las palabras de una comunidad salen de su prensa en el idioma en que más se
  publica allí, sin fórmulas; si la hay en otro, el título dice de cuál.
- Una palabra con traducción (`shared/estadisticas/variantes.js`) suma sus formas
  en cada idioma, y se dice cuáles. Sin ella, los medios en un idioma en que no
  parece escribirse así no cuentan.
- Si quitar un solo medio cambia la cifra más de un 30 %, va también la cifra sin él.
- Baja 6 KB además del trozo de la palabra (40 KB), que ya está si se viene de su
  ficha; con traducción, uno por cada forma, hasta nueve.

**Medios.** A la izquierda, el total del día
junto al de una semana antes y la parrilla de 30 días (14 en móvil), con los
titulares del día y su diferencia con lo habitual: la selección entera, los
medios con mayor diferencia (delante, los que no se pudieron leer ese día) y el
árbol familia, grupo y medio. A la derecha, el detalle de lo elegido, con una
marca de lo habitual sobre cada barra, que se desplaza por su cuenta
(`.est-detalle`); en móvil, el de un medio se abre encima (`.est-hoja`, un
`<dialog>` con sus flechas de día).

- Lo habitual es la mediana de los otros mismos días de la semana de la ventana
  en que se pudo leer, dos como mínimo. La diferencia, los titulares frente a
  eso, en %. Los festivos no se corrigen.
- Un grupo compara los mismos medios en los dos lados: los leídos ese día que
  tienen habitual. Lo habitual del grupo es la suma de lo habitual de cada uno,
  y el detalle dice cuántos entran.
- Leído es con alguna lectura buena. Los titulares rescatados sin ninguna suman en
  el total y no entran en la mediana ni en la comparación. «Sin leer», en las
  cifras, cuenta también los medios sin pasadas ese día, menos los que no tienen
  nada en toda la ventana.
- Las palabras que un medio usa más salen de `palabras-medio-DOMINIO.json`: por
  mil titulares suyos y de los demás, diciendo quiénes son. Sin fichero no se
  dice nada; sin `frente`, que no hay comparación.
- El color de cada casilla sale de esa diferencia; los tramos y la leyenda, de
  `EST_TRAMOS`. De menos se queda abajo y de más, arriba: nunca solo color. Con
  un habitual menor de 10 (`EST_MINIMO`) no hay diferencia, color ni puesto.
- Leído y sin titulares es un cero; sin lecturas ni titulares, un hueco.
- La parrilla y las barras salen del índice; horas, secciones y recogida, del
  fichero del día. Si no cuadran entre sí, son de revisiones distintas: se pide
  otra vez el índice y, si siguen sin cuadrar, el detalle ofrece reintentar.

**Agenda.** Cuántas citas tiene cada deporte por semana. Lee solo
`estadisticas-agenda.json` (su [contrato](../agenda/README.md#estadísticas-de-citas)),
sin el índice de titulares. A la izquierda, una fila por deporte con 28 semanas
(12 en móvil), la cifra de la semana elegida y las citas por venir; al
desplegarla, sus competiciones, también las acabadas. A la derecha, el detalle
de lo elegido (de entrada, el primer deporte); en móvil, en la hoja.

- Aquí no se suma nada: la semana, los días y el deporte vienen dados. Si los
  días o las competiciones suman más, una nota dice por qué.
- `null` es un hueco con puntos («sin fechas publicadas»); `0`, una casilla con
  su 0. Una semana con días en `null` da la cifra de los conocidos, con un
  asterisco y cuántos son. El detalle dice cuántas competiciones no tienen fechas
  esa semana y nombra a las que les falta calendario.
- Se abre en la semana de hoy en Madrid. Si el fichero es de otro día, «por
  venir» dice desde cuál cuenta.
- Pulsar una casilla elige la semana y su fila. Con el dedo, parrilla y serie
  solo se leen: la semana se cambia con ‹ ›.
- Se renueva como «Temas»: al cambiar de semana o de fila, no solo.
- El color va de cero al máximo de su propia fila: no compara deportes, que
  cuentan cosas distintas. Por eso tampoco hay una fila con el total.
- Una fuente posterior a `historia_desde` sale con su fecha, sin interpretarla.
- «Ver en la Agenda» escribe `calendario:` con las competiciones y pide el lunes
  (`CALENDARIO.diaPedido`), como la cabecera de una competición. Sustituye lo que
  hubiera en la barra; se recupera con atrás. Dos límites: las semanas son de
  Madrid y la Agenda reparte los días en la zona del sitio o del aparato, así que
  una cita de madrugada puede caer en el día de al lado; y con la misma orden ya
  escrita, cambiar de semana no crea un paso de atrás.
- Un 404 es «Aún no hay datos de la Agenda»; las otras pantallas no cambian.

Se abre desde cabecera, el menú ⋯ de un titular o las órdenes `estadisticas:` /
`stats:` confirmadas con Intro o una sugerencia; `estadisticas:mis-medios` vuelve
a los medios del modo activo. Abierto, ocupa el sitio del feed; escribir otra
búsqueda lo cierra. El día inicial es el último calculado, y solo se abren los de
la ventana; si el elegido sale de ella, se dice. Si falla el fichero de un día, la
parrilla sigue y el detalle ofrece reintentar. No confundir titulares del archivo con artículos únicos por
publicación. El trabajo completo se verifica en CI.

El análisis de asuntos y las comparaciones siguen
[pendientes](../PENDIENTES.md#estadísticas-de-asuntos).
