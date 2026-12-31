// shared/estadisticas/lugares.js
// Nombres de sitio de cada comunidad, para quitarlos de sus palabras propias:
// que en Málaga se escriba «Málaga» no dice de qué se habla. Sin red: recibe
// shared/territorios/administracion.json y municipios.json.

const plegar = s => s.toLowerCase().normalize('NFD').replace(/(?<![nN])\u0303|[\u0300-\u0302\u0304-\u0326\u0328-\u036f]/g, '').normalize('NFC');
const partir = s => plegar(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Gentilicios: raíz y terminaciones, que no están en ninguna lista del INE.
const GENTILICIOS = `andaluz malagueñ sevillan cordobes granadin gaditan onubens jienens almeriens
aragones zaragozan turolens oscens asturian gijones ovetens balear mallorquin menorquin ibicenc canari
tinerfeñ cantabr santanderin castellan leones vallisoletan burgales salmantin zamoran segovian abulens
palentin sorian manchego toledan albaceteñ catalan barcelones tarraconi valencian alicantin castellonens
extremeñ cacereñ pacens gallego gallega gallegos gallegas galego galega galegos galegas vigues coruñes lucens orensan
pontevedres madrileñ murcian navarr pamplones pamplonic vasc euskal bilbain vizcain guipuzcoan alaves donostiarr
riojan ceuti melillens`.split(/\s+/);
const RE_GENTILICIO = new RegExp(`^(?:${GENTILICIOS.join('|')})(?:[aeo]?s?|)$`, 'u');

// Islas y nombres de la comunidad que no son municipio ni provincia.
const OTROS = 'mallorca menorca ibiza eivissa formentera pitiusas tenerife canaria lanzarote fuerteventura gomera hierro palma euskadi euskal herria catalunya castilla mancha'.split(' ');

// Conjunto de palabras que forman nombres de sitio en una comunidad (por su
// nombre: «Galicia»). Trae también las partes: «Don» y «Benito».
export function lugaresDe(comunidad, administracion, municipios){
  const region = administracion.regiones.find(r => r[1] === comunidad);
  const out = new Set([...partir(comunidad), ...OTROS]);
  if (!region) return out;
  const provincias = administracion.provincias.filter(p => p[2] === region[0]);
  const codigos = new Set(provincias.map(p => p[0]));
  for (const p of provincias) partir(p[1]).forEach(x => out.add(x));
  for (const m of municipios.municipios){
    if (codigos.has(m[0].slice(0, 2))) partir(m[2]).forEach(x => out.add(x));
  }
  return out;
}

// ¿La clave es solo un sitio o un gentilicio? «junta de andalucia» no lo es.
export function esLugar(clave, lugares){
  return clave.split(/[ '·-]/).filter(p => p.length > 2)
    .every(p => lugares.has(p) || RE_GENTILICIO.test(p));
}
