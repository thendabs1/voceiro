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
`app/14-estadisticas-medios.js`, la pantalla «Medios», la única por ahora. La
barra tiene ‹ día ›, la selección, el buscador de medios y cerrar. La selección
es una sola: todos, un modo (grupos y excepciones, sin sus palabras) o un grupo
o familia; sin elegirla, sigue al modo activo.

A la izquierda, una frase con el total y su diferencia con el mismo día de la
semana, y la parrilla de 30 días (14 en móvil): todos, «Fuera de lo normal» y el
árbol familia, grupo y medio. A la derecha, el detalle de lo elegido, que se
desplaza por su cuenta (`.est-detalle`); en móvil, el de un medio se abre encima
(`.est-hoja`, un `<dialog>`). La parrilla y las barras salen del índice; horas,
secciones y recogida, del fichero del día.

**Qué es normal** (`normalidadEstadisticas`):

- Lo habitual es la mediana de los otros mismos días de la semana de la ventana
  de 30, dos como mínimo. No cuentan los días sin leer ni, si quedan otros dos,
  los leídos a medias (menos de la mitad de las lecturas buenas).
- De menos se compara con lo habitual por el ritmo de su familia ese día, que
  nunca pasa de 1 (en festivo bajan todos); de más, con lo habitual a secas.
- Se avisa si no hubo ninguna lectura buena, o si publica menos de la mitad o más
  del doble con 10 titulares de diferencia. Con menos de 10 habituales solo se
  avisa si no se pudo leer.
- Leído y sin titulares es un cero; sin lecturas ni titulares, un hueco.
- Límite: con 30 días, un medio que se hunde y no se recupera deja de avisar a las
  dos o tres semanas, cuando lo habitual ya es lo nuevo. El que no se puede leer
  avisa siempre.

Se abre desde cabecera, el menú ⋯ de un titular o las órdenes `estadisticas:` /
`stats:` confirmadas con Intro o una sugerencia; `estadisticas:mis-medios` vuelve
a los medios del modo activo. Abierto, ocupa el sitio del feed; escribir otra
búsqueda lo cierra. El día inicial es el último calculado, y solo se abren los de
la ventana. Si falla el fichero de un día, la parrilla sigue y el detalle ofrece
reintentar. No confundir titulares del archivo con artículos únicos por
publicación. El trabajo completo se verifica en CI.

El análisis de asuntos y las comparaciones siguen
[pendientes](../PENDIENTES.md#estadísticas-de-asuntos).
