# Cosecha de titulares

`python recolector.py` coordina la cosecha. Las reglas y operaciones viven
en estos módulos, que también usan las herramientas de diagnóstico:

| Módulo | Responsabilidad |
| --- | --- |
| `config.py` | Límites, rutas, ediciones y dirección del relay. |
| `fuentes.py` | Sesión HTTP, RSS/Atom, sitemap, scraping, WordPress, Google News y selección de alternativas. |
| `descartes.py` | Secciones que no se recogen de cada medio: compras, patrocinado, horóscopos, resultados de sorteos, esquelas… |
| `texto.py` | Limpieza de titulares, URLs y dominios; hashes. |
| `fechas.py` | Fechas reales, relativas y estimadas; conversión a la hora de Madrid. |
| `catalogo.py` | Catálogo cargado bajo demanda, tablas de medios y ediciones. |
| `historico.py` | Relectura, fusión, deduplicación editorial y `state.json`. |
| `formatos.py` | Formato corto, índices de ventana y archivo e inventario de ficheros. |
| `publicacion.py` | Portadas y slices locales; registro de archivos escritos en el run. |
| `r2.py` | Descarga, subida ordenada y limpieza remota. |
| `turso.py` | Catálogo de medios, pasadas (`runs`) y tablas de estadísticas mediante HTTP v2. |
| `estadisticas.py` | Resúmenes por medio y día de las pasadas y los titulares publicados (sin red). |
| `palabras*.py` | De qué hablan los titulares: recuento, temas y buscador (sin red). |

La configuración se consulta en `config`, sin copiar valores mutables entre
módulos. Las credenciales de R2 y Turso se leen en sus respectivos adaptadores.
Importar los módulos no inicia la cosecha ni realiza peticiones.

`python estadisticas.py [días]` (workflow `estadisticas.yml`, a diario)
resume los últimos días en las tablas `medio_dia` y `dia_stats` de Turso y
publica en R2 `estadisticas.json` (índice y series de 30 días),
`estadisticas-dia-AAAA-MM-DD.json` (detalle de un día) y
`estadisticas-medio-<dominio>.json` (serie completa de un medio). La
limpieza de huérfanos de R2 no los toca: no siguen los patrones de los
ficheros del recolector.

El inventario y el manifest se suben después de los datos y en ese orden.
Si falla una subida, no se avanza el estado ni se limpia R2. La selección de
fuentes mantiene el acceso directo o mediante relay según el catálogo.

Las pruebas de `tests/fuentes` se ejecutan completas en CI, con respuestas
de red simuladas. Incluyen la generación y relectura entre dos runs.

## Almacenamiento y fechas

R2 conserva los titulares; Turso solo recibe catálogo, diagnóstico de pasadas
y resúmenes estadísticos. No hay escritura ni migración de noticias a Turso.
La agenda tiene su propia base independiente.

`config.py` mantiene 15 días de trabajo para fusión, una ventana pública de
30 días y archivo por medio de hasta 365 días. Hoy y los dos días anteriores
se pueden reescribir; los índices públicos se actualizan después de los datos.

El formato corto de los ficheros diarios es:

| Campo | Contenido |
| --- | --- |
| `d`, `t`, `u`, `f` | Dominio, titular, enlace y fuente. |
| `p` | Fecha declarada: `HH:MM` si corresponde al día del fichero en Madrid; ISO completo si no o si la hora es ambigua por cambio de horario; `AAAA-MM-DD` cuando solo consta el día. |
| `e` | Fecha estimada para noticias sin hora propia; se conserva la primera estimación y se acota al día conocido. |
| `c` | Primera recogida conservada; no se sustituye en cada pasada. |
| `a` | Alternativas, con su dominio, enlace y fechas propios; fuente y titular cuando difieren del representante. |

En memoria, `dia_pub` conserva el día sin hora separado de `fecha_pub`.
Una fecha de día no es medianoche. Se conserva la primera fecha válida salvo
mejora de precisión. La agrupación usa la declarada dentro del margen de seis
horas desde la primera recogida; después, estimada o recogida. Este margen
no demuestra que una fecha sea de publicación y no de celebración.

