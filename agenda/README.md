# Agenda

Calendario común de citas (cultura, deportes y otras) para mostrarlas junto a
las noticias. Este documento recoge el estado vigente; la historia de cada
decisión está en git. Las fuentes, sus condiciones y las candidatas están en
[fuentes.md](fuentes.md); el modelo de clasificación, en
[clasificacion.md](clasificacion.md).

## Tres planos

| Plano | Qué contiene | Dónde vive | Cómo se sirve |
| --- | --- | --- | --- |
| Noticias | Titulares de medios | R2 + relay de Google News | Fuera de este directorio. |
| Agenda | Citas que se cruzan por fecha, lugar y tema | Base Turso dedicada (`CALENDARIO_TURSO_URL`) | Publicación a R2 (`calendario.json`) y lectura SQL para la API de los workers. |
| Consultas puntuales | Fichas por identidad: libro, película, resultado de un partido… | No se guardan | Worker con caché o navegador directo. |

**Regla:** se guarda en la base solo lo que se trabaja o sirve a otras
funciones (calendario, sitios, seguimientos). Lo que se pide por identidad se
consulta y se cachea: muchas consultas tienen picos breves cuando ocurre algo.
Los resultados deportivos son consultas puntuales; no se recogen.

Las tres capas comparten el catálogo temático
([shared/catalogo-tematico.json](../shared/catalogo-tematico.json)), el
territorio común ([shared/territorios](../shared/territorios/README.md)) y el
parser de búsqueda.

## Estado del código (2/11/2026)

Atletismo (3/11/2026): capas RFEA, FGA y FCA recogidas en el cron y
publicadas; World Athletics se recoge sin publicar. Ver [atletismo](atletismo.md).

- **Cultura:** recogida diaria de Galicia, Madrid, Kulturklik, Zaragoza y Castilla y León
  en Turso y publicación en R2 y en las tablas de lectura.
- **Deportes:** diecinueve colecciones con adaptador y control de temporadas, todas
  publicadas; MotoGP y WTA ya tienen registrada la temporada 2027. La revisión
  entra en el cron programado a las 04:30, 10:30, 16:30 y 22:30 UTC (en la práctica,
  unas tres pasadas al día con horas de retraso): cada temporada decide si le toca.
- **API de lectura:** activa en `cf-datos` y `deno-datos`
  (`CALENDARIO_LECTURA_SQL=true`), con publicación diferencial.
- **Cliente:** `CALENDARIO_ACTIVO = true` en `front/app/14-calendario.js`, con
  vistas de Agenda y Deportes sobre la API de lectura. Queda revisar la interfaz;
  esta comprobación del código no acredita la versión desplegada.
- **Consultas puntuales:** resultados por fecha, clasificaciones y fichas de
  partido implementados; [funcionamiento](resultados-revision-2026-11-02.md) y
  [jornadas pendientes](resultados-diseno.md).

## Flujo

```text
proveedor → adaptador → núcleo v2 en Turso (+ control de colecciones)
                              │
                              ├→ publicacion.py → R2 calendario.json
                              └→ publicacion.py --lectura-sql → tablas de lectura
                                                     → worker /calendario/* → front
```

La recogida y el parseo terminan antes de escribir. Cada escritura es un
batch con `BEGIN IMMEDIATE`, guardia de revisión y un único COMMIT; si otro
escritor avanzó, se revierte y hay que releer. Una respuesta perdida tras
COMMIT no se reintenta a ciegas.

## Modelo: núcleo v2 (esquema 5)

Tipos: `evento` (la cita), `agrupacion` (competición, edición, fase, GP),
`actividad` (obra declarada por la fuente), `participante`,
`lugar` y `territorio`. Tablas principales en [esquema.sql](esquema.sql):
entidades, documentos, referencias, observaciones, relaciones,
participaciones, tiempos, políticas y selecciones. Las tablas del piloto
(`agenda_eventos`, `agenda_registros`…) se conservan durante la transición.

Reglas que no hay que romper:

- **Identidad:** referencia externa (proveedor, tipo, contexto, ID literal) →
  ID interno estable. Nunca por título, slug ni horario. No se fusionan
  proveedores sin correspondencia explícita.
- **Traducciones:** títulos por idioma en el mismo evento; las equivalencias
  vienen declaradas por la fuente.
- **Tiempo:** cada extremo con fecha civil, instante con offset si consta,
  zona, precisión (`fecha`, `hora`, `desconocida`) y certeza. No se fabrican
  medianoches, duraciones ni zonas; el fin exclusivo de ICS se conserva.
- **Programación:** nueva fecha, aplazamiento y cancelación solo si la
  fuente los declara. Desaparecer de una respuesta no cancela ni borra.
- **Revisiones:** repetir datos idénticos solo actualiza la comprobación;
  marcador, reloj o ganador no generan versiones de agenda.
- **Sin historial:** al guardar, [compactar.py](compactar.py) deja solo las
  observaciones vigentes (empates incluidos), las que sostienen una selección,
  un resultado o una clasificación, sus documentos y el inventario vigente.
  Las agendas son públicas: una versión sustituida no se archiva; si hace falta
  se vuelve a pedir. Referencias y entidades no se borran nunca. El núcleo se
  carga de Turso por páginas (ninguna respuesta crece con el total).
- **Selección entre fuentes, por bloque** (horario, sede, programación):
  coincidencia entre observaciones vigentes o política explícita (corrección
  editorial o referencia preferida). Ante discrepancia sin política que la
  resuelva, se marca conflicto y se conserva la selección anterior.
