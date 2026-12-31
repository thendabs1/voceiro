
/* ═══════════════════════════════════════════════════════════════
   IMPORTS COMPARTIDOS
   El parser vive en shared/parser.js y se copia a public/parser.js
   (mismo origen que este HTML, servido por GitHub Pages).   Fuente única para frontend y worker. No duplicar.
   ═══════════════════════════════════════════════════════════════ */
import {
  parseQuery,
  parseRelativeDate,
  normalize,
  normStrict,
  normDomain,
  tokenizeQuery,
} from './parser.js';
// Núcleo del buscador (shared/busqueda/): una sola definición de qué casa.
import { interpretarConsulta, paraPrensa } from './busqueda/consulta.js';
import { coincide, palabrasDe, rangosResaltado } from './busqueda/texto.js';
import { compilarTemas, temasQueCasan, compiladoDeTemas, etiquetaVisible } from './busqueda/temas.js';
import { normalizarRegla, compilarRegla } from './busqueda/reglas.js';
import { comparador } from './busqueda/orden.js';
// Datos compartidos con el lector (shared/sync/): una regla de fusión.
import {
  normalizeUrlForMatch, fusionarPendientes, fusionarPerfil, limpiarPerfil,
  fusionarLeidas, fusionarModos, masReciente, huella, huellaModo,
  CAMPOS_PERFIL, LEIDAS_MAX, limpiarColores, CLAVES_COLORES,
} from './sync/fusion.js';
import { paletaPersonalizada, contraste, VARS_PERSONALIZADAS } from './tema/personalizado.js';
// Sincronización entre dispositivos (cliente y código; servidor: workers/cf-sync).
import { crearCliente, SERVIDORES_SYNC } from './sync/cliente.js';
import { generarCodigo, limpiarCodigo, formatearCodigo } from './sync/cripto.js';
// El tiempo (eltiempo:): búsqueda de municipios; la lista se importa al usarla.
import { indexar, sugerirMunicipios, municipiosExactos, provinciaDe } from './tiempo/lugares.js';
import {
  PESO, comunidadDeZona, zonaHorariaAviso, empezado,
  filtrarAvisos, agruparAvisos,
} from './tiempo/avisos.js';

// Estadísticas: comparar medios y ver una palabra por comunidad.
import { porMil } from './estadisticas/numeros.js';
import { MAX_MEDIOS, nombreSeccion, palabrasPropias, repartoHoras, repartoSecciones, titularesPorDia } from './estadisticas/comparar.js';
import { comunidadDe, idiomasSinPalabra, palabraPorComunidad, recuentosDe } from './estadisticas/comunidades.js';
import { variantesDe } from './estadisticas/variantes.js';

import { I18N, traducir, idiomaValido } from './idiomas/index.js';
// Consultas puntuales (libro:, pelicula:…): competiciones con ficha en ESPN.
import { ESPN, PREFIJOS_CONSULTAS, admiteConsultaESPN, MOTOR, admiteConsultaMotor, BALONCESTO, admiteConsultaBaloncesto, leerIdBaloncesto, destinoResultados } from './consultas/registro.js';
import { COMPETICIONES } from './consultas/competiciones.js';
import { AMBITOS, leerConsultaCalendario } from './calendario/consulta.js';
import { fechaValida, sumarDiasCalendario, diaEnZona, extremoVisible, ultimoDiaIncluido, ventanaCalendario, moverFecha } from './calendario/fechas.js';
import { nombresSesion, nombresEvento, enMinusculas } from './calendario/nombres.js';
// Comunidades y provincias para el «dónde» del calendario (los municipios, con el tiempo).
import { ADMINISTRACION } from './territorios/administracion.js';