Si una fuente escribe la hora en una zona que no declara, o declara otra, se
anota en `zonas` del catálogo (`medios.py`), por tipo de fuente. Afecta solo a
las horas escritas, no a las relativas ni a los timestamps, y no corrige lo ya
publicado. Para detectarlo: un retraso mínimo entre publicación y recogida
pegado a 60, 120… minutos, contrastado con la hora del artículo.

## De qué hablan los titulares

`python palabras.py` (mismo workflow, detrás de las estadísticas) publica los
`palabras*.json`. En `cosecha/`, `palabras.py` trocea, cuenta y saca los
temas; `palabras_buscador.py`, el índice y lo propio de cada medio y
comunidad; `palabras_ajustes.py` reúne las listas y umbrales, y
`palabras_nombres.py` lee la tabla de nombres. Se cuenta la prensa nacional,
regional y deportiva de España (`en_ambito`), con las copias de `a` como
titulares de su medio y uno por medio y texto: la misma cuenta en los casos y
en los totales que los dividen.

### Tabla de nombres (`nombres.json`)

Junta en uno lo que se escribe de varias maneras. Cada ficha:

| Campo | Contenido |
| --- | --- |
| `id` | Fijo: con él se guardan los recuentos. No se cambia ni se reutiliza. |
| `nombre` | Lo que se enseña. Tiene que ser una de las formas. |
| `tipo` | `persona`, `institucion`, `partido`, `club`, `lugar`, `deporte` o `concepto`. |
| `formas` | Cómo se escribe, también en otras lenguas. |
| `salvo` | Expresiones que la contienen y son otra cosa: no cuentan. |
| `catalogo` | En lugar de `id` y `tipo`, para lugares y deportes: `provincia:12`, `municipio:20069` o `concepto:balonmano`. Las formas salen de `shared/`; `formas` solo añade las que falten. |

- No distingue tildes. Una palabra con mayúscula en la forma la exige en el
  titular (al empezar frase no se sabe y vale): «IA» no es el «ia» catalán.
- Donde casan varias, la más larga. Un titular con dos formas cuenta una vez.
- Un `salvo` se lleva todas sus palabras, así que acaba donde deja de hacer
  falta: con «el Congreso de», en «el Congreso de EE UU» no cuenta el Congreso
  y sí Estados Unidos; con «el Congreso de EE UU» no contaría ninguno.
- Una forma no puede estar en dos fichas: la carga falla.
- Lo ambiguo no se junta. «Barcelona» es la ciudad y «el / del / al Barcelona»,
  el club, porque una ciudad no lleva artículo. «Madrid» o «Sánchez» a secas
  no van en ninguna ficha.

Un cambio en la tabla vale para los días que aún tienen titulares (30). En los
más antiguos, un nombre nuevo es «sin dato» (`null`), y uno con formas nuevas
también, salvo si ese día no pudo salir ninguna de las que cambian. Lo mismo
los nombres que comparten palabras con una forma o un `salvo` que cambia en
otra ficha: al añadir el club «el Castellón», la provincia deja de contar ahí.

### Contrato de los `palabras*.json`

Todos llevan `generado`. Se rehacen cada noche, menos los temas y recuentos de
los días que ya no cambian; el índice cubre los días que
aún tienen titulares (`periodo`, hasta 30) y sus series, hasta 90, con los
recuentos guardados. La limpieza de R2 no los toca.

| Fichero | Qué trae |
| --- | --- |
| `palabras.json` | Lo que hace falta para leer los demás. Se sube el último. |
| `palabras-temas-DIA.json` | Los temas de un día, con su cifra, su serie y ejemplos. |
| `palabras-temas-titulares-DIA.json` | Todos los titulares de cada tema. Al abrir un tema. |
| `palabras-b-NNN.json` | Índice: la ficha de cada palabra. |
| `palabras-t-NNN.json` | Los titulares más recientes de cada palabra. |
| `palabras-lista.json` | `palabras`: `[clave, texto, titulares]` de las más usadas, de más a menos, para completar mientras se escribe. |
| `palabras-medio-DOMINIO.json` | Un medio: palabras, lo propio, horas y secciones. |
| `palabras-comunidades.json` | De qué se habla en cada comunidad más que en las demás. |
| `palabras-recuento-DIA.json` | Recuento para guardar, sin filtrar. No es para la interfaz. |