- **Territorio:** municipio por código INE acreditado. El dominio de la
  fuente, el domicilio de un equipo o el país de una competición no sitúan
  una cita. Una cita sin lugar sigue siendo importable.
- **Temas:** asignaciones directas con evidencia por fuente; Deportes y
  Cultura se obtienen por la jerarquía. Una etiqueta desconocida no se asigna.

Relaciones del núcleo y cómo se recorren al seguir algo:

| Relación | Origen → destino | Al seguir |
| --- | --- | --- |
| `es_edicion_de` | edición → competición | Seguir la competición alcanza sus ediciones presentes y futuras. |
| `es_parte_de` | fase/cuadro/festival → agrupación | Se recorre hacia los hijos. |
| `pertenece_a` | evento → agrupación | Seguir la agrupación alcanza sus citas. |
| `celebracion_de` | evento → actividad | Seguir la obra alcanza sus funciones. |
| `participa_en` | participante → evento | Seguir un equipo alcanza sus partidos. |
| `compuesta_por` | pareja → persona | Solo dentro del ámbito acreditado. |
| `inscrito_en`, `pertenece_al_club`, `se_celebra_en` | — | No propagan el seguimiento. |

`agenda.nucleo.consultar` ya resuelve los eventos alcanzados desde una
competición, edición, actividad, equipo o persona.

## Deportes: solo citas

| Colección | Principal | Contraste | Unidad |
| --- | --- | --- | --- |
| ATP | `espn-atp` | — | torneo (cita continua) |
| WTA | oficial WTA | `espn-wta` | torneo |
| Primera, Segunda | oficial LaLiga | `espn-primera`, `espn-segunda` | partido |
| Copa del Rey, Champions | `espn-copa-del-rey`, `espn-champions` | — | partido, con su ronda e ida/vuelta en `ronda_torneo` |
| Supercopa, Copa de la Reina, Europa League, Conference League, Champions femenina, Europa Cup femenina | `espn-*` (`espn.TORNEOS`) | — | partido, con su ronda |
| Nations League (masculina y femenina), clasificación para la Eurocopa, Mundial femenino, Europeo sub-21 | `espn-*` (`espn.SELECCIONES`) | — | partido, con su ronda; países en español (`lang=es` y `espn.PAISES`) |
| Liga F | `espn-liga-f` | — | partido |
| Primera y Segunda Federación | FotMob (`fotmob.py`) | — | partido, con su grupo o ronda de ascenso; fuera del cuadro de Deportes, por su prefijo |
| Mundial de balonmano | oficial IHF (`ihf`) | — | partido, con su fase; cruces sin decidir como «1.º A — 3.º B» o «Por determinar» |
| NBA, WNBA | `espn-nba`, `espn-wnba` | — | partido |
| Euroliga, Eurocup, ACB | oficiales (`oficial_baloncesto.py`) | — | partido; eliminatorias con su fase |
| Copa del Rey de baloncesto | oficial ACB (`copa-acb`) | — | partido, con su ronda; fuera del cuadro de Deportes, por su prefijo |
| Basketball Champions League, Euroliga femenina, clasificación del Mundial, EuroBasket femenino | FIBA (`fiba-*`, `oficial_fiba.py`) | — | partido, con su fase; fuera del cuadro de Deportes, por su prefijo |
| Dakar, Supercopa femenina | revisadas a mano (`a_mano.json`) | — | etapa del Dakar, solo el día; partido; fuera del cuadro de Deportes, por su prefijo |
| LF Endesa, Primera FEB, LF Challenge | `feb-*` (competiciones 4, 1, 67) | — | partido |
| Segunda FEB, LF2 | `feb-segunda`, `feb-lf2` (2 y 9), en dos grupos | — | partido; fuera del cuadro de Deportes, por su prefijo |
| Fórmula 1 | oficial F1 | `espn-f1` | GP con sesiones |
| Fórmula 2, Fórmula 3 | oficial FIA (`formula2`, `formula3`) | — | GP con sesiones; «TBC», solo con día |
| MotoGP, Moto2, Moto3 | oficial MotoGP (`motogp`, `moto2`, `moto3`) | — | GP con sesiones; Moto2 y Moto3, solo con sesiones suyas |
| WRC | OCBlacktop | — | rally (cita continua) |

El código de circuito (`circuitos=` en la API, `circuito:` y los ámbitos de
`shared/calendario/consulta.js`) es la clave de cada competición en el
[catálogo](competiciones.json); su identidad sigue siendo el ID del proveedor.

**Catálogo único** ([competiciones.json](competiciones.json)): nombre (y `corto`),
siglas, deporte, fuente y reserva del calendario, cadencia, horizonte y quién
responde a cada consulta puntual. De él salen las tablas de `temporadas.py`,
`cadencias.py`, `proveedores.py`, `espn.py`, `deportes.py` y `feb*.py`, y, con
`python scripts/generar_competiciones.py`, la copia de `shared/consultas/` que usan
el front y los workers (después, `sync-workers.mjs` y `sync-parser.mjs`). Lo que
enseña Voceiro, su bloque y su orden se eligen aparte, en `14-calendario.js`.

Las fuentes oficiales son principales por estabilidad y gratuidad
(`proveedores.PRINCIPALES`). Cambiar de principal es configuración, nunca una
reacción automática a un error; el contraste valida en memoria sin publicar.

- Un GP o un torneo es una cita principal de varios días (días oficiales del
  circuito) con las sesiones en `programa`. La lectura devuelve una tarjeta;
  buscar una sesión lleva a su GP.
- No se recogen resultados, clasificaciones, plantillas ni estadísticas; el
  adaptador recorta la evidencia antes de persistirla.
