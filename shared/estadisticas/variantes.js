// shared/estadisticas/variantes.js
// La misma palabra en castellano, catalán, gallego y euskera. Sin esto,
// Cataluña o Galicia parecen no hablar de vivienda: escriben «habitatge».
//
// Un * al final vale por cualquier terminación (el euskera declina). Las
// claves van como en el índice: minúsculas y sin tildes. Solo asuntos comunes
// con traducción clara; un nombre propio no necesita estar aquí.

export const IDIOMAS = ['es', 'ca', 'gl', 'eu'];

const TABLA = `
vivienda viviendas | habitatge habitatges | vivenda vivendas | etxebizitz*
alquiler alquileres | lloguer lloguers | aluguer alugueres alugueiro alugueiros | alokairu*
sanidad | sanitat | sanidade | osasungintza*
hospital hospitales | hospital hospitals | hospital hospitais | ospital*
medico medicos | metge metges | medico medicos | mediku*
educacion | educacio | educacion | hezkuntz*
colegio colegios escuela escuelas | escola escoles col·legi col·legis | colexio colexios escola escolas | ikastetxe* eskola*
universidad universidades | universitat universitats | universidade universidades | unibertsitate*
incendio incendios | incendi incendis | incendio incendios lume lumes | sute* suteak
lluvia lluvias | pluja pluges | chuvia chuvias choiva choivas | euri*
nieve | neu | neve | elur*
sequia sequias | sequera sequeres | seca secas | lehorte*
accidente accidentes | accident accidents | accidente accidentes | istripu*
huelga huelgas | vaga vagues | folga folgas | greba*
empleo empleos | ocupacio feina | emprego empregos | enplegu*
paro desempleo | atur | paro desemprego | langabezi*
salario salarios sueldo sueldos | salari salaris sou sous | salario salarios soldo soldos | soldat*
pension pensiones | pensio pensions | pension pensions | pentsio*
presupuesto presupuestos | pressupost pressupostos | orzamento orzamentos | aurrekontu*
impuesto impuestos | impost impostos | imposto impostos | zerga*
precio precios | preu preus | prezo prezos | prezio*
vino vinos | vi vins | vino vinos | ardo*
turismo | turisme | turismo | turismo*
inmigracion migrantes | immigracio migrants | inmigracion migrantes | immigrazio* migratzaile*
violencia | violencia | violencia | indarkeri*
juez jueza jueces juicio | jutge jutgessa jutges judici | xuiz xuiza xuices xuizo | epaile* epaiket*
policia policias | policia policies | policia policias | polizi*
muerte muere | mort mor | morte morre | heriotz*
elecciones | eleccions | eleccions | hauteskunde*
gobierno | govern | goberno | gobernu*
alcalde alcaldesa | alcalde alcaldessa | alcalde alcaldesa | alkate*
ayuntamiento ayuntamientos | ajuntament ajuntaments | concello concellos | udal*
tren trenes | tren trens | tren trens | tren trena trenak trenbide*
carretera carreteras | carretera carreteres | estrada estradas | errepide*
playa playas | platja platges | praia praias | hondartz*
fiesta fiestas | festa festes | festa festas | jai jaia jaiak festa*
navidad | nadal | nadal | gabon* eguberri*
loteria | loteria | loteria | loteria*
futbol | futbol | futbol | futbol*
mujer mujeres | dona dones | muller mulleres | emakume*
joven jovenes | jove joves | mozo mozos moza mozas xove xoves | gazte*
energia | energia | enerxia | energia*
agua | aigua | auga | ur ura uraren
`;

const FILAS = TABLA.trim().split('\n').map(fila => fila.split('|').map(x => x.trim().split(/\s+/)));
const INDICE = new Map();
for (const fila of FILAS){
  for (const formas of fila) for (const f of formas) if (!INDICE.has(f)) INDICE.set(f, fila);
}

// { formas, idiomas } de una palabra ya plegada; null si no está en la tabla.
export function variantesDe(palabra){
  const fila = INDICE.get(palabra)
    ?? FILAS.find(f => f.some(formas => formas.some(x => x.endsWith('*') && palabra.startsWith(x.slice(0, -1)))));
  return fila ? { formas: [...new Set(fila.flat())], idiomas: [...IDIOMAS] } : null;
}

// Claves del índice que casan con las formas (con * al final, por inicio).
export function clavesDe(formas, claves){
  const exactas = new Set(formas.filter(f => !f.endsWith('*')));
  const inicios = formas.filter(f => f.endsWith('*')).map(f => f.slice(0, -1));
  return [...claves].filter(k => exactas.has(k) || (!k.includes(' ') && inicios.some(i => k.startsWith(i))));
}