**Cómo contar bien**

- Un titular cuenta una vez por palabra, y una por medio y texto al día.
- `null` en una serie es «sin dato»: un día sin leer, o una palabra que
  entonces no se contaba como hoy (un nombre o una expresión nuevos). `0`, que
  no salió. Nunca pintar un `null` como 0.
- **Nunca dividir entre un total de otro fichero.** Por la caché, o si una
  noche se corta la subida, dos ficheros pueden ser de noches distintas. Cada
  uno trae los suyos: los trozos del índice, `titulares_dia` (para comparar
  días: un domingo hay menos) y `titulares_medio`; el de un medio, el de
  comunidades y los de temas, `titulares`.
- Los medios van en `d` como posición en la lista `medios` **del mismo
  fichero**, y las series acaban en su `hasta`: el elemento `i` por el final es
  `hasta` menos `i` días. Series de dos ficheros se casan por fecha.
- Al comparar dos palabras, cada una con el total y el `periodo` de su trozo.
  Si los periodos no son el mismo, en la curva van solo los días comunes y las
  cifras se enseñan con su periodo.
- Los días desde `provisional_desde` todavía pueden cambiar.
- El número de trozos no cambia de una noche a otra. Si hay que cambiarlo, los
  ficheros nuevos llevan otro nombre.

**`palabras.json`**: `dias` (seguidos, los de las series), `titulares` y
`medios_dia` (por día), `periodo` `[desde, hasta]`, `sin_titulares` (días del
periodo de los que solo queda el recuento: están en las series, no en `n` ni
en los totales por medio; un día del que no queda nada no está aquí y es `null`
en `titulares`), `provisional_desde` (o `null`), `trozos` `{indice, titulares}`, `minimos` `{palabra, expresion}`,
`medios` `{dominio: {n, g, l, titulares}}` (nombre, grupo, idioma y titulares
del periodo), `sugerencias` `[[clave, texto, titulares]]` (los del
periodo, los mismos que da su ficha o `r`; la que no sale no está), `temas` (días con fichero, del
último al primero) y `gramaticales` (palabras que no están en el índice).

**Temas de un día**: `fecha`, `provisional`, `titulares`, `medios` y `grupos`
`{grupo: [titulares, medios]}` (los mirados: sin la prensa deportiva ni las
fórmulas; es entre lo que se divide), `dias` (los de las series) y `temas`, en
orden. De cada tema: `id`, `nombre` (una a tres partes; se escriben juntas con
« · »), `claves` (las del buscador), `titulares`, `medios`, `habitual` (medios
que llevaban algo parecido un día normal de las dos semanas anteriores),
`serie` `{titulares, medios}`, `grupos` `{grupo: [titulares, medios]}`,
`concentra` (grupos regionales con 3 titulares o más y al menos la cuarta parte
del tema, donde ocupa más del doble que en el resto junto: sale de dividir los
dos `grupos`) y
`ejemplos` `[{d, t, u, h}]`, de medios distintos y el más representativo el
primero. En el otro fichero, `temas` `{id: [{d, t, u, h}]}`, del más reciente
al más antiguo; ahí se busca un enlace para saber en qué tema está. `d` es el
dominio y `h`, `HH:MM` o vacía.

**Buscar una palabra**