- **Control de temporadas** ([control.sql](control.sql), `temporadas.py`,
  `operacion.py`): estados `anunciada → activa → en_cierre → cerrada` (y
  `pausada`). Cada GET se reserva en la base antes de enviarse (por defecto 32
  por pasada y 64 al día por proveedor, 100 en ESPN: `temporadas.CUPOS_DIA`; WRC además 120 al mes). Una selección
  se confirma completa o conserva la última lectura válida. Respeta
  `Retry-After`, se bloquea ante 401/403 y tras un error espera 30 min, 1 h,
  2 h… hasta 24 h. El descubrimiento busca la temporada siguiente sin años
  fijos cada semana; que aún no esté publicada no es un fallo. Solo una
  colección sin ninguna temporada reintenta con espera creciente.
- **Cadencias** (`cadencias.py`, solo calendario): base de 72 h, 24 h si una
  cita empieza en los próximos 7 días o hay una incidencia real. Durante una
  competición (inicio y fin incluidos), 24 h salvo F1, F2, F3, MotoGP, Moto2, Moto3, WRC y lo
  escrito a mano: 6 h.
  `programacion_pendiente` y `programacion_pendiente_conservada` no aceleran.
  Se restan 3 h al programar para absorber retrasos del cron; la cobertura de un
  día caduca a las 21 h, y a las 69 h si faltan más de 7 días, porque ESPN comparte
  100 peticiones/día. La ventana es de 14 días; Copa y Champions, 28, y
  los demás torneos de ESPN, 90 (`temporadas.HORIZONTES`). Anuncio,
  cierre y descubrimiento conservan sus reglas.
  Sin inicio acreditado, el plan respeta `limites_proveedor.startDate`: una
  temporada futura fuera del horizonte no genera consultas por fecha. Sin fin
  confirmado, `endDate` corta igual el plan: las fechas de la temporada
  siguiente no se piden con la anterior. Pasado `endDate`, una sonda semanal
  del último día deja ver si el proveedor amplía los límites, sin cerrar nada.
  Una cita aplazada mantiene su incidencia y bloquea el cierre, pero el día
  queda leído: no se relee toda la ventana en cada tick.
- **ESPN por meses** (`espn.POR_MESES`: fútbol y WNBA): una petición y una
  importación por mes. La cobertura sigue siendo por días: se acreditan los que
  van de hoy a fin de mes o de temporada, aunque solo venza uno, y lo ya jugado no
  se importa. El día de ESPN es el de Nueva York (`espn.dia`). NBA, por peso,
  tenis y F1 siguen por días. ESPN rechaza los rangos de fechas con un 400.
- **IHF** (`oficial_ihf.py`): los grupos en una página y después una por día, con 1 s de
  pausa (14 peticiones). Rotula como GMT la hora local de la sede, y 00:00 es «sin
  hora». Cada edición se da de alta en `EDICIONES`; las demás no se buscan.
- **Euroliga, Eurocup y ACB** (`oficial_baloncesto.py`): la temporada entera en una petición.
  En la Euroliga, sin `confirmedHour` se guarda solo el día y sin `confirmedDate`, nada; en
  la ACB, `NOT_SCHEDULED` lleva una fecha de relleno. La ACB solo sirve la temporada en
  curso. Se cierran el 30 de junio con las eliminatorias jugadas. En enero aún se descubre
  la que empezó en otoño (`proveedores.primer_ano`). La Copa de la ACB está vacía hasta el
  sorteo: `deporte.SinPublicar` la vuelve a buscar cada semana, sin contar error.
- **FIBA** (`oficial_fiba.py`): la edición entera en una petición. Los torneos de selecciones
  se dan de alta en `EDICIONES`. Sin hora, el día es el de `gameDateTime`: en UTC puede ser el
  anterior. No se importan los cruces sin los dos equipos ni el tercer partido de una serie que
  no va 1-1: FIBA lo publica con fecha y lo borra si no hace falta, y una cita guardada que
  falta tumba la pasada. Si se corrige un 1-1 ya publicado, el tercero se retira. El marcador
  solo se lee para eso; no se guarda. El EuroBasket femenino
  espera al sorteo (`deporte.SinPublicar`). Cada una es su propia fuente: el ID de FIBA es el de
  la federación, el mismo para la selección masculina y la femenina.
- **A mano** (`a_mano.py`, `a_mano.json`): citas de una vez al año sin una fuente que podamos
  leer, contrastadas al menos en dos sitios. Se corrigen editando el JSON sin cambiar el `id`:
  se relee cada día, y cada 6 h los días con cita. Al decidirse una final hay que poner sus equipos.
  Lo anulado no se quita, que tumbaría la lectura: `"estado": "cancelado"` (o `aplazado`).
- **FotMob** (`fotmob.py`): la temporada entera en una petición; si se pide una que no existe,
  contesta con la actual. En la Segunda Federación los partidos sin horario llevan una hora
  verosímil: la que comparten más de la mitad de los no jugados solo se publica a diez días o
  menos. El día sí es el del calendario de la RFEF. Los cruces por decidir no se importan.
  Los equipos que dejan su grupo salen con todos sus partidos cancelados.
- **Límites que mienten:** ESPN da por acabada la Supercopa antes de jugarse y abre
  tarde el Mundial femenino. `espn.MARGEN_LIMITES` los amplía solo en esas dos.
- **Hora sin confirmar:** con `timeValid: false`, ESPN pone una hora de relleno y la cita queda
  sin fecha. En `espn.DIA_SIN_HORA` (Nations League femenina) el día sí es el oficial y se publica.
