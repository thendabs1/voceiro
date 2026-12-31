// shared/estadisticas/variantes.js
// La misma palabra en castellano, catalán, gallego y euskera. Sin esto,
// Cataluña o Galicia parecen no hablar de vivienda: escriben «habitatge».
//
// Son claves del índice: sin tildes, y sin los plurales que el índice ya junta
// con su singular («viviendas» lleva a «vivienda»). Cada una es un trozo que
// descargar: solo están las formas con 5 titulares o más del 9 al 30/12/2026 (3
// en euskera, que declina) y, de cada idioma, al menos la principal. Solo
// asuntos comunes con traducción clara; un nombre propio no necesita estar
// aquí. En una fila, la misma cosa: «juicio» no va con «juez».
//
// Todas las formas se cuentan en todos los medios, porque la prensa en
// castellano de Galicia, Valencia o Euskadi titula también en su otra lengua.
// Menos las que llevan ! delante: fuera de su idioma son otra cosa (el «vi» de
// Felipe VI, «Nadal», «A Estrada») y solo cuentan en los medios de su idioma.
// Sin la marca, el 57 % de «vino» no lo era.

const IDIOMAS = ['es', 'ca', 'gl', 'eu'];

const TABLA = `
vivienda | habitatge | vivenda | etxebizitza etxebizitzak etxebizitzaren
alquiler | lloguer lloguers | aluguer alugueiro | alokairua
sanidad | sanitat | sanidade | osasungintza
hospital | hospital hospitals | hospital hospitais | ospitalea ospitalean
medico | metge | medico | medikua
educacion | educacio | educacion | hezkuntza
colegio escuela | escola escoles col·legi | colexio escola | ikastetxea eskola
universidad universidades | universitat universitats | universidade universidades | unibertsitatea
incendio | incendi | incendio lume | sute sutean
lluvia | pluja pluges | chuvia choiva | !euri euria
nieve | neu | neve | elur elurra
sequia | sequera | !seca | lehortea lehortearen
accidente | accident accidents | accidente | istripu istripua istripuan
huelga | !vaga vagues | folga | greba grebak grebaren
empleo | ocupacio feina | emprego | enplegu enplegua
paro desempleo | atur | paro desemprego | langabezia
salario sueldo | salari !sou | salario soldo | soldata
pension | pensio pensions | pension | pentsioak
presupuesto | pressupost pressupostos | orzamento | aurrekontuak aurrekontua aurrekontuek
impuesto | impost imposto | imposto | zerga
precio | preu | prezo | prezioak
vino | !vi !vins | vino | !ardoa
turismo | turisme | turismo | turismoa
inmigracion | immigracio | inmigracion | immigrazioa
migrante | migrants | migrante | migratzaile migratzaileen
violencia | violencia | violencia | indarkeria
juez jueza | jutge jutgessa | xuiz xuiza | epaileak
juicio | judici | xuizo | epaiketa
policia policias | policia policies | policia policias | polizia poliziaren
muerte | mort morts | !morte mortes | heriotza heriotzagatiko
eleccion | eleccions | eleccions | hauteskunde hauteskundeetan hauteskundeak
gobierno | govern | goberno | gobernu gobernuak gobernuaren gobernuko gobernuan
alcalde alcaldesa | alcalde alcaldessa | alcalde alcaldesa | alkatea
congreso | congres | congreso | kongresua kongresuak
senado | senat | senado | senatua
diputacion | diputacio | deputacion | aldundiak
rusia | russia | rusia | errusia errusiak
ayuntamiento ayuntamientos | ajuntament ajuntaments | concello concellos | udal udalak
tren | tren trens | tren trens | tren trenak
carretera | carretera carreteres | !estrada estradas | errepidean errepidea errepideetan
playa | platja platges | praia praias | hondartza
fiesta | festa festes | festa | !jai
navidad | !nadal | !nadal | !gabon gabonetako gabonetan
loteria loterias | loteria | loteria loterias | loteria
futbol | futbol | futbol | futbola
mujer | !dona dones | muller | emakume emakumea emakumearen emakumek emakumeak
joven | jove | mozo xove xoves | gazte gazteak gazteen
energia | energia | enerxia | energia
agua | aigua | auga | !ur !ura
`;

// Cada fila, como {idioma: formas que cuentan en los medios de ese idioma}.
const FILAS = TABLA.trim().split('\n').map(fila => {
  const listas = fila.split('|').map(x => x.trim().split(/\s+/));
  const comunes = listas.flat().filter(f => !f.startsWith('!'));
  return Object.fromEntries(listas.map((lista, i) =>
    [IDIOMAS[i], [...new Set([...comunes, ...lista.map(f => f.replace('!', ''))])]]));
});
const INDICE = new Map(TABLA.trim().split('\n').flatMap((fila, i) =>
  fila.split(/[\s|]+/).filter(f => !f.startsWith('!')).map(f => [f, FILAS[i]])));

// La fila de una clave del índice, {idioma: [claves]}, que es lo que pide
// palabraPorComunidad; null si no está. Quien busca «nadal» o «vi» no busca la
// Navidad ni el vino: las formas con ! no llevan a su fila.
export const variantesDe = clave => INDICE.get(clave) ?? null;