1. Partir lo escrito igual que un titular y unirlo con espacios: es la clave.
   Sin tildes ni diéresis (la ñ y la ç se quedan), en minúscula, sin el
   artículo elidido («l'Hospital») y con el guion solo si toca una cifra.
2. Trozo: FNV-1a de 32 bits de su UTF-8, módulo `trozos`, con tres cifras.
3. En `palabras-b-NNN.json`: `p[clave]` es la ficha; si no, `a[clave]` lleva a
   otra clave (plural, sigla, otra forma de un nombre) y se repite desde 2 (si
   allí no está, es de otra noche: «sin dato», no 0); si no, `r[clave]` son
   sus titulares, menos de `minimos.palabra`. Si no está en
   ninguno, no sale; salvo que esté en `gramaticales`, sea un número de una o
   dos cifras o tenga varias palabras: una expresión solo existe desde
   `minimos.expresion` titulares distintos, y no se sabe si sale menos.

```js
const RE = /[\p{L}\p{N}]+(?:[’'·][\p{L}\p{N}]+|(?<=\p{Nd})-[\p{L}\p{N}]+|-\p{Nd}[\p{L}\p{N}]*)*/gu;
const clave = texto => (texto.match(RE) || []).map(p =>
  (p.length > 2 && /^[ldsnmt]['’]/i.test(p) ? p.slice(2) : p).toLowerCase()
    .normalize('NFD').replace(/[\u0300\u0301\u0302\u0308]/g, '').normalize('NFC')
    .replaceAll('’', "'")).join(' ');
function trozo(clave, trozos){
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(clave)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h % trozos;   // con 256: vivienda 21, inteligencia artificial 85, españa 169
}
```

Cada trozo trae `hasta`, `periodo`, `titulares_dia` (por día, como las series),
`medios` y `titulares_medio` (en el mismo orden, los del periodo), y `p`, `a` y
`r`. Ficha de una palabra (faltan las que no traen nada):

| Campo | Contenido |
| --- | --- |
| `t` | Cómo se enseña: la forma que más se usa («elecciones», con clave `eleccion`). |
| `n` | Titulares en el periodo. El total que lo divide es la suma de `titulares_medio`. |
| `s`, `m` | Series de titulares y de medios distintos por día, hasta `hasta`. |
| `np` | 1 si es un nombre propio. |
| `v` | `{forma: titulares}` de lo que se ha juntado, si hay más de una. |
| `d` | De tres en tres: medio, titulares y cuántos de ellos llevaba también otro medio ese día. Están **todos**, sin corte: el total por comunidad o idioma se suma de aquí con `medios` de `palabras.json`. |
| `j` | `[[clave, texto, titulares]]` con las que sale mucho más de lo que tocaría. |
| `x` | `[[clave, texto, titulares]]` de expresiones que la contienen. |

**Dónde hay corte y dónde no.** De una palabra con ficha están todos los
medios que la llevan, aunque sea una vez: un medio que no está en `d` es un
cero de verdad si está en `medios` de ese mismo trozo, que solo trae los que
tienen titulares en su periodo; si no está, no hay dato, aunque lo traiga
`palabras.json`, que puede ser de otra noche. Sí tienen corte, y lo que falta no es un cero:

| Qué | Corte |
| --- | --- |
| Palabras con 1 o 2 titulares | Solo la cifra, en `r`: sin medios, serie ni titulares. |
| Expresiones | Desde 5 titulares distintos en el periodo. |
| `j` | 12, juntas en 3 titulares o más y al menos el triple de lo que tocaría. |
| `x` | Las 8 mayores. |
| Titulares por palabra | Los 25 últimos, uno por texto y día, aunque cambien las mayúsculas. |
| `palabras` de un medio | Desde `minimo` (2) titulares en él. |
| Temas de un día | 30, con 6 medios o más. |

Solo se juntan los plurales, cuando el singular también se usa, y las formas
de la tabla de nombres. Nunca por prefijo: «vino» no trae «vi» ni «vinoteca».
Ante la duda, el plural va aparte: «ganas» no es de «gana», ni «obres» (obras)
de «obre». Lo que se escribe igual sin tildes cuenta igual: «gana» es el verbo
y el apetito, y «paso» también es «pasó».
Se juntan en la misma lengua: «habitatge» es otra clave que «vivienda».

En `palabras-t-NNN.json` (otro número de trozos), `p[clave]` son posiciones en
`t` (también trae `hasta`, `periodo` y `medios`), de más a menos reciente: `[medio, titular, enlace, día, hora, cuántos
medios más lo llevan]`. Son los últimos 25; el total es `n`.

**Un medio**: `dominio`, `n`, `g`, `l`, `periodo`, `titulares`, `compartidos`
(los que llevaba también otro medio), `horas` (24 cifras, solo de las que
declara el medio, o `null`), `secciones` `{nombre: titulares}` con
`secciones_completas`, `palabras` `[clave, texto, titulares, compartidos, np,
vale]` desde `minimo` titulares (las que solo usa él dos veces no tienen ficha
en el índice, solo `r`), `frente` `{grupo, l, medios, titulares}` con quién se
compara (los de su grupo en su idioma; si son pocos, toda la prensa regional en
ese idioma; `grupo` vacío, todos los de su idioma) o `null` si no hay bastante, y
`propias` `[{k, t, n, por_mil, demas}]`: las que usa más que ellos, por cada
mil titulares de unos y otros. Un medio de otro grupo no tiene fichero.

`vale` es 1 si la palabra puede ir en lo propio de ese medio, antes de comparar:
dice algo por sí sola (ni «EE» ni «euros» ni «vivo»), no es el nombre del medio
y sale en 4 titulares distintos o más, sin fórmulas. Es la criba de `propias`,
que además pide 8 titulares y que no sea un sitio de su comunidad.

**Comunidades**: `{comunidad: {medios, titulares, mayor: [medio, titulares],
estado, l, solo_nombres, propias}}`. `estado`: `ok`, `pocos` (menos de 1.000
titulares) o `un_medio` (pone más del 80 %); solo `ok` trae `propias`, con las
de antes y `medios`. Se compara dentro del idioma en que más se publica allí
(`l`); si fuera casi no lo hay, solo los nombres propios (`solo_nombres`). Sin
nombres de sitio ni gentilicios de esa comunidad. La comunidad es la del
medio, no la del asunto.

En lo propio no cuentan las fórmulas (horóscopo, sorteos, dónde ver) ni las
fechas, en ninguna de las dos partes.

**Recuento de un día**: lo que queda para las series cuando el día sale de la
ventana. Se escribe mientras el día puede cambiar y otra vez en sus tres
últimas noches dentro. Si el día desaparece antes de cerrarse (sus titulares
pasaron a otra fecha), el que quedó no se usa. `fecha`, `medios`, `titulares`
(por medio), `reservadas` (las formas que entonces contaban como un nombre y no
como palabra o expresión), `huella` (SHA-256 de todo menos `generado`) y mapas
`{clave: [medio, titulares, medio, titulares…]}`:

| Mapa | Qué lleva |
| --- | --- |
| `palabras` | Todas, tal cual, con gramaticales y plurales. |
| `juntas` | Las que ese día salieron en varias formas (`formas` `{clave: [forma]}`), contadas una vez por titular: sumar las filas de `palabras` contaría dos veces el que lleva las dos. |
| `expresiones`, `nombres` (por `id`) | Vacía, se buscó y no salió; si no está, no se buscaba. |
| `tabla` | `{id: formas}` de los nombres ese día, con `-` delante de los `salvo`. |

Si hoy un plural, una expresión o un nombre no se cuentan como entonces, ese
día es `null`: ante la duda, sin dato. Un recuento cuya `huella` no cuadra es un
día sin dato, y no impide publicar lo demás. Si cambian sus campos,
los ya guardados quedan sin dato.

## Diagnóstico y límites de cobertura

Empezar por los logs y `runs.intentos`: indican alternativas probadas y fuente
elegida. Que una fuente devuelva titulares no acredita frescura ni cobertura
completa. Las alternativas no utilizadas en una pasada tampoco quedan probadas.
Para una comprobación puntual, usar
[salud de fuentes o diagnóstico por URL](../tests/README.md).

Las fechas se toman de cada noticia o tarjeta, nunca de la colección ni de
tarjetas vecinas. Algunas fuentes solo dan día o necesitan estimación; una
periodicidad larga no prueba inactividad. Los bloqueos locales y de Actions
pueden diferir. El [seguimiento pendiente](../PENDIENTES.md#cosecha-y-fechas)
recoge las revisiones aún abiertas, sin repetir barridos del catálogo.