- **Plazas sin decidir:** `TBD`, `TBD Home` y `TBD Away` llegan como equipos con ID; se
  publican como «Por determinar», sin crear participante (`espn.equipo`).
- **Partido que deja su fecha:** leer un día solo acredita ese día. En las
  colecciones por fecha, una cita que falta de su día queda marcada
  (`ausente_de_su_fecha`) con su fecha anterior publicada, no tumba la pasada y
  bloquea el cierre hasta que reaparece con el mismo ID. En las de temporada,
  una lista recortada sigue rechazándose.
- **Sesión sustituida (MotoGP, Moto2, Moto3):** al reanudar una carrera la API
  cambia `RAC` por `RAC2` con otro ID. Si en un GP solo faltan carreras y llega
  otra posterior o tantas nuevas como faltan, la importación retira las antiguas
  (`sesiones_ausentes`, sin publicarse salvo que vuelvan junto a su relevo) y la
  pasada lo anota (`sesiones_sustituidas`). Cualquier otra ausencia sigue
  rechazando la respuesta, también si vuelve sola la carrera retirada. `RAC2`
  cuenta como la carrera del programa completo.
- **Cupo diario:** las colecciones por fecha planifican solo los días o meses que caben
  en lo que queda del cupo de su proveedor; sin cupo, esperan sin contar error.
- La publicación (`--fuentes-control`) añade los principales validados y su
  cobertura por colección.

## Cultura

| Fuente | Identidad | Particularidades |
| --- | --- | --- |
| Cultura de Galicia | `id` de celebración; `nid` = obra; ciclo = etiqueta | Recogida directa al núcleo, solo en gallego. Hasta 91 días y 20 páginas de 1000; inicio = fin no prueba un instante. CC BY-SA 4.0. |
| Madrid | `ID-EVENTO`; `vgnextoid` para el recinto, con sus coordenadas | Intervalos con días de semana y exclusiones, sin expandir a funciones diarias. URL-ACTIVIDAD suele ser un contenedor («Actividades en el Centro Cultural…»): no es obra. CC BY 4.0. |
| Zaragoza | `subEvent.id` = función; `id` = obra (actividad si tiene varias funciones); `location.id` = recinto con coordenadas WGS84 | `rows` ≤ 500 por `id asc`; inventario por función. Fechas de días; hora solo con una sesión el mismo día; «Sin determinar» queda como texto. Se saltan las ofertas sin fecha de inicio (27 antiguas, fin en 2020). Mezcla formación y empleo: tema `cultura` salvo las categorías revisadas. Condiciones del Ayuntamiento: «Origen de los datos: Ayuntamiento de Zaragoza» y `lastUpdated` (bloque `actualizado_origen`; la lectura publica el más reciente en `fuentes.zaragoza.actualizado_origen`, no por cita). |
| Castilla y León (`cyl`) | Función = `id_evento@fecha_inicio` (`funcion_obra_fecha_v1`): entrada de programación, sin continuidad si cambia la fecha; `id_evento` = obra, siempre actividad; recinto = `id_localidad:lugar_celebracion`, con coordenadas | Opendatasoft `records` (100 por página, `order_by=id_evento,fecha_inicio`, `total_count`). Una fila de una obra conocida se actualiza fuera de la ventana. Horas en formatos mezclados («19:30 h.», «9:00h.»); en intervalos, solo texto. Temas por `tematica`; sin correspondencia (conferencias, talleres, circo, magia…) queda sin tema, no `cultura`. CC BY 4.0. |
| Kulturklik | `id`; castellano y euskera juntos | Fechas de día con horario en texto; su código municipal no es NORA ni INE completo. CC BY 4.0. |

La recogida comprueba todas las páginas antes de importar: cambios de total,
páginas repetidas o truncadas impiden guardar. Una programación prolongada
(exposición) aparece una vez por ventana.

Contrato común para las fuentes culturales:

- **Obra con funciones:** cada función es un `evento`; la obra, una
  `actividad` unida por `celebracion_de`, solo cuando la fuente la declara
  (Galicia `nid`; en las nuevas, CyL `id_evento`, Zaragoza `id` con
  `subEvent`, Málaga `ID_ACTIVIDAD`). Sin evento sintético: la tarjeta de cada
  función lleva `obra: {id, nombres}` y `objetivo=actividad:<id>` las lista.
  Cómo agruparlas en pantalla lo decide el cliente.
- **Clase:** las citas culturales quedan `desconocida` y no se corrigen; la
  forma temporal está en `programacion.cuando` (inicio, fin, días).
- **Etiquetas** (ciclos, festivales): bloque observado
  `etiquetas: [{id, nombres}]` con clave estable del proveedor, sin jerarquía
  ni expansión de objetivos. Faceta y filtro `etiqueta=`.
- **Formato y precio** (del [clasificador](clasificacion.md)): facetas y
  filtros `formatos=` (lista, basta uno) y `precio=gratis|pago|mixto`; «gratis»
  no incluye las citas mixtas. Sin valor, la cita no sale al filtrar.
- **Galicia:** conserva los IDs y alias del piloto y clasifica al publicar
  con su tabla de 35 tipos. Se solicitan además `tipoPublico` y `tipoEntrada`:
  «Entrada de balde» acredita gratuidad y «Inscrición previa» publica
  `acceso: ["con-inscripcion"]`, sin deducir pago ni acceso libre. El público
  sigue siendo dato, sin filtro. Las observaciones castellanas antiguas no
  gobiernan la lectura; las referencias se conservan. El puente deja de
  reproyectar esta fuente tras la primera importación directa al núcleo.
