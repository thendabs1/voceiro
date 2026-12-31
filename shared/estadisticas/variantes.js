// shared/estadisticas/variantes.js
// La misma palabra en castellano, catalán, gallego y euskera. Sin esto,
// Cataluña o Galicia parecen no hablar de vivienda: escriben «habitatge».
//
// Un * al final vale por cualquier terminación (el euskera declina). Las
// claves van como en el índice: minúsculas y sin tildes. Solo asuntos comunes
// con traducción clara; un nombre propio no necesita estar aquí. En una fila,
// la misma cosa: «juicio» no va con «juez».
//
// Todas las formas se cuentan en todos los medios, porque la prensa en
// castellano de Galicia, Valencia o Euskadi titula también en su otra lengua.
// Menos las que llevan ! delante: fuera de su idioma son otra cosa (el «vi» de
// Felipe VI, «Nadal», «A Estrada») y solo cuentan en los medios de su idioma.
// Medido del 9 al 30/12/2026: sin la marca, el 57 % de «vino» no lo era.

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
lluvia lluvias | pluja pluges | chuvia chuvias choiva choivas | !euri euria euriak euriaren eurite*
nieve | neu | neve | elur*
sequia sequias | sequera sequeres | !seca !secas | lehorte*
accidente accidentes | accident accidents | accidente accidentes | istripu*
huelga huelgas | !vaga vagues | folga folgas | greba*
empleo empleos | ocupacio feina | emprego empregos | enplegu*
paro desempleo | atur | paro desemprego | langabezi*
salario salarios sueldo sueldos | salari salaris !sou !sous | salario salarios soldo soldos | soldata*
pension pensiones | pensio pensions | pension pensions | pentsio*
presupuesto presupuestos | pressupost pressupostos | orzamento orzamentos | aurrekontu*
impuesto impuestos | impost impostos | imposto impostos | zerga zergak zergen zergei
precio precios | preu preus | prezo prezos | prezio*
vino vinos | !vi !vins | vino vinos | !ardo*
turismo | turisme | turismo | turismoa turismoaren turismoko
inmigracion | immigracio | inmigracion | immigrazio*
migrante migrantes | migrant migrants | migrante migrantes | migratzaile*
violencia | violencia | violencia | indarkeri*
juez jueza jueces | jutge jutgessa jutges | xuiz xuiza xuices | epaile*
juicio juicios | judici judicis | xuizo xuizos | epaiket*
policia policias | policia policies | policia policias | polizi*
muerte muertes | mort morts | !morte mortes | heriotz*
elecciones | eleccions | eleccions | hauteskunde*
gobierno | govern | goberno | gobernu*
alcalde alcaldesa | alcalde alcaldessa | alcalde alcaldesa | alkate*
ayuntamiento ayuntamientos | ajuntament ajuntaments | concello concellos | udal*
tren trenes | tren trens | tren trens | tren trena trenak
carretera carreteras | carretera carreteres | !estrada estradas | errepide*
playa playas | platja platges | praia praias | hondartz*
fiesta fiestas | festa festes | festa festas | !jai !jaia jaiak
navidad navidades | !nadal | !nadal | !gabon gabonak gabonet* eguberri*
loteria loterias | loteria loteries | loteria loterias | loteria loteriak
futbol | futbol | futbol | futbola futbolaren futboleko
mujer mujeres | !dona dones | muller mulleres | emakume*
joven jovenes | jove joves | mozo mozos moza mozas xove xoves | gazte gazteak gazteen gazteei gazteria
energia | energia | enerxia | energia energiaren energiak
agua | aigua | auga | !ur !ura uraren
`;

// { formas: en todos los medios, suyas: {idioma: solo en los suyos} }
const FILAS = TABLA.trim().split('\n').map(fila => {
  const formas = new Set(), suyas = {};
  fila.split('|').forEach((lista, i) => {
    for (const f of lista.trim().split(/\s+/)){
      if (f.startsWith('!')) (suyas[IDIOMAS[i]] ??= []).push(f.slice(1));
      else formas.add(f);
    }
  });
  return { formas: [...formas], suyas };
});
const INDICE = new Map(FILAS.flatMap(fila => fila.formas.filter(f => !f.endsWith('*')).map(f => [f, fila])));
const INICIOS = FILAS.flatMap(fila => fila.formas.filter(f => f.endsWith('*')).map(f => [f.slice(0, -1), fila]));

// La fila de una palabra ya plegada; null si no está. Quien busca «nadal» o
// «vi» no busca la Navidad ni el vino: las formas con ! no llevan a su fila.
export function variantesDe(palabra){
  return INDICE.get(palabra) ?? INICIOS.find(([i]) => palabra.startsWith(i))?.[1] ?? null;
}

// Claves del índice que casan con una fila, por idioma del medio: lo que pide
// palabraPorComunidad.
export function clavesDe({ formas, suyas }, claves){
  const lista = [...claves];
  return Object.fromEntries(IDIOMAS.map(l => {
    const fs = [...formas, ...(suyas[l] || [])], exactas = new Set(fs);
    const inicios = fs.filter(f => f.endsWith('*')).map(f => f.slice(0, -1));
    return [l, lista.filter(k => exactas.has(k) || (!k.includes(' ') && inicios.some(i => k.startsWith(i))))];
  }));
}