- **Identificadores externos** (Wikidata, TMDB, ISBN…): irán como bloque
  observado de la obra o la persona, `{sistema, tipo, id}` con procedencia,
  porque son asociaciones corregibles; una referencia del núcleo significa
  identidad y no se deshace. Sin implementar hasta que haya quien los escriba.
- **Ausencia:** Madrid y Kulturklik acreditan el inventario completo antes de
  filtrar la ventana de fechas. Una cita ausente se oculta de la publicación
  (incluido el detalle y la búsqueda de objetivos); conserva identidad y
  horario, sin declararla cancelada. Si reaparece, vuelve a ser
  pública. La recogida y su inventario se guardan en la misma transacción;
  páginas incompletas o archivos sueltos no acreditan ausencias. Solo se
  guarda el inventario vigente; repetirlo solo renueva la comprobación. Si el inventario cae más del 30 % no se acredita (aviso en
  Actions); `--aceptar-inventario FUENTE` o la casilla del workflow lo
  aceptan.

## Lectura pública

`python -m agenda.publicacion --turso --fuentes … --publicar` genera la
proyección: solo fuentes permitidas (`CALENDARIO_FUENTES_PUBLICAS`, por defecto
`cultura-galicia,madrid,kulturklik,zaragoza,cyl`) y sin originales ni historial.

Con `--lectura-sql` prepara además tablas indexadas por tramos de días
consecutivos (de 329.000 filas diarias a 25.000 tramos en la medición del
25/10). La publicación es diferencial: `agenda_lectura_huellas` guarda una
huella por evento (con sus facetas y tramos, sin contar el orden de las claves)
y por entidad, y solo se reescribe
lo que cambió; sin huellas previas se reemplaza todo. Para que una cita sin
cambios conserve su huella, la lectura no lleva «comprobado» por cita (va por
fuente en `cobertura`), los tramos iguales en las tres zonas se guardan una vez
con zona `*` y el recorte al horizonte va por meses enteros. Ningún tramo pasa
de 31 días (`TRAMO_MAX_DIAS`, los largos se parten por meses): la API solo
recorre los que terminan entre el inicio de la ventana y su fin más ese margen
(con la lectura del 29/10, de 336.000 a ~14.000 filas de índice el resumen de
7 días). Turso cuenta también las filas de tablas temporales, así que el
resumen no cruza días con tramos: acumula altas y bajas. La tarjeta lleva
`formatos`, `precio`, `tiene_programa`, `competiciones` y `presentacion`
(`cita`, `programa` o `prolongada`, por zona si difiere). Con los 4.784
eventos del 26/10: de 64.015 filas reescritas por publicación a 45.662 la
primera vez y 0 si no hay novedades. Rutas GET/HEAD del worker:

| Ruta | Respuesta |
| --- | --- |
| `/calendario/eventos?desde&hasta` | 20 tarjetas por página (máx. 50), ventana `[desde,hasta)` de hasta 42 días; orden por día e instante de inicio (sin hora o ya empezadas, primero). |
| `/calendario/eventos?pendientes=1` | Citas con fecha pendiente. |
| `/calendario/resumen?desde&hasta` | Por día: `cantidad` = `citas` + `programas` + `en_curso`, y hasta dos muestras (citas o programas, primero con hora). |
| `/calendario/eventos/:id` | Detalle con sus objetivos. |
| `/calendario/catalogo`, `/calendario/objetivos?texto&tipo` | Temas, fuentes y zonas; entidades paginadas. |

Filtros: `q` (prefijos del parser y texto), `texto`, `temas`, `circuitos`,
`fuente`, `objetivo`, `lugar`, `municipio`, `territorio`, `etiqueta`, `presentacion`
(lista de `cita`, `programa`, `prolongada`), `zona`. El cursor y `revision`
van ligados a la publicación: si cambia, responde 409 con la `revision`
vigente. El cliente fija en todas sus peticiones la del catálogo y, ante un
409, recarga el catálogo pedido por la vigente (URL nueva: ni la caché de 30 s
del navegador ni la del worker sirven otra). Caché de 15 s con clave por
revisión y límite de 30 peticiones/IP/minuto.

**Configuración:** secretos `CALENDARIO_TURSO_URL` y
`CALENDARIO_TURSO_TOKEN_LECTURA` (token de solo lectura) en CF y Deno,
variable `CALENDARIO_LECTURA_SQL=true` en Actions. El cliente ya consulta
esta API; su interfaz está activada en el código.
`node scripts/medir-lectura-calendario.mjs publicacion.json` mide la proyección
sin red.

## Estadísticas de citas

[estadisticas.py](estadisticas.py) cuenta las citas por semana de cada deporte y
competición a partir de la lectura ya preparada (`lectura.preparar`), sin otra
carga del núcleo. Sube a R2 dos JSON: `estadisticas-agenda.json`, para la pantalla,
y `estadisticas-agenda-historia.json`, que es además lo que lee la pasada
siguiente. La llama `publicacion.py` después de `subir`, solo con `--lectura-sql`.

**Qué es una cita:** lo que pertenece a una competición de `competiciones.json`:
un partido, una prueba de atletismo, un torneo de tenis, un gran premio o una
etapa. Fuera: canceladas y aplazadas, actos de atletismo que no son competición,
cursos y lo que lleva «deportes» sin competición. Los días, en hora de Madrid.

| Campo de `estadisticas-agenda.json` | Qué es |
| --- | --- |
| `version`, `generado`, `hoy`, `zona` | `hoy` es el día de Madrid al generar. |
| `historia_desde` | Primer día que se guardó historia. |
| `semanas` | 28 lunes: seis semanas atrás, la actual y 21 por venir. Las listas de abajo van en este orden. |
| `deportes.<id>` | `unidad` (`partidos`, `pruebas`, `torneos`, `carreras`), `competiciones` (sus claves) y los campos comunes. |
| `competiciones.<id>` | `nombre`, `deporte`, `alta`, `fuentes` y los campos comunes. |
| · `semanas` | Citas de cada semana. |
| · `dias` | De cada semana, siete valores de lunes a domingo. |
| · `desde`, `hasta` | Primer y último día con calendario conocido. |
| · `por_venir` | Citas de hoy en adelante, también más allá de las 28 semanas. |
| · `alta` | Día en que la competición entró en las estadísticas. |
| · `fuentes` | `{fuente: día en que empezó a aportar citas}`. |

Cómo se lee:

- **`null` no es cero.** `0`: ese día no hay citas, pero la competición las tiene antes
  y después en la misma lectura, o enlaza con la última semana cerrada (un parón de más
  de los 45 días que alcanza la lectura). `null`: no se sabe. Una semana puede traer una
  cifra y días en `null`: la cifra es solo de los días conocidos.
- **El total de un deporte es lo conocido:** puede incluir competiciones que aún no
  tienen fechas para esa semana. Se ve en el `null` de cada una.
- **Las semanas no se suman** para sacar un mes, ni los días para sacar la semana:
  una cita de varios días cuenta una vez en cada semana y en cada día que toca.
- **Las competiciones no suman su deporte** en atletismo: una prueba de dos
  federaciones cuenta en las dos y una sola vez en el total.
- **Fuente nueva:** si `alta`, o el día de una de sus `fuentes`, es posterior a
  `historia_desde`, el salto de la serie puede venir de ahí y no de que haya más deporte.

**Historia:** `{version, desde, competiciones, semanas, pendientes}`.

- `semanas`: `{lunes: {deporte: {total, competiciones: {id: cifras}}}}`, solo las
  cerradas. `total` y `cifras` son `[citas, [siete días]]`.
- `competiciones.<id>`: `alta` y `fuentes`, `{fuente: [alta, día de su última cita]}`,
  vacío si solo trae canceladas. `pendientes`: `[lunes, deporte]` que esperan una fuente.
- **Lo abierto sale de la lectura de hoy:** la semana en curso, las futuras y las
  pasadas sin cerrar. No se mezcla con lecturas anteriores.
- **Cada semana de un deporte se cierra una vez,** tres días después de acabar (el
  miércoles), con las cifras de esa lectura, y no se vuelve a tocar. La primera pasada
  cierra de golpe las semanas acabadas que alcanza enteras.
- **Si falta una fuente, el deporte espera:** cuando la lectura no trae nada, ni
  cancelado, de una fuente que tenía citas de esa semana en adelante. Se intenta en cada
  pasada; a los 30 días se cierra con lo que haya, por si la fuente se ha cambiado por
  otra. Mientras falte, los días sin citas de su competición y del total son `null`, no
  `0`, también al cerrar. Un deporte del que no se sabe nada no se cierra: queda en `null`.
- **Límites:** lo que se cancele, se mueva o aparezca después del cierre no corrige la
  semana cerrada; una cita movida entonces a otra semana cuenta en las dos. Si una fuente
  sigue llegando pero con menos citas, no se nota. Mientras falta una fuente, las semanas
  abiertas salen sin sus citas. Si una semana pendiente pasa de los 45 días sin que haya
  habido pasada, se queda sin cerrar y sale un aviso en el registro.
- **Ante algo raro no se escribe** y queda un aviso en el registro: historia ilegible,
  de otra versión o ausente cuando ya se había publicado, o lectura sin ninguna cita
  deportiva. La Agenda se publica igual. Para empezar de cero a propósito hay que
  borrar los dos JSON.

## Operación

Workflow **Calendario**: `recoger` (cultura), `deportes` (temporadas y
descubrimiento; publica), `reclasificar`, `preparar-nucleo` y `publicar`. El
cron hace `recoger` y `deportes` con `--cadencia`. Para revisar ya una
colección sin esperar su cadencia: `deportes` con `colecciones` (p. ej. `wrc,nba`) y
`forzar`; no salta la espera tras un error de temporada. Cada publicación revisa
las fuentes guardadas (`python -m agenda.publicacion --turso --revisar`, el
mismo informe que `agenda.revision`) con la carga que usa para publicar.

El workflow ejecuta todo en un proceso, `python -m agenda.pasada --paso "CLI
args" … --paso-tolerado "CLI args"`, con un `Almacen` compartido
(`turso.compartido`): el núcleo se lee una vez y cada paso guarda al terminar
(cada agenda cultural por separado). Un paso tolerado que falla conserva lo ya
guardado y la pasada sigue hasta los pasos finales; sale con 1 al final. Un conflicto de
revisión (otro escritor) o un error de Turso la detienen; un guardado incierto
obliga a releer.

Solo el cron activa `--cadencia`. `--paso-reloj "GRUPO::CLI args"` es tolerado:
cultura y cada fuente de atletismo tienen relojes de 24 h menos 3 h de margen,
anotados en `agenda_estado` (`reloj:<grupo>`, `ultima` y `proxima_revision`,
más `errores` y `ultimo_error` tras un fallo), sin avanzar la revisión del núcleo.
Sin fila, toca recoger. Un fallo espera creciente (tick siguiente, dos ticks, 21 h)
o lo que pida `Retry-After`, y esa anotación no fuerza publicar. `GuardadoParcial`
indica que la fuente guardó y solo falló un complemento: avanza el reloj y el paso
queda fallido. Preparación del núcleo y operación
se permiten en todos los ticks. `--paso-final` (publicación) y
`--paso-final-tolerado` (revisión de atletismo) se omiten si no hubo filas
escritas en Turso y no venció `publicacion`; solo el final no tolerado anota ese
reloj tras éxito. Cada omisión aparece en el log. Sin `--cadencia`, incluidos
los lanzamientos manuales, todos los pasos se ejecutan y no anotan relojes.

Cada paso tolerado que llega a ejecutarse anota en `agenda_estado`
(`vigilancia:<grupo o CLI>`) sus fallos seguidos, desde cuándo y el último error,
y su recuperación; un paso omitido por su reloj no cuenta, ni `operacion` mientras
lo que falló solo se omite por su enfriamiento (`operacion.pendientes`). Tras la pasada, aunque
falle, `agenda.vigilancia --issues` abre un issue por paso con dos fallos seguidos,
lo actualiza en silencio (comenta solo un error distinto) y lo cierra al
recuperarse; si vuelve a fallar, reabre el mismo. El repositorio es público: el
error se publica sin consultas de URL ni cadenas con aspecto de clave.

```sh
# Cultura en Turso (ventana inclusiva, 31 días por defecto, máximo 91).
python calendario.py --turso --recoger-cultura madrid --recoger-cultura kulturklik \
  --inicio 2026-10-25 --fin 2026-11-24

# Galicia: ventana gallega y revalidación de conocidas; inventario de IDs comprobados.
python calendario.py --turso --recoger-cultura cultura-galicia

# Deportes: estado, pasada con descubrimiento y recogida manual de una colección.
python -m agenda.operacion --turso --estado
python -m agenda.operacion --turso --ejecutar --descubrir
python -m agenda.operacion --turso --ejecutar --descubrir --coleccion wrc --forzar
python calendario.py --turso --recoger-deporte feb --temporada-feb 2026 --competicion-feb 4

# Sin red: muestras locales sobre SQLite y exportación del núcleo.
python calendario.py --db /tmp/agenda.sqlite \
  --entrada-deporte espn-primera=tests/fuentes/muestras_calendario/deportes/espn-primera.json \
  --exportar-nucleo --salida /tmp/nucleo.json

# Informe de retención (no borra): eventos puntuales terminados hace más de 45 días.
python -m agenda.retencion exportacion.json --ahora 2026-12-11T12:00:00Z
```

SQLite solo sirve para pruebas y copias. En producción el **núcleo** vive en el
bucket privado `voceiro-agenda` de R2, un objeto inmutable por fuente y
contenido (`nucleo/v2/<fuente>/<sha256>.json.gz`, [nucleo_r2.py](nucleo_r2.py));
Turso guarda el piloto, el control deportivo, la lectura, la revisión global y,
en la fila `nucleo_r2` de `agenda_estado`, el manifiesto `{fuente: huella}`.
Guardar sube primero los objetos nuevos (`IfNoneMatch: *`; uno ya existente se
comprueba y se reutiliza) y después confirma manifiesto, esqueleto, control y
revisión en una sola transacción. Si Turso falla, los objetos quedan huérfanos y
la revisión sigue identificando el núcleo anterior. El catálogo no va en los
objetos: vive en el esqueleto SQL. Un `Almacen` sin `AGENDA_R2_*` se niega a
cargar. Los huérfanos y el formato v1 (`nucleo/v1/`, ficheros mutables más
`indice.json`) se conservan; su limpieza es manual y sin escritores en marcha.

La migración a v2 sube el esquema a 5 en la misma transacción que el
manifiesto: un cliente que espera el esquema 4 ya no carga ni guarda. Desde
entonces volver atrás exige reconvertir el núcleo, no solo revertir código.

```bash
# Una vez (repetible): de Turso o de R2 v1 a objetos v2. En Actions: operación migrar-nucleo.
python -m agenda.nucleo_r2 --migrar
```

Las claves (`OCBLACKTOP_API_KEY`, las de Turso y `AGENDA_R2_*`) viven solo en el servidor.

## Pendiente

- **Revisar el cliente:** comprobar la interfaz de Agenda y Deportes, ya
  activada en el código, y su comportamiento en móvil y con teclado.
- **Antes de separar workflows o particionar:** WTA oficial y ESPN WTA crean la
  misma identidad de circuito (`agenda/oficial_wta.py`, `agenda/espn_tenis.py`), y
  publicar lee el núcleo antes que el control, sin captura conjunta. Hoy no fallan
  porque el workflow serializa `calendario-turso`; con escritores independientes sí
  podrían.
- **Fecha de un partido movido:** hasta que reaparece en la ventana sigue
  publicada la fecha anterior; falta distinguirlo en la tarjeta.
- **Retención y retirada:** poda de 45 días sin activar, a revisar en enero de
  2027: hoy retiraría 11 eventos y 10 KB; con el stock actual serían 5.204 y un
  44 % de R2 a 90 días. Los eventos deportivos de fuentes culturales pueden
  borrarse. Antes de activarla: política de reimportación y borrado
  transaccional de dependencias exclusivas, incluidas evidencias parciales; inventario completo por función en
  Málaga, cuya identidad incluye la fecha (como ya hace CyL).
- **Clasificación:** revisar únicamente los asuntos abiertos del
  [clasificador común](clasificacion.md#pendiente-de-revisar).
- **Fuentes nuevas:** por el orden de la [lista cerrada](fuentes.md#lista-cerrada)
  (Barcelona, Cataluña, Málaga, esMadrid…), cada una con el
  [contrato de fuente](fuentes.md#contrato-de-fuente); sus recintos con
  coordenadas se ubican con los [límites municipales](../shared/territorios/README.md#límites-municipales) del IGN.
- **Lectores por formato** (ICS completo, JSON-LD schema.org/Event, RSS) con un
  registro declarativo de fuentes, para ampliar a comunidades y ayuntamientos.
  Todavía no implementados: Vidmar solo cubre su subconjunto ICS y el RSS de
  noticias no interpreta citas.
- **Consultas puntuales:** acreditar [jornadas oficiales](resultados-diseno.md).
- **Atletismo:** circuitos, filtros y World Athletics;
  [pendiente](atletismo.md#pendiente).
- **Seguir:** guardado y seguimiento por objetivo en un documento cifrado
  separado (`calendario-personal`, misma clave de sincronización con otra
  derivación); novedades por objetivo, tipo de cambio y revisión. Diseñado,
  sin implementar.
- **Alrededores** (búsqueda por distancia): por diseñar.

### Lectores y escalado

Adaptado del contrato de lectores de `boletines-es` (`CONTRATO.md`): cada pieza
sabe una cosa y las fuentes nuevas se suman declarando, no ramificando código.

| Pieza | Dónde | Qué hace | Qué no hace |
|---|---|---|---|
| Red | `recogida.descargar` | Única salida: User-Agent, límite de bytes, presupuesto y registro por petición | No interpreta respuestas |
| Familia | `familias.py` (`ckan`, `euskadi`, `zaragoza`, `opendatasoft`) | Recorre una API paginada entera y devuelve filas e inventario de IDs; lanza ante total cambiante, ID repetido o página vacía | No conoce el núcleo ni la ventana |
| Fuente | `madrid.py`, `kulturklik.py`, `zaragoza.py`, `cyl.py` | Declara `FUENTE`, `FAMILIA`, `URL_RECOGIDA`, `CAMPO_ID`, `TIPO_EXTERNO`, `FECHAS`; `importar` traduce sus campos al núcleo | No descarga |
| Registro | `registro.CULTURA` | Lista única de fuentes culturales para la CLI, la recogida y el inventario | — |
| Comunes | `presencia.py`, límites municipales, constructor | Retirada con alcance acreditado, municipio por coordenadas | No deducen ausencias fuera del alcance |

Reglas para cada fuente nueva:

1. **Respuesta completa o nada.** La familia distingue vacío acreditado (total
   cero declarado), respuesta parcial y fallo; solo la completa acredita
   ausencias. La ventana de fechas filtra después, nunca antes del inventario,
   y no excluye una cita ya conocida: aplazada lejos, se actualiza igual.
   Con una API por ventanas (Galicia) se revalidan por ID, en gallego, las
   conocidas cuya fecha guardada solapa la ventana y no llegaron (también sin
   fecha). Solo `publicar: 0` en el detalle acredita retirada; un 404, 403,
   timeout o detalle parcial avisa y conserva el estado. El inventario declara
   `alcance: ids_comprobados` y guarda solo las despublicaciones con evidencia.
2. **Identidad de función.** ID propio si la fuente lo da (Zaragoza
   `subEvent.id`); si no, obra + fecha de inicio (CyL, Málaga) con un
   `TIPO_EXTERNO` que lo diga (`funcion_obra_fecha_v1`). Es una entrada de
   programación: si la fecha cambia, se retira y aparece otra, sin afirmar
   aplazamiento. La obra es siempre actividad (objetivo estable para seguir) y
   la fuente declara `obra(id)` para que sus filas se actualicen fuera de la
   ventana. Una colisión (misma obra y día en dos recintos) detiene la fuente;
   no se resuelve con ordinales ni huellas. Antes de importar quedan fijados la
   unidad, los componentes y la serialización de la clave: después solo se
   cambia migrando.
3. **Territorio por coordenadas.** El recinto guarda el bloque `coordenadas`
   y el municipio lo acreditan los límites del IGN; los códigos propios de la
   fuente solo con correspondencia revisada. Si la cita declara el nombre oficial
   de otro municipio de la misma provincia, queda sin territorio
   (`municipio_declarado_distinto`), solo esa cita. El nombre contradice, nunca
   ubica; una pedanía con el nombre de otro municipio de su provincia daría un
   conflicto falso (ninguno en la copia del 6/11/2026). Una coordenada errónea
   se descarta en `puntos-revisados.json`, por referencia y punto exactos: si la
   fuente la cambia o la retira, deja de aplicarse.
4. **Evidencia recortada** a los campos que se usan, para que un cambio
   irrelevante no cree observaciones nuevas. Las entidades compartidas
   (recinto, municipio, obra) llevan documento propio con sus campos, no el
   de la cita: si no, cada cambio de una cita suma evidencia a todas.
5. **Muestra versionada** de la respuesta en `tests/fuentes/muestras_calendario`.

Pendiente: familias Socrata, ICS y JSON-LD `schema.org/Event`; grabar y
reproducir respuestas desde la red común; constructor cultural común (hoy cada
`importar` repite fuente, documento, recinto y tema).

## Pruebas

`tests/fuentes/test_agenda.py`, `test_agenda_estadisticas.py`, `test_calendario_*.py`,
`test_adaptadores_deportivos.py`, `test_deportes_actualizaciones.py`,
`test_control_temporadas.py`, `test_temporadas.py`, `test_fuentes_oficiales.py`
y `tests/workers/calendario.test.mjs`. Todas las peticiones son simuladas; las
escrituras Turso se prueban contra un emulador con SQLite real. Las muestras y
su procedencia están en
[tests/fuentes/muestras_calendario](../tests/fuentes/muestras_calendario/README.md).
