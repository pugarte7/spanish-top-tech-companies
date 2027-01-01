// What a job posting is: its likely roles, the level its title names, the years
// of experience its text asks for, the Spanish regions its location names and
// the skills, tools, industries and spoken languages its text names.
//
// Shared by scripts/jobs.mjs, which stores these in /api/v1/jobs.json when it
// crawls (the description is read there and never stored), and api/mcp.js,
// which filters on them and works them out itself, from the title and the
// location, for a posting stored before they existed. Not a function of its
// own: files starting with _ in api/ answer no address.

import MUNICIPALITIES from "./_municipalities.json" with { type: "json" };

// Run over every posting's title, company and place when an instance first reads the index, so
// each step is taken only by a text that needs it.
export const norm = (text) => {
  let s = String(text ?? "");
  if (/[^\x00-\x7f]/.test(s)) s = s.normalize("NFKD").replace(/[^\x00-\x7f]/g, "");
  return s.toLowerCase().replace(/[-\s]+/g, " ").trim();
};

// Lowercase ASCII words: accents, case and punctuation do not matter. Keeps +
// and # so c++ and c# stay apart from c. Spanish titles name both genders
// ("Ingeniero/a", "Jefe/a", "Delegad@"): the first form stands for both.
export const words = (text) => {
  let s = norm(text);
  if (s.includes("/")) s = s.replace(/([a-z])\s*\/\s*(?:a|as|ra|ras)\b/g, "$1");
  if (s.includes("(")) s = s.replace(/([a-z])\s*\((?:a|as)\)/g, "$1");
  if (s.includes("@")) s = s.replace(/([a-z])@/g, "$1o");
  return s.replace(/[^a-z0-9+#]+/g, " ").trim();
};

// --- Places --------------------------------------------------------------------------

// Other names of a region (and the Basque provinces, the only ones named
// unlike their capital or their region), and its main cities; "/" joins names of one city,
// and the first is the one reported back.
export const REGION_NAMES = {
  AN: "Andalucía, Andalusia, Andalousie", AR: "Aragón, Aragon", AS: "Asturias", CB: "Cantabria",
  CE: "Ceuta", CL: "Castilla y León, Castile and León", CM: "Castilla La Mancha, Castile La Mancha",
  CN: "Canary Islands, Canarias", CT: "Catalunya, Catalonia, Cataluña, Catalogne", EX: "Extremadura",
  GA: "Galicia", IB: "Balearic Islands, Illes Balears, Islas Baleares, Baleares",
  MD: "Madrid, Comunidad de Madrid, Community of Madrid", ML: "Melilla",
  MU: "Murcia, Región de Murcia, Region of Murcia, Murcie", NC: "Navarra, Navarre",
  PV: "Euskadi, Basque Country, País Vasco, Gipuzkoa, Guipúzcoa, Bizkaia, Vizcaya, Biscay, Álava, Araba", RI: "La Rioja",
  VC: "Comunidad Valenciana, Comunitat Valenciana, Valencian Community, C. Valenciana",
};
export const CITIES = {
  AN: "Sevilla/Seville, Málaga, Granada/Grenade, Córdoba/Cordoue, Cádiz, Almería, Huelva, Jaén, Jerez, Marbella",
  AR: "Zaragoza/Saragossa, Huesca, Teruel", AS: "Oviedo, Gijón", CB: "Santander", CE: "Ceuta",
  CL: "Valladolid, León, Burgos, Salamanca, Segovia, Ávila, Soria, Palencia, Zamora",
  CM: "Toledo, Albacete, Ciudad Real, Cuenca, Guadalajara",
  CN: "Las Palmas/Las Palmas de Gran Canaria, Santa Cruz de Tenerife, Tenerife, Gran Canaria, Lanzarote/Playa Blanca/Puerto Calero, Fuerteventura, La Palma, La Gomera/Gomera, El Hierro",
  CT: "Barcelona/Barcelone, Girona/Gerona, Lleida/Lérida, Tarragona, Sabadell, Terrassa, Sant Cugat/Sant Cugat del Vallès",
  EX: "Badajoz, Cáceres, Mérida",
  GA: "A Coruña/La Coruña/Coruña, Vigo, Santiago de Compostela/Santiago, Pontevedra, Lugo, Ourense",
  IB: "Palma/Palma de Mallorca, Mallorca/Majorca, Ibiza/Eivissa, Menorca/Mahón/Mahon, Formentera, Santa Eularia",
  MD: "Alcobendas, Las Rozas, Pozuelo/Pozuelo de Alarcón, Getafe, Tres Cantos, Manoteras",
  ML: "Melilla", MU: "Cartagena", NC: "Pamplona/Iruña",
  PV: "Bilbao/Bilbo, San Sebastián/Donostia/Donostia-San Sebastián, Vitoria/Vitoria-Gasteiz/Gasteiz",
  RI: "Logroño", VC: "Valencia/València, Alicante/Alacant, Castellón/Castelló, Elche/Elx",
};
const split = (text, sep) => String(text ?? "").split(sep).map((x) => x.trim()).filter(Boolean);
export const plainWords = (text) => norm(text).replace(/[^a-z0-9]+/g, " ").trim();
// Every place name as [words, region code, city or null].
export const PLACES = [
  ...Object.entries(REGION_NAMES).flatMap(([code, names]) => split(names, ",").map((n) => [n, code, null])),
  ...Object.entries(CITIES).flatMap(([code, list]) => split(list, ",").flatMap((group) =>
    split(group, "/").map((n) => [n, code, split(group, "/")[0]]))),
].map(([name, code, city]) => [plainWords(name), code, city]);
// The names of one city, or of every place in a region, as found in a location.
export const placeNames = (code, city) =>
  PLACES.some(([, c, ci]) => c === code && (!city || ci === city))
    ? PLACES.filter(([, c, ci]) => c === code && (!city || ci === city)).map(([n]) => n)
    : city ? [plainWords(city)] : [];

// Every municipality of Spain by the words of its name, from INE's list
// (scripts/fetch_municipalities.py), and by the ways boards shorten it:
// "Esplugues Llobregat", "Hospitalet de Llobregat". A name two regions share
// (Mieres, Sada) keeps both codes and places nothing by itself.
const JOINING = new Set(["de", "del", "d", "la", "las", "los", "el", "l", "els", "les"]);
const TOWNS = new Map();
{
  const add = (key, code, name) => {
    const town = TOWNS.get(key) ?? TOWNS.set(key, { name, codes: new Set() }).get(key);
    town.codes.add(code);
  };
  const all = Object.entries(MUNICIPALITIES).flatMap(([code, list]) =>
    list.split("|").flatMap((names) => names.split("/").map((name) => [plainWords(name), code, name])));
  for (const [key, code, name] of all) add(key, code, name);
  const official = new Set(TOWNS.keys());
  for (const [key, code, name] of all) {
    const [first, ...rest] = key.split(" ");
    const short = [first, ...rest.filter((w) => !JOINING.has(w))].join(" ");
    for (const other of [short, JOINING.has(first) && rest.length > 1 ? rest.join(" ") : ""])
      if (other.includes(" ") && !official.has(other)) add(other, code, name);
  }
}
// Places boards name that are no municipality, and one spelled in Spanish.
const LOCALITIES = { AN: "Montequinto|Torre de Benagalbón", AS: "Silvota", CT: "Platja d'Aro|Playa de Aro",
  IB: "Platja de Muro|Playa de Muro|Port d'Alcúdia|Puerto de Alcudia", MD: "Moncloa-Aravaca", NC: "Orcoyen",
  VC: "Puerto de Sagunto|Port de Sagunt" };
for (const [code, names] of Object.entries(LOCALITIES)) for (const name of names.split("|"))
  if (!TOWNS.has(plainWords(name))) TOWNS.set(plainWords(name), { name, codes: new Set([code]) });
/** The municipality a name is, as { code, name }, when only one region has it. */
export function townOf(name) {
  const town = TOWNS.get(plainWords(name));
  return town?.codes.size === 1 ? { code: [...town.codes][0], name: town.name } : null;
}

// Codes of communities and provinces (ISO 3166-2:ES), as boards write them
// after the town: "Majadahonda, MD, Spain", "Picanya, V, Spain".
const PROVINCES = { AN: "AL CA CO GR H J MA SE", AR: "HU TE Z", AS: "O", IB: "PM", CN: "GC TF", CB: "S",
  CL: "AV BU LE P SA SG SO VA ZA", CM: "AB CR CU GU TO", CT: "B GI L T", VC: "A CS V", EX: "BA CC",
  GA: "C LU OR PO", MD: "M", MU: "MC", NC: "NA", PV: "BI SS VI", RI: "LO" };
const CODES = new Map([...Object.keys(REGION_NAMES).map((code) => [code, code]),
  ...Object.entries(PROVINCES).flatMap(([code, list]) => list.split(" ").map((p) => [p, code]))]);

// The region of each province, by the two digits its postal codes start with.
const POSTAL = ("PV CM VC AN CL EX IB CT CL EX AN VC CM AN GA CM CT AN CM PV AN AR AN CL CT RI GA MD AN MU NC GA AS CL " +
  "CN GA CL CN CB CL AN CL CT AR CM VC CL PV CL AR CE ML").split(" ");
const postalRegion = (text) => POSTAL[Number(/(?:^|[\s,])(\d{2})\d{3}(?=[\s,]|$)/.exec(text)?.[1]) - 1];

const PLACE_OF = new Map([...PLACES].reverse().map(([name, code, city]) => [name, { code, city: city !== null || TOWNS.has(name) }]));
const LONGEST = Math.max(...[...TOWNS.keys(), ...PLACE_OF.keys()].map((name) => name.split(" ").length));

// The cities one place lists: "Granada, Reus, Sevilla & Valencia, Spain", "Bilbao, Madrid,
// Spain". Two cities of one region are a town and its province: "Alcalá de Guadaíra, Sevilla".
function listed(place) {
  const parts = place.split(/\s*[,&/|]\s*|\s+(?:y|e|o|u|and|or)\s+/i).filter(Boolean);
  const cities = parts.map((part) => PLACE_OF.get(plainWords(part))).map((at) => at?.city ? at.code : null);
  return new Set(cities.filter(Boolean)).size > 1 ? parts.slice(0, cities.findLastIndex(Boolean) + 1) : [place];
}
// The city a search asked for, for a posting that lists others too, and how many: a chat
// shows one place, and it has to be that one. Nothing when the posting names only one.
export function askedCity(location, code, city) {
  const names = placeNames(code, city);
  const all = String(location ?? "").split(";").map((s) => s.trim()).filter((s) => s && !/^remote$/i.test(s)).flatMap(listed);
  const others = all.filter((place) => !names.some((n) => ` ${plainWords(place)} `.includes(` ${n} `))).length;
  return others && others < all.length ? { asked_city: city, other_places: others } : {};
}
const SPAIN = /^(?:spain|espana|espanya|espagne|spanien|spagna|espanha|esp|es)$/;
// Every other country in English and Spanish. Granada is Grenada's Spanish name.
const COUNTRIES = new Set(["uk", "usa", "us", "england", "scotland", "wales", "venezuela", "bolivia", "czech republic", "turkey"]);
for (const names of ["en", "es"].map((l) => new Intl.DisplayNames([l], { type: "region", fallback: "none" })))
  for (let i = 0; i < 676; i += 1) {
    const iso = String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26);
    const name = iso === "ES" ? null : names.of(iso);
    if (name && !PLACE_OF.has(plainWords(name))) COUNTRIES.add(plainWords(name));
  }
const STREET = /^(?:calle|c|carrer|avda|avenida|avinguda|av|paseo|passeig|plaza|placa|rambla|ronda|camino|carretera|ctra|poligono|poligon|edificio|edif)\b/;
// What a board adds to the town: "MEQUINENZA PLANT", "Lanzarote Airport".
const FACILITY = /\b(?:plant|planta|fabrica|factory|business|center|centre|centro|parque|empresarial|airport|office|oficina|headquarters|hq|campus|site|area)\b/g;
// A city abroad has the same name, and offices of both are listed bare.
const NEEDS_SPAIN = new Set(["santiago"]);

/** The region codes one office names. `home`: it is known to be in Spain. */
function officeRegions(office, home) {
  let parts = String(office).split(/[,()|[\]/>]|\s[-–—&]\s|\s(?:y\/o|y|e|o|or|and)\s/i).map((raw) => raw.trim())
    .map((raw) => ({ raw, name: plainWords(raw) })).filter(({ name }) => name);
  // "Córdoba, Argentina" is not in Andalucía: a country takes what comes before it.
  const abroad = parts.findLastIndex(({ name }) => COUNTRIES.has(name));
  if (abroad >= 0) parts = parts.slice(abroad + 1);
  home ||= parts.some(({ name }) => name.split(" ").some((w) => SPAIN.test(w)));
  const cities = new Set();
  const regions = new Set();
  const read = ({ name }) => {
    const bare = name.replace(/^(?:spain|espana|esp|es) (?=.)/, "");
    const town = home && (TOWNS.get(bare) ?? TOWNS.get(bare.replace(/^s (?=\w{4})/, "san ").replace(/\bsta\b/, "santa")) ?? TOWNS.get(bare.replace(FACILITY, " ").replace(/ +/g, " ").trim()));
    if (town && !PLACE_OF.has(name)) {
      if (town.codes.size === 1) cities.add([...town.codes][0]);
      return;
    }
    // The longest name first: "Santa Cruz de La Palma" is not Palma.
    const list = name.split(" ");
    for (let size = Math.min(LONGEST, list.length); size; size -= 1)
      for (let at = 0; at + size <= list.length; at += 1) {
        const phrase = list.slice(at, at + size).join(" ");
        if (phrase.includes("|")) continue;
        const place = PLACE_OF.get(phrase) ?? (size > (home ? 1 : 2) && TOWNS.get(phrase)?.codes.size === 1 ? { code: [...TOWNS.get(phrase).codes][0], city: true } : null);
        if (!place || (NEEDS_SPAIN.has(phrase) && !home)) continue;
        (place.city ? cities : regions).add(place.code);
        list.fill("|", at, at + size);
      }
  };
  for (const part of parts.filter(({ name }) => !STREET.test(name))) read(part);
  if (!cities.size && !regions.size) parts.filter(({ name }) => STREET.test(name)).forEach(read);
  // A board that adds a wrong region to the town ("Getafe, Illes Balears") is right about the town.
  if (cities.size) return cities;
  if (!regions.size && home) for (const raw of String(office).split(",")) if (CODES.has(raw.trim())) regions.add(CODES.get(raw.trim()));
  // "Benjamín Outram 1, 28918 LEGANES": the code says it when no name did.
  if (!regions.size && home && abroad < 0 && postalRegion(office)) regions.add(postalRegion(office));
  return regions;
}

// The region codes a location names, by region, town or code. Offices are
// separated by ";". `classes` are the posting's location_classes: they say a
// lone "Leganés" is the one in Spain.
export function regionsOf(location, classes = []) {
  const offices = String(location ?? "").split(";");
  const home = offices.length === 1 && classes.includes("spain");
  const found = new Set(offices.flatMap((office) => [...officeRegions(office, home)]));
  return Object.keys(REGION_NAMES).filter((code) => found.has(code));
}

// Workday lists offices worldwide, often with a different arrangement at each.
export function spanishOffice(place) {
  const name = plainWords(place);
  return !/\bport of spain\b/.test(name) && (/\b(?:spain|espana|esp|es)\b/.test(name) || regionsOf(place).length > 0);
}

// --- Roles ---------------------------------------------------------------------------

// Engineering that is not software: a bare "engineer" in a title with one of
// these, and none of SOFTWARE, is not a software engineer (Airbus's "Landing
// Gear Engineer" got software medians when every engineer was one).
const PHYSICAL = /\b(aerospace|aeronaut\w*|aerodynamics?|aircraft|airframe|landing gear|propulsion|avionics|flight|stress|structures?|structural|estructur\w*|mechanical|mecanic\w*|manufactur\w*|industri\w*|process|procesos|production|produccion|maintenance|mantenimiento|chemical|quimic\w*|civil|electric\w*|hvac|climatiz\w*|installation|instalacion\w*|field service|quality|calidad|materials?|materiales|thermal|piping|plant|planta|construction|construccion|obra|mining|petroleum|naval|nuclear|automotive|automocion|rail|ferroviari\w*|telecom\w*|rf|hardware|electronic\w*|optical|photonics|biomedical|clinical|energ\w*|renovables|solar|eolic\w*|subestacion\w*|alta tension|aeropuertos?)\b/;
const SOFTWARE = /\b(software|backend|frontend|front end|back end|full ?stack|web|mobile|ios|android|data|ml|machine learning|ai|cloud|devops|sre|platform|infrastructure|security|qa|test automation|automation|sdet|api|java|python|golang|go|javascript|typescript|react|node|kotlin|scala|ruby|php|net|c\+\+|c#|rust|firmware|embedded|site reliability|systems?|network|database|salesforce|sap|integration|solutions?|applications?|computer vision|llm|genai|analytics|bi|developer|deployed)\b/;

const AI_LEAD = /\b(head|director|vp|vice president|chief) (of )?(applied |agentic |generative |gen |multimodal |conversational |enterprise )?(ai|genai|artificial intelligence)( (and )?(machine learning|ml|engineering|officer))?$|^((tech|technical|senior|applied|agentic|generative) )*(ai|genai) (team )?(lead|leader|director|manager)$|\bresponsable de (ia|inteligencia artificial)$/;
const AI_NOT_BUILT = /\b(sales|marketing|legal|governance|procurement|trainer)\b/;
// A technology in the title of someone who sells, teaches, buys, guards or
// builds the place it runs in is not the job.
const NOT_BUILDING = /\b(trainers?|training|docente|profesor\w*|clases|curso|teacher|tutor|academy|buyer|procurement|compras|alliances?|partners?|partnerships?|channel|gtm|bdm|account specialist|presales|preventa|community manager|writer|journalist|vigilantes?|guard|loss prevention|real estate|building|obra|construction|site supervisor|electric\w*|mecanic\w*|mechanical|clinical|clinic[oa]s?|biostatistic\w*|ensayos|laborator\w+|co founder|legal|abogad\w+|social media|ads)\b/;
// Work on things no word of SOFTWARE turns into software: "Railway Systems
// Engineer", "Chassis Design Engineer", "Ingeniero/a de Sistemas Radar". Only
// CODE does. A data centre is a building.
const BUILT = /\b(geotech\w*|geotecn\w*|geolog\w*|pavements?|paviment\w*|mep|hydro\w*|hydraul\w*|hidr\w*|drainage|drenaje|highways?|carreteras?|roads?|bridges?|puentes?|tunnel\w*|tunel\w*|rail|railway|rolling stock|ferroviari\w*|trackside|ertms|tcms|signalling|senalizacion|chassis|suspension|powertrain|vehicles?|vehiculos?|adas|motorcycle|brakes?|commissioning|puesta (en marcha|a punto)|utillajes?|tooling|mou?lding|coatings?|fluids?|fluidic\w*|fire|hvdc|hv|t d|high voltage|overhead|transmission lines?|traction|(alta|media|baja) tension|at mt|bess|energy storage|power (systems?|delivery|conversion|converters?|electronics|quality|plants?|protection)|powerplant|(primary|secondary) (engineer|substations?)|station control|protecciones|protection and control|psse|actuat\w*|mechatronic\w*|mecatronic\w*|electromecanic\w*|electromechanic\w*|cryogenic|superconduct\w*|laser|antenn?as?|radar|avionica|aviacion|aeronav\w*|aeroespacial|aeroportad\w*|airborne|airbus|satcom|satellites?|spacecraft|space|payload|gnc|gnss|mission (analysis|concept|operations|systems|v v|engineer)|flight|vuelo|uas|uav|uxv|a[34]\d0m?|h145m|iff|rams|ils|functional safety|seguridad funcional|safety|ehs|hse|desalinizacion|plantas piloto|abastecimiento|saneamiento|urbanizacion|obras?|fabricacion|mejora continua|instrumenta\w*|electro ?optic\w*|electroopt\w*|electromagnet\w*|acoustic\w*|termic\w*|calibration|metrolog\w*|lab|equipment|facilit(y|ies)|utilities|architectural|bim|cad|building|naval\w*|buques?|submarin\w*|supplier (quality|industrial)|npi|industriali[sz]ation|b[12] (engineer|mechanic|technician)|defensa|electrificat\w*|electrificacion|packaging|ground|waveforms?|formas de onda|tactic\w*|sonar|dircm|guerra electronica|electronic warfare|quantum|nuclear|weld\w*|soldadura|liofilizacion|in vitro|diagnostics|project (engineer|controls)|ingenier[oa] (junior |senior )?(de )?(proyectos?|ofertas|planificacion|oficina tecnica|gestion contractual|aprovisionamiento|producto)|tendering|planning engineer|purchasing|industrial automation|robotics (senior )?(actuator|dfm|commissioning)|technical office|servicio (tecnico|de campo)|control application|servo|fpgas?|asic|rtl|pcb|dft|dsp|analog|mixed signal|(physical|logic|cpu|circuit|chip) (design|verification|emulation)|(design|formal|core) verification|(signal|power) integrity|si pi|cost|ait|aiv|controls engineer|control systems?|ingenier[oa] de control|characterization|qualification|emc|collision avoidance|refuell?ing|trafico aereo|air traffic|radio multibanda|comunicaciones radio|integracion a red|solidworks|intralogisti\w*|3d printers?|qkd|ev training|i c engineer|simulacion de mision|navigation (algorithm|systems?)|reliability maintainability|sensors|layout|sta synthesis|operational excellence|methods improvements|measurement|instruments?|maintenn?ance|planner|contratos|main line|site quality|construction quality|clinical quality|project quality|heat pumps?|water engineer|infraestructuras civiles|data cent(er|re) infrastructure engineer|block verification|foundry infrastructure|digital tower|high speed systems|vision systems?|design release)\b/;
const CODE = /\b(software|sw|qa|platform engineer|backend|frontend|front end|back end|full ?stack|web|mobile|ios|android|data|datos|ml|mlops|machine learning|deep learning|ai|ia|cloud|devops|sre|api|java|python|golang|javascript|typescript|react|node|kotlin|scala|ruby|php|net|c\+\+|c#|rust|firmware|embedded|embebid\w*|sap|salesforce|computer vision|llm|genai|developers?|desarrollador\w*|programador\w*|kubernetes|sdet|unity|webgl)\b/;
// "Data" and "mobile" in these are no code either: a building, a test rig, a radio link, a robot on wheels.
const NOT_CODE = /\bdata (cent(er|re)s?|acquisition|links?)\b|\betcs data\b|\bmobile robot\w*/g;
const HARDWARE_ONLY = { test: (t) => BUILT.test(t) && !CODE.test(t.replace(NOT_CODE, " ")) };
const NOT_SOFTWARE = { test: (t) => HARDWARE_ONLY.test(t) || (PHYSICAL.test(t) && !SOFTWARE.test(t)) };
// Engineers of other fields, for the catch-all that takes any engineer for a
// software one: "Ingeniero/a especialista en Pintura", "RAM Engineer". A word of
// CODE or IT_WORK keeps the label ("Logistics Software Engineer").
const OTHER_FIELD = /\b(pintura|prearmamento|corbetas|reparaciones|sensorica|logistic[ao]s?|logistic engineer|almacen(es)?|innovacion(?! digital)|mando y exploracion|integracion 3d|modelo digital|comercial|ventas|oficina tecnica|estudios|ofertas|desarrollo de negocio|soporte operaciones|i\+d(\+i)?|homologacion(es)?|agronom\w*|topograf\w*|refrigeracion|frigorist\w*|puertos|consultor de infraestructuras|boletines de servicio|gestion de(l?a)? configuracion|soluciones (tecnicas|especiales)|metodos|de ejecucion|robotizacion|tecnico en automatizacion|obsolescence|ram|train control|product introduction|new product|product development engineer|product technical|transportation|traffic|numerical modelling|fls|procurement|stock control|subcontract|continuous improvement|launch engineer|methods|norms|(international|workshop|field) service engineer|boilers?|combustion|turbines?|subsea|microwave|wireless systems?|shift engineer|chief engineer|automation and control|robotics applications|systems assurance|technical operations|functional architecture|operations engineering|project engineering|digital design|emulation|ess|il6s|moc|roe|iacv|cockpit|graduate engineer|configuration engineer|(field|product) applications? engineer)\b|^(senior |junior |staff |sr |lead )*(applications?|reliability|validation) engineer\b/;
const IT_WORK = /\b(it|ict|informatic\w*|security|seguridad|cyber\w*|ciber\w*|network\w*|redes|database|linux|programacion|site reliability|infrastructure|enterprise|inteligentes?)\b/;
const OTHER_ENGINEER = { test: (t) => NOT_SOFTWARE.test(t) || (OTHER_FIELD.test(t) && !CODE.test(t) && !IT_WORK.test(t)) };
// Who translates, reviews or trains a model on a subject does not do its job.
const PLURAL = /^((?:senior |junior )*(?:(?:software|data|backend|frontend|cloud) (?:engineer|developer)|ingeniero|desarrollador|programador))(?:e?s)\b(?! nuevas oportunidades)/;
const LANGUAGE_WORK = /\b(translators?|traductor\w*|linguists?|linguistic (evaluator|tester|reviewer)|interpreters?|review lead|proofread\w*|locali[sz]ation (qa )?testers?|english into|into english)\b/;

// A posting's roles, from its title, in data.json's role vocabulary. Every
// entry that matches counts, in this order: the narrower titles come first
// ("Sales Engineer" before software-engineer). Each entry is [slug, pattern,
// unless]; patterns read words(title).
export const ROLE_TITLES = [
  ["sales-engineer", /\b(sales|solutions?|pre ?sales) engineering (manager|director|head|lead)\b/],
  ["software-engineering-manager", /\bengineering (manager|director|head)\b|\bmanager (i{1,3} )?(of )?(software |machine learning |ml |data |platform |backend |frontend |mobile |infrastructure )?engineering\b|\b(head|director|vp|vice president) (of )?(software |platform )?engineering\b|\bjefe de (desarrollo|ingenieria)\b/,
    { test: (t) => HARDWARE_ONLY.test(t) || /\b(sales|solutions?|pre ?sales|customer|field|manufacturing|process|quality|plant|project|mechanical|electrical|civil|structural|industrial|maintenance|value) engineering\b|\b(factory|plantas?|vehiculo|project delivery|automocion|mantenimiento)\b/.test(t) }],
  ["data-science-manager", /\b(data science|machine learning|ml|analytics) (manager|director|head)\b|\b(head|director) of (data science|machine learning|analytics)\b/],
  ["data-science-manager", /\b(data|datos) (and )?(ai |ia |platform |science |engineering |analytics )?(team )?(lead|leader|manager|director|head)\b|\b(head|director|vp|responsable|jef[ea]) (of |de )?(data|datos)( (and |y )?(ai|ia|analytics|platform|science))*$/,
    /\b(cent(er|re)s?|protection|privacy|collection|annotat\w*|entry|clinical|master|product|research|sales|marketing|market|account|project|program(me)?|portfolio|governance|real estate|delivery|commercial|construction|engineer|architect|analyst|scientist)\b/],
  // Whoever leads AI leads both the people who build it and the data scientists.
  ["software-engineering-manager", AI_LEAD, AI_NOT_BUILT],
  ["data-science-manager", AI_LEAD, AI_NOT_BUILT],
  ["technical-program-manager", /\btechnical program(me)? manager\b|\btpm\b/],
  ["program-manager", /\bprogram(me)? (manager|lead|specialist|management|director)\b/],
  ["project-manager", /\bproject (manager|lead|coordinator)\b|\bscrum master\b|\bdelivery (manager|lead)\b|\bjef[ea] (de )?proyectos?\b|\bproject director\b|\b(coordinador|lider|gestion) de proyectos\b|\bproject (management|specialist|officer|controller|leader)\b|\bpmo\b|\b(gestor|responsable|director) de proyecto/],
  ["product-manager", /\bproduct (manager|owner|lead|director|management)\b|\b(head|director|vp) (of )?product\b/, /\bproduct (design|marketing) (lead|manager|director)\b|\b(head|director|vp) (of )?product (design|marketing)\b/],
  ["ux-researcher", /\b(ux|user) research/],
  ["product-designer", /\b(product|ux|ui) designer\b|\bproduct design (lead|manager|director)\b|\b(head|director|vp|vice president) (of )?(product )?design\b/, /\b(engineer|ingenier[oa])\b/],
  ["product-designer", /\bdesigner\b|\bdisenador/, { test: (t) => NOT_SOFTWARE.test(t) ||
    /\b(cad|interior(es|ism\w*)?|telecommunications|sistemas|regulacion|fashion|moda|textil|complementos|calzado|footwear|jewel\w*|kids|garments?|knitwear|denim|patron\w*|instructional|learning|store|retail|floral|kitchen|cocinas?|layout)\b/.test(t) }],
  ["sales-engineer", /\b(sales|solutions?|pre ?sales) engineer\b|\bsolutions? consultant\b|\bpreventa\b|\bpre ?sales\b/, /\b(business developer|account (manager|executive)|comercial|ventas|sales (manager|director))\b/],
  ["solution-architect", /\b(infrastructure|solutions?|software|enterprise|cloud|data) architect\b/],
  ["solution-architect", /\barchitect\b|\barquitect[oa]\b/, { test: (t) => NOT_SOFTWARE.test(t) ||
    /\b(inmobiliari\w*|valoraciones|edificacion|building|urban\w*|paisaj\w*|landscape|interior(es|ism\w*)?|bim|obra|costes|mediciones|residential|propulsion)\b|\barquitect[oa] tecnic[oa]$|^(senior |junior |lead )?(architect|arquitect[oa])( m f)?$/.test(t) }],
  ["security-analyst", /\bsecurity (analyst|specialist|operations)\b|\bsoc analyst\b|\bcyber ?security\b|\bcyber\b|\bciberseguridad\b/, /\b(marketing|sales|account|recruit\w*)\b/],
  ["security-analyst", /\b(information|it|cloud|application|offensive|ot) security\b|\bseguridad (de la informacion|informatica|it|ot)\b|\banalista de (ciber)?seguridad\b|\bseguridad (waf|perimetral|logica)\b|\bsoc (operational|operations|cert)\b|\bsoc\b.*\b(analyst|analista)\b|\b(analyst|analista)\b.*\bsoc\b|\bpentest|\bpenetration test|\bred team\b|\bgrc\b|\bvulnerabilit/,
    /\b(engineer|ingenier[oa]|marketing|sales|account|recruit\w*)\b/],
  ["data-scientist", /\bdata scien|\b(research|applied|applied ai|ai|machine learning|ml) scientist\b|\bcientific[oa] de datos\b/],
  ["data-analyst", /\b(data|bi|business intelligence|analytics|product|marketing) analyst\b|\banalista de datos\b/],
  ["business-analyst", /\bbusiness analyst\b|\banalista de negocio/],
  ["financial-analyst", /\b(financial|finance|fp a) analyst\b/],
  ["legal", /\blegal\b|\bcounsel\b|\blawyer\b|\battorney\b|\bparalegal\b|\babogad[oa]\b|\bjurist/, /\barchitect\b/],
  ["legal", /\bcompliance\b|\bcumplimiento normativo\b/, /\b(engineer|ingenier[oa]|sales|ventas|architect|accounting)\b/],
  ["aerospace-engineer", /\b(aerospace|aeronautic(al)?|aerodynamics?|aircraft|airframe|landing gear|propulsion|avionics|flight physics|flight test|stress|structures|airworthiness)\b.*\b(engineer|ingenier[oa])\b|\bingenier[oa] aeronautic/],
  ["aerospace-engineer", /\b(aeroespacial|aeronautic\w*|aerospace|space systems?|spacecraft|satellites?|gnc|mission analysis|flight (test|dynamics|control)|vuelo|uas|avionica|misiles?|airworthiness|aeronavegabilidad)\b.*\b(engineers?|ingenier[oa]s?)\b|\b(engineers?|ingenier[oa]s?)\b.*\b(aeroespacial|aeronautic\w*|aerospace|space systems?|spacecraft|satellites?|gnc|mission analysis|flight (test|dynamics|control)|vuelo|uas|avionica|misiles?|airworthiness|aeronavegabilidad)\b/, { test: (t) => CODE.test(t) }],
  ["civil-engineer", /\b(civil|structural|construction) engineer\b|\bingenier[oa] (civil|de caminos)|\bingenier[oa]\b.*\binfraestructuras civiles\b/],
  ["civil-engineer", /\b(geotechnical|geotecnic[oa]|pavements?|highways?|drainage|tunnell?ing|bridges?|puentes|estructural|carreteras|urbanizacion|obras lineales|obra civil)\b.*\b(engineers?|ingenier[oa]s?)\b|\b(engineers?|ingenier[oa]s?)\b.*\b(geotechnical|geotecnic[oa]|pavements?|highways?|drainage|tunnell?ing|bridges?|puentes|estructural|carreteras|urbanizacion|obras lineales|obra civil)\b/,
    { test: (t) => CODE.test(t) || /\b(aero\w*|aircraft|airframe|naval|rail\w*|ferroviari\w*)\b/.test(t) }],
  ["electrical-engineer", /\belectrical (design )?engineer\b|\bingenier[oa] electric/],
  ["electrical-engineer", /\b(substations?|subestaci\w*|hvdc|hv|high voltage|overhead (transmission )?lines?|power systems?|protection and control|protecciones y control|electrification|traction power|(alta|media|baja) tension|electrical|electric[oa]s?)\b.*\b(engineers?|ingenier[oa]s?)\b|\b(engineers?|ingenier[oa]s?)\b.*\b(substations?|subestaci\w*|hvdc|hv|high voltage|overhead (transmission )?lines?|power systems?|protection and control|protecciones y control|electrification|traction power|(alta|media|baja) tension|electrical|electric[oa]s?)\b/,
    { test: (t) => CODE.test(t) || /\b(sales|ventas|vehicles?|vehiculos?|aero\w*|aircraft)\b/.test(t) }],
  ["mechanical-engineer", /\bmechanical (design )?engineer|\bingenier[oa] mecanic/],
  ["hardware-engineer", /\b(hardware|electronics?|asic|fpga|rf)( design| test| validation| verification)? engineer\b|\bingenier[oa] electronic|\belectronics? engineering graduate\b/],
  ["hardware-engineer", /\b(fpgas?|asic|rtl|pcb|dft|hardware|hw|analog|mixed signal|(physical|logic|cpu|digital|circuit|chip|layout) design|layout|sta synthesis|(design|formal|core) verification|(signal|power) integrity|si pi|soc full chip|radio frequency)\b.*\b(engineers?|ingenier[oa]s?)\b|\b(engineers?|ingenier[oa]s?)\b.*\b(fpgas?|asic|rtl|pcb|dft|hardware|hw|analog|mixed signal|(physical|logic|cpu|digital|circuit|chip) design|(design|formal|core) verification|(signal|power) integrity|si pi|soc full chip|radio frequency)\b/,
    /\b(software|web|sales|support|site reliability|security|endpoint)\b/],
  ["hardware-engineer", /\b(telecom\w*|radio ?frecuencia|radiofrequency|rf|electronic\w*|electronica)\b.*\b(engineer|ingenier[oa])\b|\b(engineer|ingenier[oa])\b.*\b(telecom\w*|radio ?frecuencia|radiofrequency|rf|electronic\w*)\b/,
    /\b(software|redes|network\w*)\b/],
  ["information-technologist", /\bit (support|specialist|technician|administrator|manager|operations|service|services|analyst|consultant)\b|\bservice desk\b|\bsoporte (it|informatico|tecnico)\b(?! construccion)|\bmicroinformatica\b|\bdata center (technician|operator|engineer)\b|\btecnico( \w+)?( de)? (sistemas|soporte|it|helpdesk|redes|microinformatica)\b|\bsys ?admin\b|\b(systems?|sap basis|database|db|network|linux|windows|openshift|salesforce|cloud) administrator\b|\badministrador\b(?! (de )?(fincas|finques|propiedades|comunidades|concursal))|\bhelp ?desk\b|\btecnico (de )?(sistemas|soporte|it|helpdesk)\b|\b(gcp|aws|azure|platform) (platform )?administrator\b|\badm\w*trador (linux|windows|de sistemas)\b|\boperador\w* (de )?(sistemas|it|redes)\b|\btecnic[oa]s? informatic[oa]s?\b|\bit (application|applications|systems?|infrastructure) manager\b|\bnetwork (operator|technician)\b|\bsoporte de aplicaciones\b/],
  ["customer-success", /\bcustomer success\b/],
  ["recruiter", /\brecruit(er|ing|ment)\b|\btalent (acquisition|partner|sourcer)\b|\bsourcer\b|\bseleccion\b/],
  ["human-resources", /\bhr\b|\bhrbp\b|\bhuman resources\b|\bpeople (partner|operations|ops|business partner|manager|specialist)\b|\brecursos humanos\b|\bpayroll\b|\btotal rewards\b|\btalent (management|development|organization|analytics|culture)\b|\bnominas?\b/],
  ["human-resources", /\brr ?hh\b|\brelaciones laborales\b|\b(labou?r|employee) relations\b|\badministracion de personal\b|\bpeople (and )?(culture|coordinator|associate|generalist|team intern|relations)\b|\bcompensation (and )?(benefits|specialist|manager|analyst|business partner)\b/, /\bcomercial\b|\bventas\b/],
  ["marketing-operations", /\bmarketing (operations|ops|automation)\b/],
  ["marketing", /\bmarketing\b|\bseo\b|\bcontent (manager|writer|strategist)\b|\bbrand (manager|designer|lead)\b|\bcommunications? (manager|lead|specialist)\b/],
  // A "Business Developer" or "Sales Developer" sells; the software catch-all below reads any developer.
  ["sales", /\bsales developers?\b/],
  ["business-development", /\bbusiness (development|developers?)\b|\bdesarrollador\w* (de )?negocio|\bpartnerships? (manager|lead|director)\b|\bbd[rm]\b/],
  ["bizops-manager", /\b(business|biz) ?operations\b|\bbizops\b|\bstrategy (and |& )?operations\b/],
  ["accountant", /\baccount(ant|ing)\b|\bcontab\w*|\bbookkeeper\b|\bauditor\b|\baudit\b|\bauditoria\b|\btax\b|\bfiscal\b|\bcontrolling\b|\b(business|financ\w*|cost|corporate|commercial|group|plant|factory|fp a|operations|supply chain|regional|country|senior|junior|assistant|de gestion|gestion) controllers?\b|^controller\b|\bcontroller (financier\w*|de gestion)|\btreasury\b|\btesoreria\b/,
    /\b(it|security|cyber|quality|calidad|clinical|document|consult\w*|sap|engineer|ingenier[oa]|traffic|activity|air|aereo)\b/],
  ["customer-service", /\bsupport (agent|specialist|engineer|associate|representative)\b|\bcustomer (service|care|support)\b|\btechnical support\b|\batencion al cliente\b/],
  // Catch-alls, counted only when nothing above matched.
  ["software-engineer", /\b(developer|programmer|sre|devops|tester|qa|sdet)\b|\btech(nical)? lead\b|\btest (automation|analyst|engineer|manager)\b|\bquality assurance (engineer|analyst|lead|manager)\b|\b(software|data|platform|backend|frontend|ml|machine learning|ai) engineering\b|\bdesarrollador|\bprogramador|\bingenier[oa] (de )?(software|datos|sistemas|backend|frontend|devops|cloud|qa|ia)\b|\bingenieria informatica\b/, HARDWARE_ONLY],
  ["software-engineer", /\bengineer\b|\bingenier[oa]\b|\bengineering (intern|internship|graduate|trainee)\b/, OTHER_ENGINEER],
  ["sales", /\bsales\b|\baccount (executive|manager|director)\b|\bkey account\b|\bsdr\b|\bventas\b|\bcomercial\b/, /\brefrigeracion comercial\b/],
  ["management-consultant", /\bconsult(ant|ing|or\w*)\b|\bsap\b|\bstrategy\b|\bestrategia\b/,
    /\b(medical science|regulatory affairs|oncology|infectious|constructiva|publications|editor|reservations?|reservas|travel|viajes|leasing|beauty|belleza|store|wedding|skin\w*|audiolog\w*|optic\w*|nutrition\w*|dental|telefonic\w*)\b/],
  ["financial-analyst", /\b(risk|credit|pricing|investment|m a|valuation|inversiones|finance|financial|financ\w*)\b/,
    /\b(financial services|engineers?|ingenier[oa]s?|fire|safety|laborales)\b/],
  ["bizops-manager", /\boperations (manager|analyst|specialist|lead|associate|coordinator)\b|\boperaciones\b/,
    /\b(preparador|montador|distribution center|logistic\w*|vehicle|estacion|cobol|suscriptor|medical|mro|lng|labeling|remote tower|ingenier[oa])\b/],
  ["business-analyst", /\banalyst\b|\banalista\b/,
    /\b(suscriptor|laborator\w*|lab|microbiolog\w*|biolog\w*|quimic\w*|chemi\w*|toxicolog\w*|clinic\w*|medical|health|environment\w*|medioambient\w*|call center|soc|incident|paid search|ppc|compensation|conectividad|redes|network|materials?|materiales|quality|calidad|cad|geopolitic\w*|ess)\b/],
  ["marketing", /\bmarketer\b|\b(user|customer|digital|paid|performance|organic) acquisition\b|\bsocial media\b|\bcommunity manager\b|\bcopywriter\b|\b(senior |director of )sem\b|\bsem (senior )?(manager|specialist|lead)\b|\bmedia (planner|buyer)\b|\binfluencers?\b|\bcrm (and )?(manager|specialist|lifecycle|team lead|omnichannel)\b|\bbrand (strategist|management|strategy|experience)\b|\bpr (lead|manager|specialist)\b/,
    /\b(docente|profesor\w*|clases|trainer|evaluator|rater|dynamics|salesforce|developer|engineer|talent pool)\b/],
  ["marketing", /\bpaid (search|media|social)\b|\bppc\b|\bgrowth\b|\bcomunicacion\b/],
  ["product-designer", /\b(ux|ui)\b/],
  // Technical titles that name the technology and not the job: "Kubernetes
  // Containers Specialist", "SOC L2", "DBA SQL Server", "Member of Technical Staff".
  ["hardware-engineer", /\b(fpga|asic|rtl|(design|digital|soc) verification)\b/, NOT_BUILDING],
  ["security-analyst", /\b(siem|csirt|dfir|edr|xdr|iam|pki|ciso|cyberark|malware|threat (intelligence|hunting|detection)|soc (l ?[123]|l[123]|technician|manager|lead|operator|specialist|transformation)|incident (response|handler)|respuesta ante incidentes|ciber\w+|cyber\w+|gestion de identidades|identity (and )?access|clave publica|(network|product|ai|cloud|data|platform|it|application) security|seguridad (cloud|de red(es)?|perimetral)|security (architecture|administrator|engineering))\b|\bservicio soc\b/, NOT_BUILDING],
  ["solution-architect", /\b(software|cloud|solutions?|enterprise|data|it|technical) architecture\b|\barquitectura (de )?(software|cloud|soluciones|datos|sistemas|ti|it)\b/, NOT_BUILDING],
  ["software-engineering-manager", /\b(cto|chief technology officer|chief technology and product officer)\b|\b(software|systems) development (manager|director|lead)\b|\bsoftware (team )?(manager|lead|leader|director)\b|\b(software|platform|product|backend|frontend|data|cloud|ubuntu|rust|technical|qa) engineering (lead|manager|director)\b|\bsquad lead\b/, NOT_BUILDING],
  ["information-technologist", /\b(dba|sys ?admin|servicenow|networking|vmware|unix|active directory|intune|sccm|citrix|exadata|sharepoint)\b|\b(linux|windows|microsoft 365|m365|o365|storage|mainframe|cloud|web|network|security|systems?|hybrid) (administrat\w+|admin|operator|technician)\b|\b(administracion|administrador|operador|especialista|tecnico)( superior| senior| junior)?( en| de)?( administracion de)? (sistemas|redes|networking)\b(?! (electri|mecanic|de gestion|de defensa|audiovisual))|\b(desktop|endpoint|workplace) (support|management|engineering)\b|\bdigital workplace\b|\bcloud (infrastructure|integration|operations|specialist|services)\b|\bespecialista (network|cloud)\b|\bit (director|lead|area lead|coordinator|change|infrastructure|technology|manager|intern|internship|trainee|assurance)\b|\b(head|director) of (enterprise )?it\b|\bservicios it\b|\bcareers it\b|\binternship it\b|\bpracticas it\b/, NOT_BUILDING],
  ["software-engineer", /\b(kubernetes|openshift|docker|terraform|devsecops|full ?stack|back ?end|front ?end|microservici\w+|microservices|cobol|abap|spring boot|sde|sdes|qas|big data|data ?pipeline|power platform|rpa|developers|on board sw)\b|\bmember of technical staff\b|\b(java|python|net|scala|golang|php|rust|kotlin|typescript|javascript|angular|react|android|ios|c\+\+|c#)\b|\b(calidad|ingenieria|desarrollo|development|testing) (y calidad )?(de |of )?(software|sw|mobile|apps?)\b|\bsoftware (development|testing|quality|specialist|intern|internship|trainee)\b|\bsw testing\b|\bsalesforce (developers|technical)\b|\bprogramacion (python|java|web)\b|\b(software|sw|programming) (researcher|responsible|intern|internship)\b|\bdesarrollo (de |en )?(sw|software)\b|\bsistemas embebidos\b|\bembedded (systems|software)\b|\bai (and )?automation (intern|specialist|expert|lead|consultant)\b|\bai (coding|agents?) (developer|specialist)\b/, NOT_BUILDING],
  ["data-scientist", /\b(ai|ml|machine learning|deep learning|computer vision|nlp) (research|researcher|modeling)\b|\bmachine learning\b|\b(ia|ai) (generativa|agentica)\b|\bexpert\w* ia\b|\blider tecnico ia\b|\bdesarrollo de ia\b|\bciencia de datos\b|\b(ai|ia|artificial intelligence) (junior |senior )?(specialist|research\w*)\b|\bespecialista (en )?ia\b|\binvestigador\w* .*\bia\b|\bphysical ai\b|\bdecision intelligence\b|\bapplied ai\b/, NOT_BUILDING],
  ["data-analyst", /\b(power ?bi|business intelligence|data (analytics|modeler|modeller|governance|steward\w*|quality)|data (and )?bi|(advanced|product|people|business|web|digital) analytics|data (and )?(ai|analytics) (intern|trainee|junior)|(ai|analytics) (and )?data (intern|trainee)|gobierno del dato|calidad del dato|analisis de datos|analitica)\b/, NOT_BUILDING],
  ["information-technologist", /\b(salesforce|dynamics|odoo|business central|genesys|dynatrace|splunk)\b/, /\b(vehicles?|vehiculos?|fluids?|sales|presales|gtm|account|marketing|alliance|docente|profesor|trainer|administrativ[oa]|compras)\b/],
];
// Entries from the first catch-all on count only when nothing before them did.
const CATCH_FROM = ROLE_TITLES.findIndex(([slug, pattern]) => slug === "software-engineer" && /developer/.test(pattern.source));
// The roles a title can be classified as, whatever data.json holds.
export const CLASSIFIED = new Set(ROLE_TITLES.map(([slug]) => slug));
export const MAX_ROLES = 3;

// The roles a title reads as, best first, among `known` (a Set of role slugs);
// empty when none fits. A catch-all counts only when nothing narrower did.
export function titleRoles(title, known) {
  const t = words(title).replace(PLURAL, "$1");
  const out = [];
  if (LANGUAGE_WORK.test(t)) return out;
  for (const [i, [slug, pattern, unless]] of ROLE_TITLES.entries()) {
    if (out.includes(slug) || !known.has(slug) || (out.length && i >= CATCH_FROM)) continue;
    if (pattern.test(t) && !unless?.test(t)) out.push(slug);
  }
  return out.slice(0, MAX_ROLES);
}

// --- Level and experience ----------------------------------------------------------

// The level a title names, first match wins: "Senior Director" is head,
// "Senior Associate" senior. A title naming none has none; find_jobs reads
// that as mid. Manager is left out: product, account and project managers
// are roles, not levels.
export const SENIORITIES = ["intern", "junior", "mid", "senior", "staff", "lead", "head"];
const LEVEL_TITLES = [
  ["intern", /\b(intern|interns|internship|becari[oa]s?|becas?|practicas|trainee|apprentice|apprenticeship|working student|werkstudent)\b/],
  ["head", /\b(head|director|directora|vp|svp|evp|vice president|chief|cto|cio|ciso|cfo|coo|ceo|cmo|cpo)\b/, /\bart director\b|\bdirector\w* de arte\b|\bassistant (to|director)\b|\bdirector assistant\b|\bexecutive assistant\b/],
  ["staff", /\b(staff|principal|distinguished|fellow)\b/],
  ["lead", /\b(lead|tech lead|team lead|leader|lider)\b/, /\blead (generation|gen)\b/],
  ["senior", /\b(senior|sr|snr|iii)\b/],
  ["junior", /\b(junior|jr|graduate|grad|entry level|new grad)\b/],
  ["mid", /\b(mid level|mid|intermediate|ii)\b/],
];

// The level the years a posting asks imply, for a title that names none:
// 0 intern, 1-2 junior, 3-4 mid, 5-9 senior, 10 or more staff. "0-2 years"
// is junior: an internship asks for none past one.
export function levelOfYears(years) {
  if (!Array.isArray(years) || !Number.isFinite(years[0])) return null;
  const [min, max] = years;
  if (min === 0) return max !== null && max > 1 ? "junior" : "intern";
  return min <= 2 ? "junior" : min <= 4 ? "mid" : min <= 9 ? "senior" : "staff";
}

export function seniorityOf(title) {
  const t = words(title);
  for (const [level, pattern, unless] of LEVEL_TITLES) if (pattern.test(t) && !unless?.test(t)) return level;
  return null;
}

// A title's level and the title without the words that name it: "Junior
// Software Engineer" is junior and "software engineer". find_jobs reads a role
// written with its level this way.
export function levelAndRest(title) {
  const t = words(title);
  for (const [level, pattern, unless] of LEVEL_TITLES) if (pattern.test(t) && !unless?.test(t))
    return { level, rest: t.replace(new RegExp(pattern.source, "g"), " ").replace(/\s+/g, " ").trim() };
  return { level: null, rest: t };
}

const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  un: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
const N = `(\\d{1,2}|${Object.keys(NUMBERS).join("|")})`;
// "y" and "and" join a range only after "entre" or "between": "2 y 3 años" is not one.
const TO = "(?:-|to|a|(?<=\\b(?:entre|between)\\s+\\w+\\s*)(?:y|and))";
const RANGE = `\\s*(?:\\+|plus)?\\s*(?:${TO}\\s*${N}\\s*)?\\+?\\s*`;
const FILLER = "(?:[a-z0-9+#/.,&()-]+\\s+){0,6}?";
// "5+ years of professional experience", "3-5 years' experience in", "al menos
// 3 años de experiencia", "experience of at least 4 years", "experiencia mínima
// de 2 años". An experience word must be near: "kept for 2 years" is not asked.
const YEARS = [
  new RegExp(`\\b${N}${RANGE}(?:years?|yrs?)\\s+(?:of\\s+)?${FILLER}(?:experience|expertise|track record|background|working)\\b`, "g"),
  new RegExp(`\\b${N}${RANGE}anos\\s+(?:de\\s+)?${FILLER}(?:experiencia|trabajando|desempenando)\\b`, "g"),
  // A "+", a range or "at least" says it is asked even with no experience word
  // ("5+ years in pricing", "3-5 years of commercial Python"); history never
  // carries one ("started 12 years ago", "15 years building").
  new RegExp(`\\b${N}\\s*\\+\\s*(?:years?|yrs?|anos)\\b`, "g"),
  new RegExp(`\\b${N}\\s*(?:-|to|a)\\s*${N}\\s*\\+?\\s*(?:years?|yrs?|anos)\\s+(?:of|in|de|en|as|como|working|leading|managing|building)\\b`, "g"),
  new RegExp(`\\b(?:at least|minimum(?: of)?|a minimum of|al menos|minimo(?: de)?)\\s+${N}\\s*(?:years?|yrs?|anos)\\b`, "g"),
  new RegExp(`\\bexperien(?:ce|cia)[\\s:,-]+(?:of\\s+|de\\s+)?(?:at least\\s+|minimum (?:of\\s+)?|a minimum of\\s+|minima (?:de\\s+)?|de al menos\\s+|al menos\\s+|mas de\\s+|over\\s+|more than\\s+|entre\\s+|between\\s+)?${N}${RANGE}(?:years?|yrs?|anos)\\b`, "g"),
];
const count = (n) => n === undefined ? null : /^\d+$/.test(n) ? Number(n) : NUMBERS[n] ?? null;
// Above this a figure is the company's history ("over 20 years of
// experience in the market"), not what the posting asks.
const MAX_ASKED = 15;
// "Menos de 2 años", "up to 3 years": the figure is the most, not the least. "Al menos de 5", "no less than 3" are the least.
const AT_MOST = /(?<!\b(?:al|at|no|not|nor)\s)\b(?:menos de|less than|fewer than|under|up to|hasta|max(?:imum|imo)?(?: of| de)?)\s+(?:un |a )?$/;

// The years of experience a description asks for, as [min, max] (max null when
// open-ended), or null when it names none. Several figures: the highest
// minimum, the most the posting asks of anyone.
export function yearsAsked(text) {
  // norm() would turn "3-5 years" into "3 5 years": keep the hyphen here.
  const t = String(text ?? "").replace(/[‐-―−]/g, "-").replace(/[’']/g, " ")
    .normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/\s+/g, " ");
  let best = null;
  for (const pattern of YEARS) {
    for (const m of t.matchAll(pattern)) {
      // "1.5+ years" is not 5, and "12 to 15+ years" is not 15.
      if (/(?:[\d.,]|\d\s*(?:-|to|a)\s*)$/.test(t.slice(Math.max(0, m.index - 8), m.index))) continue;
      const low = count(m[1]), high = count(m[2]);
      // Nor is "between 4 and 7+ years of experience" 7, once read as 4 to 7.
      if (best?.[1] === low && /\b(?:entre|between)\s+\w+\s*(?:y|and)\s*$/.test(t.slice(Math.max(0, m.index - 24), m.index))) continue;
      if (low === null || low > MAX_ASKED) continue;
      const max = high !== null && high > low && high <= 20 ? high : null;
      const asked = AT_MOST.test(t.slice(Math.max(0, m.index - 24), m.index)) ? [0, max ?? low] : [low, max];
      if (!best || asked[0] > best[0]) best = asked;
    }
  }
  return best;
}

// --- Way of working ------------------------------------------------------------------

export const REMOTE = /\b(remote|remoto|teletrabajo|anywhere)\b/;

// A place directly after the mode distinguishes "Hybrid Madrid" from
// "Hybrid Cloud". Punctuation varies between boards.
const SPANISH_PLACE = ["spain", "espana", "bcn", "rivas", ...PLACES.map(([name]) => name)].join("|");
const MODE_PLACE = new RegExp(`\\b(hybrid|hibrido|presencial|on ?site|remote|remoto)\\b[\\s,(|]+(?:from |in |en |desde )?(?:${SPANISH_PLACE})\\b`);

// A title can be the only indication of the work arrangement. Match mode
// labels and explicit phrases, avoiding topics like hybrid cloud, remote
// monitoring, on-site SEO or hybrid vehicles.
function titleWorkplace(title) {
  const t = norm(title);
  if (!t || /\b(?:not|no|non|sin) (?:fully |100 ?% )?(?:remote|remoto|teletrabajo|hybrid|hibrido|presencial|on ?site)\b/.test(t)) return null;
  const label = t.match(MODE_PLACE)?.[1];
  const hybrid = ["hybrid", "hibrido"].includes(label) ||
    /\b(?:hybrid|hibrid[oa])\b(?! (?:cloud|vehicles?|cars?|engines?|electric|power|plants?|systems?|solutions?)\b)/.test(t)
    && /(?:^(?:hybrid|hibrido)\b|[(|/,]\s*(?:hybrid|hibrid[oa])\b|\b(?:hybrid|hibrido)\s*\)?$|\b(?:modelo|modalidad) hibrid[oa]\b)/.test(t);
  const onsite = ["onsite", "on site", "presencial"].includes(label) ||
    /(?:^(?:presencial|on ?site)\b(?! seo)|[(|/,]\s*(?:presencial|on ?site)\b|\b(?:presencial|on ?site)\s*\)?$)/.test(t);
  const remote = /\b(?:remote|remoto|teletrabajo)\b/.test(t);
  if ((hybrid || onsite) && remote && /\b(?:or|o|and|y)\b|(?:remote|remoto|hybrid|hibrido)\s*\//.test(t)) return null;
  if (hybrid && onsite) return null;
  if (hybrid) return "hybrid";
  if (onsite) return "onsite";
  if (remote && !/\b(?:canada|us only|uk only|usa|united states)\b/.test(t) &&
      (["remote", "remoto"].includes(label) || /(?:\((?:remote|remoto)(?:[,)]| esp)|(?:^|[,.|/ ])(?:remote|remoto)$)/.test(t))) return "remote";
  return workplaceAsked(t);
}

// What a title or a place has to hold to name a way of working. Few do, and
// the whole index goes through here when an instance first reads it.
const MODE_NAMED = /remot|teletrab|anywhere|h.{1,2}brid|presencial|on[\s-]*site|home|virtual|offic|oficin|mixt/i;

// Reuse the same decision for new crawls and older snapshots. A remote
// checkbox must not erase a stated attendance requirement. Keep both
// signals when they differ, including on repeated index normalization.
export function workplaceEvidence(job, description, crawling = false) {
  if (job.ats === "workday" && job.location?.includes(";") && MODE_NAMED.test(job.location)) {
    // "Barcelona; Germany - Remote" is not remote from Barcelona. Recheck
    // that old inference on reuse too, without erasing a board's own field.
    const all = job.location.split(";");
    const offices = all.filter(p => spanishOffice(p) ||
      /^(?:remote(?: (?:europe|emea|eu|worldwide))?|(?:europe|emea|eu) remote)$/.test(words(p)));
    if (offices.length && offices.length < all.length) {
      const location = offices.join(";");
      const title = job.title?.replace(/\(remote,\s*(?:DEU|FRA|GBR|USA|IND)\)/ig, "");
      const inferred = !job.workplace_conflict && ((job.workplace_source === "location" && !MODE_NAMED.test(location)) ||
        (job.workplace_source === "title" && title !== job.title));
      job = { ...job, title, location,
        ...(inferred && { workplace: null, workplace_source: null }) };
    }
  }
  // "Engineering Director (100% Remote within Spain)" is remote, whatever box
  // the board has ticked. What it says stays as a conflict to confirm.
  if (FULLY_REMOTE.test(norm(job.title))) {
    const { workplace_conflict: held, ...said } = readWorkplace(job, description, crawling);
    const other = said.workplace && said.workplace !== "remote"
      ? { source: said.workplace_source ?? "index", workplace: said.workplace }
      : held?.workplace !== "remote" ? held : undefined;
    return { workplace: "remote", workplace_source: "title", ...(other && { workplace_conflict: other }) };
  }
  return readWorkplace(job, description, crawling);
}
const FULLY_REMOTE = /(?<!\b(?:not|no|non|sin) )(?:\b100 ?% (?:en )?(?:remote|remoto|teletrabajo)\b|\b(?:fully|full|totalmente) (?:remote|remoto)\b|\b(?:remote|remoto|teletrabajo) (?:al )?100 ?%)/;

function readWorkplace(job, description, crawling) {
  const days = job.conditions?.office_days;
  const attendance = days >= 5 ? "onsite" : days > 0 ? "hybrid" : null;
  // Cached indexes can already have an explicit weekly count, even when
  // a board's remote checkbox was the only mode stored at the time.
  if (attendance && job.workplace_source && job.workplace === "remote")
    return { workplace: attendance, workplace_source: "office_days",
      workplace_conflict: { source: job.workplace_source, workplace: job.workplace } };
  if (job.workplace_source) return { workplace: job.workplace, workplace_source: job.workplace_source,
    ...(job.workplace_conflict && { workplace_conflict: job.workplace_conflict }) };
  if (!attendance && !description && !MODE_NAMED.test(`${job.title ?? ""} ${job.location ?? ""}`))
    return { workplace: job.workplace || null, ...(crawling && job.workplace && { workplace_source: "board" }) };
  const title = titleWorkplace(job.title) ?? (job.ats === "workday" &&
    /(?:^|[-(] *)(?:fsp *- *)?(?:permanent )?home[ -]?based(?: from spain)?(?:\)|$)/i.test(job.title) ? "remote" : null);
  // Separate offices can have different modes. An on-site office abroad
  // says nothing about a "Remote Spain" entry on the same board.
  const places = String(job.location ?? "").split(";").map(words);
  const spanishRemote = places.some(p => REMOTE.test(p) && /\b(spain|espana|esp)\b/.test(p));
  const where = places.join(" ");
  const home = places.some(p => /^(?:home based|works? from home|home office|virtual|remotely based in) (?:spain|espana|esp|es)$/.test(p) ||
    /^home based (?:europe|emea|worldwide)$/.test(p));
  const otherArea = /\b(?:canada|americas|apac|us only|uk only|usa|united states)\b/.test(words(job.title));
  const location = spanishRemote || (home && !otherArea) ? "remote" : /\b(hybrid|hibrid[oa])\b/.test(where) ? "hybrid"
    : /\b(onsite|on site|presencial)\b/.test(where) ? "onsite"
    : REMOTE.test(where) ? "remote" : null;
  const source = crawling ? "board" : "index";
  const signals = [[source, job.workplace], ["title", title], ["location", location],
    ["office_days", attendance], ["description", workplaceAsked(description)]].filter(([, value]) => value);
  if (!signals.length) return { workplace: null };
  const chosen = signals.find(([, mode]) => mode !== "remote") ?? signals[0];
  const conflict = signals.find(([, mode]) => mode !== chosen[1]);
  return { workplace: chosen[1], ...(chosen[0] !== "index" && { workplace_source: chosen[0] }),
    ...(conflict && { workplace_conflict: { source: conflict[0], workplace: conflict[1] } }) };
}

export function workplaceOf(job) {
  return workplaceEvidence(job).workplace;
}

// A numeric weekly commitment. A range or a minimum cannot be used as
// the maximum number of days in the office.
const OFFICE = `(?:in|at|from|en) (?:(?:our|the|la|nuestra) )?(?:(?:${SPANISH_PLACE}) )?(?:office|oficina)`;
const WEEK = "(?:(?:a |per |por |a la )?(?:week|semana)|weekly|semanales?)";
const WEEKLY_OFFICE = new RegExp(`\\b([0-7]) (?:days?|dias?) (?:${WEEK} ${OFFICE}|${OFFICE} ${WEEK})\\b`, "g");
export function officeDays(text) {
  if (!/\d/.test(text) || !/office|oficina/i.test(text)) return undefined;
  const clean = words(String(text ?? "").replace(/\d\s*(?:[‐-―−/.,-]|to|a|o|or)\s*\d/gi, " range "));
  const days = new Set();
  for (const match of clean.matchAll(WEEKLY_OFFICE)) {
    if (/\b(?:at least|minimum of|up to|hasta|minimo de|al menos|no|not|range) $/.test(clean.slice(0, match.index))) continue;
    days.add(Number(match[1]));
  }
  return days.size === 1 ? [...days][0] : undefined;
}

// The way of working a description states, or null: "hybrid model", "2 days
// a week in the office", "100% remoto", "modalidad presencial". Only phrases
// that say how the role works: "hybrid cloud", "remote monitoring" and the
// perks ("work from anywhere four weeks a year") say nothing. A description
// that names two ways ("remote or hybrid") gives none.
const FEW = "(?:[1-4]|one|two|three|four|uno|dos|tres|cuatro)";
const WAYS = {
  hybrid: [
    /#li[ _]hybrid\b|\bfull time\s*\/\s*hybrid\b/,
    /\bwork from home (?:up to )?[1-4] days?(?:\s*\/\s*| a | per )week\b/,
    /\b(?:work(?:place|ing)? (?:type|model|arrangement|mode|pattern|location)|location type) ?:? hybrid\b(?! cloud)/,
    /\b(?:modelo|modalidad|regimen)(?: de trabajo)? ?: (?:de trabajo )?hibrid[oa]\b/,
    /\bdia a dia hibrido flexible\b|\bequilibrio entre (?:el )?teletrabajo y el trabajo (?:en equipo )?en (?:nuestras? |las? )?oficinas?\b/,
    /(?<![.\d,])\b[1-9]\d? ?% (?:de )?(?:teletrabajo|(?:en )?remoto|remote work)\b/,
    new RegExp(`\\bteletrabajo (?:de )?${FEW} dias? (?:a la semana|por semana|semanales?)\\b`),
    /\bhybrid (?:work|working|model|role|position|policy|schedule|setup|set up|arrangement|mode|format|environment|basis|way of working|opportunity|job|scheme|contract)\b/,
    /\b(?:modelo|modalidad|trabajo|regimen|esquema|formato|jornada|posicion|puesto|sistema)(?: de trabajo)? (?:hibrid[oa]|mixt[oa])\b/,
    /\(hybrid\)|\(hibrido\)/,
    new RegExp(`\\b${FEW} (?:days?|dias?) (?:a week |per week |a la semana |por semana |semanales |weekly )?(?:in|at|from|en|de) (?:the |la |our |nuestras? )?(?:office|oficinas?)\\b`),
    new RegExp(`\\b${FEW} (?:days?|dias?) (?:a week |per week |a la semana |por semana |semanales )?(?:de teletrabajo|remote|from home|of remote work|remotely)\\b`),
  ],
  remote: [
    /#li[ _]remote\b/,
    /\b(?:work(?:place|ing)? (?:type|model|arrangement|mode|location)|location type) ?: (?:fully )?remote\b(?! (?:monitoring|support|access|control|sensing)\b)/,
    /\b(?:modelo|modalidad|regimen)(?: de trabajo)? ?: (?:en )?(?:remot[oa]|teletrabajo)\b/,
    // Not the perk: "semanas full remote", "full remote weeks".
    /(?<!(?:weeks?|semanas?|days?|dias?|months?|meses) )\b(?:fully|100 ?%|completely|entirely|totally|full) remote\b(?! (?:weeks?|semanas?|days?|dias?|months?|meses)\b)/,
    /\bremote (?:first|only)\b/,
    /\bthis (?:is a |role is |position is )(?:fully )?remote\b/,
    /\b(?:100 ?%|totalmente|completamente|full) (?:en )?(?:remoto|teletrabajo)\b/,
    /\bteletrabajo (?:100 ?%|completo|total)\b|\bremoto 100 ?%/,
    /\b(?:modalidad|posicion|puesto)(?: de trabajo)? (?:en )?remot[oa]\b/,
  ],
  onsite: [
    /#li[ _]on ?site\b/,
    /\b(?:work(?:place|ing)? (?:type|model|arrangement|mode|location)|location type) ?: (?:on ?site|in office|office based)\b/,
    /\b(?:modelo|modalidad|regimen)(?: de trabajo)? ?: presencial\b/,
    /\b(?:fully|100 ?%) (?:on ?site|in office|office based)\b/,
    /\b(?:on ?site|office based|in office) (?:role|position|job|work|working|basis|model)\b/,
    /\b(?:100 ?%|totalmente) presencial\b/,
    /\b(?:modalidad|trabajo|puesto|jornada|posicion|regimen|formato)(?: de trabajo)? presencial\b/,
    /\b(?:5|five|cinco) (?:days?|dias?) (?:a week |per week |a la semana |por semana )?(?:in|at|en) (?:the |la |our |nuestras? )?(?:office|oficinas?)\b/,
  ],
};
export function workplaceAsked(text) {
  if (!text) return null;
  const t = norm(String(text).replace(/[‐-―−]/g, "-"))
    .replace(/\b(?:no|not|non|sin|isn't|isnt) (?:a |an )?(?:fully |100 ?% |totalmente )?(?:remote|remot[oa]|teletrabajo|hybrid|hibrid[oa]|on ?site|presencial)\b/g, " ")
    .replace(/\b(?:up to|hasta)(?: un)? \d+ ?% (?:de )?(?:teletrabajo|(?:en )?remoto|remote work)\b/g, " ")
    // An office to go to if you like, or a visit now and then: Maisa's remote jobs say both.
    .replace(/\boccasional on ?site (?:work|visits?)\b/g, " ")
    .replace(/\bhybrid (?:setup|set up|model|work|working) (?:gives you the (?:option|choice)|is optional)\b/g, " ");
  if (/\b(?:remote|remot[oa]|teletrabajo|hybrid|hibrid[oa]|on ?site|presencial)(?:\s+(?:or|o)\s+|\s*\/\s*)(?:remote|remot[oa]|teletrabajo|hybrid|hibrid[oa]|on ?site|presencial)\b/.test(t)) return null;
  const found = Object.keys(WAYS).filter((way) => WAYS[way].some((pattern) => pattern.test(t)));
  return found.length === 1 ? found[0] : null;
}

// --- Pay stated in the description -----------------------------------------------------

// A euro figure or range a description states as the role's pay, as
// {min, max, currency: "EUR", period, source: "description"}, or null:
// "Banda salarial: 25.000€ - 30.000€ (brutos/anuales)", "La retribución
// inicial ... es de 35.000€ brutos anuales", "salary grids from 34.000€ to
// 48.000€ OTE" (variable_included), "Salario: 1.400€ brutos al mes" (month),
// "12,50 €/hora" (hour). The period is the one the text gives, a year when it
// gives none; a monthly figure is not made yearly, since Spain pays 12 or 14
// times a year. Only euros, only next to a pay word, only within a plausible
// band for the period, gross, and only one distinct figure: a text giving two
// (one per level) gives none. A figure the text gives for another country
// ("In Germany, the base compensation range ... is EUR 78,336 - EUR 94,003")
// is left out, and where one names Spain only those count. Beside a total
// ("Base Salary: 50K - 75K EUR Total Compensation: 67K - 90K EUR") the base
// is the one. A figure the text calls the minimum salary ("the minimum gross
// base salary for this position: Madrid, ESP - 47,900.00 EUR Annually") is a
// floor, max null. Revenue ("500 M€ de ingresos"), project sizes ("500K€ y 5M€"),
// net pay, perks and bonuses ("plus 650 euros al mes") and dollars are left out.
// A figure with no euro sign ("Banda salarial: 20-21k", "retribución inicial de
// 32.000,00") counts only where its own sentence names the pay in Spanish: an
// English "salary range: 120k-150k" may be in dollars.
const EUR_AMOUNT = String.raw`(\d{1,3}(?:[.,\s'’]\d{3})+(?:[.,]\d{2}(?!\d))?|\d{2,3}(?:[.,]\d)?\s?k|\d{5,6}(?:[.,]\d{2}(?!\d))?|\d{1,4}(?:[.,]\d{1,2})?)`;
const EUR_SIGN = String.raw`(?:€|eur\b|euros?\b)`;
const PAY_WORD = /\b(?:salario|salarial|salariales|salary|salaries|sueldo|retribucion|retribuzione|remuneracion|remuneration|compensation|pay|brutos?|bruts?|gross|lorda|ral|ote|sba|banda|range|rango)\b/;
const NOT_PAY = /\b(?:ingresos|revenue|revenues|facturacion|turnover|proyectos?|projects?|presupuesto|budget|million|millones|billion|inversion|funding|ronda)\b/;
// Words just before a figure that make it something besides the pay.
const EXTRA = /\b(?:plus|bonus|bono|prima|ayuda|cheque|ticket|tickets|dietas?|incentivos?|comision(?:es)?|commission|allowance|stipend)\s*(?:de\s*)?$/;
// The pay named outright, and the same in Spanish or Catalan.
const PAY_NAMED = /\b(?:salari\w*|salary|salaries|sueldo|retribuci\w+|remunerac\w+|remuneration|compensation|(?:base )?pay range|sba|banda|rango)\b/;
const PAY_NAMED_ES = /\b(?:salari(?:o|os|al|ales)?|sueldo|sba|retribuci\w+|remunerac\w+)\b/;
// What a sentence is about when its figure is not the salary.
const OTHER_PAY = /\b(?:variable|bonus|bono|incentivos?|comision(?:es)?|commission|plus|ayuda|formacion|training|beca|dietas?|kilometraje|teletrabajo|seguro|referral|referidos?|recomendacion|tarjeta|flexible)\b/;
const OTHER_MONEY = /[$£]|\b(?:usd|gbp|cad|chf|pln|dollars?|dolares|pounds?|libras)\b/i;
// What may follow a figure with no euro sign; "20k empleados" is no pay.
const BARE_END = /^\]?[^\S\n]*(?:$|[\n.,;:()+/|•·–—¡¿-]|(?:brut\w*|gross|anual\w*|al año|por año|según|acorde|en función|en \d|más|para|b[./]?a|y|o)(?![\p{L}\d]))/iu;
const SENTENCE = /\n|•|\p{Extended_Pictographic}|[.!?;]\s+(?=[\p{Lu}¿¡])/u;
const SPAN = String.raw`^\s*(?:(?:brutos?|bruts?|gross)\s*)?(?:\/\s*|(?:al|a la|a|per|por|each|cada|an|un|una)\s+)?`;
const PERIOD_OF = [
  ["month", new RegExp(`${SPAN}(?:mes|month|mensual(?:es)?|monthly|mensuales)\\b`)],
  ["hour", new RegExp(`${SPAN}(?:hora|hour|h)\\b|^\\s*(?:hourly)\\b`)],
  ["skip", new RegExp(`${SPAN}(?:dia|day|semana|week|daily|weekly)\\b|^\\s*(?:netos?|net|neto)\\b`)],
];
const PART_TIME_FLOOR = 4_000;
const YEARLY = /^\s*(?:brutos?|gross)\s*(?:\/|al|per|a)?\s*(?:anual(?:es)?|ano|year|annum)\b/;
const BAND = { year: [12_000, 400_000], month: [600, 30_000], hour: [6, 300] };
// The last country named just before a figure is the one it is for.
const COUNTRY = /\b(?:spain|espana|germany|alemania|deutschland|ireland|irlanda|france|francia|italy|italia|portugal|netherlands|paises bajos|holanda|united kingdom|reino unido|uk|england|poland|polonia|sweden|suecia|belgium|belgica|switzerland|suiza|austria|denmark|norway|finland|greece|grecia|romania|czech republic|united states|usa|canada|mexico|brazil|brasil|argentina|colombia|chile|india)\b/g;
// Base plus variable: on-target earnings, or a total with bonus and stock.
const VARIABLE = /\b(?:ote|on target|total comp\w*|total remuneration|total package|retribucion total|paquete total)\b/;
// The minimum salary, named in the figure's own sentence with no other figure between.
const FLOOR = /\b(?:minimum (?:(?:gross|base|annual|yearly|monthly|hourly|starting) )*(?:salary|pay|compensation)|(?:salario|sueldo|retribucion|remuneracion)(?: (?:base|brut[oa]|anual|mensual|fij[oa]))* minim[oa](?! interprofesional))\b[^\d.]*$/;
// "[25.000] y [28.000] €", "25000.-€", "37350 EUR gross to 58900 EUR gross", "Min. 28,000€ - Max. 37,000€", "32.000€ B.A. - 35.000€",
// "32.000€/BA - 36.000€/BA", "30.728,32-€ – 42.000-€", "20-21k".
const EUR_AFTER = String.raw`\]?(?:\s?\.?-)?\s?(${EUR_SIGN})?`;
const PAY_RANGE = new RegExp(String.raw`(?:${EUR_SIGN}\s?)?\[?${EUR_AMOUNT}${EUR_AFTER}(?:\s*(?:(?:gross|brutos?|bruts?)\b|\/?b\.?a\b\.?))?\s*(?:-|–|—|&|to|a|y|hasta|and)\s*(?:max(?:\.|imo)?\s*)?(?:${EUR_SIGN}\s?)?\[?${EUR_AMOUNT}${EUR_AFTER}`, "gi");
// Roche's "59.278,33 - 84.688,33 - 110.098,33 EUR": the least, the middle and the most.
const PAY_THREE = new RegExp([EUR_AMOUNT, EUR_AMOUNT, EUR_AMOUNT].map((amount) => String.raw`(?:${EUR_SIGN}\s?)?${amount}\s?${EUR_SIGN}?`).join(String.raw`\s*[-–—]\s*`), "gi");
const PAY_ONE = new RegExp(String.raw`(${EUR_SIGN}\s?)${EUR_AMOUNT}|${EUR_AMOUNT}(?:\s?\.?-)?\s?(${EUR_SIGN})`, "gi");
const PAY_BARE = /(?<![\d.,])(\d{2,3}[.,'’]\d{3}(?:[.,]\d{2})?|\d{2,3}(?:[.,]\d)?\s?k)(?![\w%]|[.,]\d|\s?[%€])/gi;
function euros(raw) {
  const t = raw.toLowerCase().replace(/\s/g, "");
  if (t.endsWith("k")) return Math.round(Number(t.slice(0, -1).replace(",", ".")) * 1000);
  // "12,50" is cents; "1.500" and "35,000" are thousands, whose cents ("40.000,00", "17652,68") are dropped.
  if (/^\d{1,4}[.,]\d{1,2}$/.test(t)) return Number(t.replace(",", "."));
  return Number(t.replace(/[.,]\d{2}$/, "").replace(/[.,'’]/g, ""));
}
export function payAsked(text) {
  const t = String(text ?? "").replace(/\s*\n\s*/g, "\n").replace(/[^\S\n]+/g, " ");
  if (!t) return null;
  const found = new Map();
  const take = (match, min, max, signed) => {
    const raw = t.slice(Math.max(0, match.index - 120), match.index);
    const before = norm(raw);
    const after = t.slice(match.index + match[0].length, match.index + match[0].length + 60);
    const next = norm(after);
    // Its own sentence, or the heading over a figure that opens its line, where that names the pay: a project
    // in the line above says nothing of the figure.
    const [own, heading = ""] = raw.split(SENTENCE).map(norm).reverse().filter((part, i) => i === 0 || /[a-z0-9]/.test(part));
    const line = norm(after.split("\n")[0].slice(0, 40));
    const sentence = /[a-z0-9]/.test(own) || PAY_NAMED.test(line) ? own : heading;
    // A line of a list by country ("- Spain: €47,000 - €56,000") has the pay word above the list.
    const wide = /^\W*(?:spain|espana)\W/.test(`${sentence} `) ? norm(t.slice(Math.max(0, match.index - 300), match.index)) : before;
    const near = PAY_NAMED.test(`${sentence} ${line}`) ? `${sentence} ${line}` : `${wide} ${norm(after.slice(0, 40))}`;
    if (!PAY_WORD.test(near) || NOT_PAY.test(near) || EXTRA.test(before) || /^\s*(?:m|mm|mil|millones|bn)\b/i.test(after)) return;
    const period = PERIOD_OF.find(([, pattern]) => pattern.test(next))?.[0] ?? "year";
    if (period === "skip") return;
    if (!signed && (period !== "year" || !BARE_END.test(after) || !PAY_NAMED_ES.test(sentence) || OTHER_PAY.test(sentence) || OTHER_MONEY.test(raw.slice(-40) + match[0] + after.slice(0, 20)))) return;
    const [floor, ceiling] = BAND[period];
    // A part-time post's yearly pay ("Salario: 6.913,65 € brutos anuales", 16 hours a week), where nothing else is given.
    const small = period === "year" && max < floor;
    if (small && !(min >= PART_TIME_FLOOR && YEARLY.test(next) && PAY_NAMED.test(sentence) && !OTHER_PAY.test(sentence))) return;
    if (!((small || min >= floor) && max <= ceiling && min <= max)) return;
    const country = [...before.slice(-90).matchAll(COUNTRY)].pop()?.[0];
    if (country && country !== "spain" && country !== "espana") return;
    // After the figure only "OTE" itself: a total named there is the next figure's.
    const variable = /\b(?:ote|on target)\b/.test(norm(after.slice(0, 30))) || VARIABLE.test(before.slice(-60));
    // "up to 75K€" is a ceiling, "desde 30.000€" a floor, and "55.000€ gross per year represents the starting point of the salary band".
    const bound = min === max ? (/\b(?:up to|hasta|maximo|max|max of)$/.test(before) ? "max"
      : /\b(?:from|desde|a partir de|start(?:s|ing) at|min|minimo|al menos(?: de)?|at least)$/.test(before) || /\bstarting point of\b/.test(next) ? "min" : null) : null;
    const low = bound === "max" ? null : min, high = bound === "min" ? null : max;
    const key = `${low}-${high}-${period}`, seen = found.get(key);
    found.set(key, { min: low, max: high, period, variable, small, spain: Boolean(country) || Boolean(seen?.spain),
      floor: (min === max && FLOOR.test(before)) || Boolean(seen?.floor) });
  };
  const ranges = [];
  for (const m of t.matchAll(PAY_THREE)) {
    const [least, middle, most] = m.slice(1).map(euros);
    if (!/€|eur/i.test(m[0]) || least < BAND.year[0] || !(least < middle && middle < most)) continue;
    ranges.push([m.index, m.index + m[0].length]);
    take(m, least, most, true);
  }
  for (const m of t.matchAll(PAY_RANGE)) {
    if (ranges.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const signed = /€|eur/i.test(m[0]);
    ranges.push([m.index, m.index + m[0].length]);
    // "30-35k" is in thousands at both ends.
    const least = euros(m[1]), most = euros(m[3]);
    take(m, least < 1000 && /k$/i.test(m[3]) && !/k$/i.test(m[1]) ? least * 1000 : least, most, signed);
  }
  for (const m of t.matchAll(PAY_ONE)) {
    if (ranges.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const value = euros(m[2] ?? m[3]);
    ranges.push([m.index, m.index + m[0].length]);
    take(m, value, value, true);
  }
  for (const m of t.matchAll(PAY_BARE)) {
    if (ranges.some(([a, b]) => m.index >= a && m.index < b)) continue;
    take(m, euros(m[1]), euros(m[1]), false);
  }
  let all = [...found.values()];
  if (all.some((f) => !f.small)) all = all.filter((f) => !f.small);
  if (all.some((f) => f.spain)) all = all.filter((f) => f.spain);
  // A yearly figure beside its monthly split ("21.000€ anuales, 1.500€ al mes en 14 pagas") is the yearly one.
  const yearly = all.filter((f) => f.period === "year");
  const base = yearly.filter((f) => !f.variable);
  const picked = all.length === 1 ? all : yearly.length === 1 ? yearly : base.length === 1 ? base : [];
  if (picked.length !== 1) return null;
  const [{ min, max, period, variable, floor }] = picked;
  return { min, max: floor && min !== null ? null : max, currency: "EUR", period, source: "description", ...(variable ? { variable_included: true } : {}) };
}

// --- Postings that are not office work -------------------------------------------------

// Shop, warehouse, hospitality, guarding, driving and site trades: postings a
// directory of tech employers does not list (Mango's shops, Prosegur's guards).
// Only a title that reads as no role: an engineer on a building site has one.
const FRONTLINE = /\b(vendedor|vendedora|dependient[ea]|store (manager|associate|assistant)|shop assistant|sales assistant|tienda|almacen|warehouse|mozo|carretiller[oa]|conductor|chofer|driver|camarer[oa]|cociner[oa]|chef|runner|housekeeping|recepcionista|limpieza|cleaner|vigilante|security guard|guarda|operari[oa]|operaris|peon|repartidor|cajer[oa]|soldador|electricista|fontaner[oa]|encargad[oa] de obra|jefe de obra|azafat[oa]|teleoperador|agente de alquiler|rental agent|socorrista|reponedor)\b/;
const NOT_FRONTLINE = /\b(engineer|ingenier[oa]|developer|desarrollador|analyst|analista|data|software|it|sistemas|systems|digital|ecommerce|e commerce|supply chain|logistica|logistics)\b/;
export function frontline(title, roles = []) {
  const t = words(title);
  return roles.length === 0 && FRONTLINE.test(t) && !NOT_FRONTLINE.test(t);
}

/** An open application or a talent pool: the employer keeps the CV and has no
 * vacancy behind it. find_jobs shows one only to who asks for one. */
const NO_VACANCY = new RegExp(["candidaturas? (espontaneas?|abiertas?|oberta)", "autocandidaturas?", "(cantera|red|banco) de talento",
  "bolsa de (empleo|trabajo|candidat\\w*)", "futuras oportunidades", "oportunidades futuras",
  "(spontaneous|open|general|speculative|unsolicited) applications?", "future (job )?opportunit(y|ies)",
  "talent (pool|comm?unity|network|pipeline|hub)(?! (manager|specialist|lead|partner))"].map((name) => `\\b${name}\\b`).join("|"));
export const openApplication = (text) => NO_VACANCY.test(words(text));

// --- Skills and topics ---------------------------------------------------------------

// What a posting asks for or is about, from a fixed vocabulary: languages,
// frameworks, cloud, data and AI tools, security and compliance, industries,
// spoken languages. find_jobs' query matched titles only, and a stack almost
// never is in one: in November 2026 agents got 0 postings for angular, kotlin,
// "java spring" and "Django FastAPI", and 10 for python at 60k. jobs.mjs stores
// the ids it finds in the title and the description; the description itself
// is not kept, and an id is never text of the posting's own.
//
// Each entry is [id, forms, extra]. Forms are words() phrases, matched whole,
// a plural allowed, in the title and the description, and read in a query as
// the id. extra.query: more ways a query names it, too loose for a
// description ("go"). extra.cased: a pattern on the text with its case kept,
// for names that are also everyday words ("React", "Spring", "Go").
export const KEYWORDS = [
  // Languages
  ["python", ["python", "pyspark", "pandas", "numpy"]],
  ["java", ["java", "jvm", "j2ee", "jakarta ee"]],
  ["kotlin", ["kotlin"]],
  ["scala", ["scala"]],
  ["javascript", ["javascript", "ecmascript", "es6"], { query: ["js"] }],
  ["typescript", ["typescript"], { query: ["ts"] }],
  ["golang", ["golang"], { query: ["go"],
    // "in Go or Python", "Python, Go, Java"; never "Go-to-market" or "Go/No-Go".
    cased: /(?:[,(/]\s*|\b(?:in|and|or|using|with|like|as|of)\s+)Go\b(?![-/])(?!\s*(?:to|ahead|beyond|live|further|deeper|through|back|out|for|the)\b)|\bGo(?![-/]\s*(?:No|to)\b)\s*(?:[,)/]|\s+(?:and|or)\s+[A-Z]|\s+(?:developer|engineer|backend|services|microservices|code|codebase)\b)/ }],
  ["rust", ["rust", "rustlang"]],
  ["cpp", ["c++", "cpp"]],
  ["csharp", ["c#", "csharp"]],
  ["dotnet", ["dotnet", "asp net", "net core", "net framework", "blazor"], { query: ["net", "asp"], cased: /\.NET\b/ }],
  ["php", ["php"]],
  ["ruby", ["ruby"]],
  ["rails", ["rails", "ruby on rails", "ror"]],
  ["elixir", ["elixir", "phoenix framework"]],
  ["erlang", ["erlang"]],
  ["clojure", ["clojure"]],
  ["haskell", ["haskell"]],
  ["swift", ["swift", "swiftui"]],
  ["objective-c", ["objective c", "objc"]],
  ["dart", ["dart"]],
  ["sql", ["sql", "t sql", "pl sql", "plsql", "tsql"]],
  ["nosql", ["nosql"]],
  ["bash", ["bash", "shell scripting"]],
  ["solidity", ["solidity"]],
  ["abap", ["abap"]],
  ["cobol", ["cobol"]],
  ["matlab", ["matlab", "simulink"]],
  // Front end and mobile
  ["react", ["reactjs", "react js", "react hooks", "react query"], { query: ["react"], cased: /\bReact(?:JS|\.js)?\b(?! Native)/ }],
  ["react-native", ["react native"]],
  ["angular", ["angular", "angularjs", "rxjs", "ngrx"]],
  ["vue", ["vue", "vuejs", "vue js", "nuxt", "nuxtjs", "pinia"]],
  ["svelte", ["svelte", "sveltekit"]],
  ["nextjs", ["nextjs", "next js"]],
  ["redux", ["redux"]],
  ["html-css", ["html", "html5", "css", "css3", "sass", "scss"]],
  ["tailwind", ["tailwind", "tailwindcss"]],
  ["flutter", ["flutter"]],
  ["ios", ["ios", "uikit", "xcode"]],
  ["android", ["android", "jetpack compose"]],
  ["webgl", ["webgl", "three js", "threejs"]],
  ["figma", ["figma"]],
  ["design-systems", ["design system", "design systems"]],
  // Back end
  ["django", ["django"]],
  ["flask", ["flask"]],
  ["fastapi", ["fastapi"]],
  ["spring", ["spring boot", "springboot", "spring framework", "spring cloud"], { query: ["spring"], cased: /\bSpring\b/ }],
  ["nodejs", ["nodejs", "node js"], { query: ["node"], cased: /\bNode(?:JS|\.js)?\b/ }],
  ["nestjs", ["nestjs", "nest js"]],
  ["laravel", ["laravel"]],
  ["symfony", ["symfony"]],
  ["graphql", ["graphql", "apollo"]],
  ["grpc", ["grpc", "protobuf"]],
  ["microservices", ["microservices", "microservice", "micro services", "service oriented"]],
  ["kafka", ["kafka", "confluent"]],
  ["rabbitmq", ["rabbitmq"]],
  ["event-driven", ["event driven", "event sourcing", "cqrs"]],
  ["distributed-systems", ["distributed systems", "distributed system", "sistemas distribuidos"]],
  ["low-latency", ["low latency", "high frequency trading", "hft"]],
  // Cloud and operations
  ["aws", ["aws", "amazon web services", "ec2", "cloudformation"]],
  ["gcp", ["gcp", "google cloud", "google cloud platform", "bigquery"]],
  ["azure", ["azure"]],
  ["kubernetes", ["kubernetes", "k8s", "eks", "gke", "aks", "openshift", "helm charts"], { cased: /\bHelm\b/ }],
  ["docker", ["docker", "containers", "containerization", "containerisation"]],
  ["terraform", ["terraform", "terragrunt", "pulumi", "infrastructure as code", "iac"]],
  ["ansible", ["ansible", "puppet", "chef"]],
  ["linux", ["linux", "unix"]],
  ["ci-cd", ["ci cd", "cicd", "continuous integration", "continuous delivery", "continuous deployment", "github actions", "jenkins", "gitlab ci", "argocd", "argo cd"]],
  ["observability", ["observability", "prometheus", "grafana", "datadog", "opentelemetry", "new relic", "splunk", "elk"]],
  ["devops", ["devops"]],
  ["sre", ["sre", "site reliability"]],
  ["serverless", ["serverless", "aws lambda", "cloud functions"]],
  ["networking", ["tcp ip", "bgp", "network engineering", "networking protocols", "sdn"]],
  ["embedded", ["embedded", "firmware", "rtos", "microcontrollers", "embebido"]],
  ["fpga", ["fpga", "vhdl", "verilog", "asic"]],
  ["kernel", ["linux kernel", "kernel", "ebpf"]],
  ["compilers", ["compiler", "compilers", "llvm", "mlir"]],
  ["gpu", ["gpu", "gpus", "cuda", "triton"]],
  ["hpc", ["hpc", "high performance computing", "supercomputing"]],
  ["test-automation", ["test automation", "automated testing", "cypress", "playwright", "selenium", "appium", "qa automation", "pruebas automatizadas", "sdet"]],
  // Data
  ["postgresql", ["postgresql", "postgres"]],
  ["mysql", ["mysql", "mariadb"]],
  ["mongodb", ["mongodb", "mongo"]],
  ["redis", ["redis"]],
  ["elasticsearch", ["elasticsearch", "opensearch", "elastic search", "solr"]],
  ["snowflake", ["snowflake"]],
  ["databricks", ["databricks", "delta lake"]],
  ["spark", ["apache spark", "pyspark", "spark sql", "spark streaming"], { query: ["spark"], cased: /\bSpark\b/ }],
  ["hadoop", ["hadoop", "hive"]],
  ["airflow", ["airflow", "dagster", "prefect"]],
  ["dbt", ["dbt"]],
  ["flink", ["flink"]],
  ["etl", ["etl", "elt", "data pipelines", "data pipeline"]],
  ["data-warehouse", ["data warehouse", "data warehousing", "data lake", "lakehouse", "redshift"]],
  ["bi", ["business intelligence", "power bi", "powerbi", "tableau", "looker", "qlik", "metabase"]],
  ["excel", ["vba", "google sheets"], { cased: /\bExcel\b/ }],
  ["sap", ["sap", "s 4hana", "s4hana", "hana", "fiori"]],
  ["sap-analytics", ["datasphere", "sap analytics cloud", "sap bw", "bw 4hana", "sap bi", "sac planning"], { query: ["sac"] }],
  ["salesforce", ["salesforce", "apex", "sfdc"]],
  ["dynamics", ["dynamics 365", "microsoft dynamics", "dynamics crm"]],
  ["servicenow", ["servicenow"]],
  ["odoo", ["odoo"]],
  // Machine learning and AI
  ["ai", ["ai", "artificial intelligence", "ia", "inteligencia artificial"]],
  ["machine-learning", ["machine learning", "ml", "aprendizaje automatico", "scikit learn", "xgboost"]],
  ["deep-learning", ["deep learning", "neural networks", "neural network", "transformers"]],
  ["pytorch", ["pytorch"]],
  ["tensorflow", ["tensorflow", "keras"]],
  ["llm", ["llm", "llms", "large language model", "large language models", "genai", "gen ai", "generative ai",
           "ia generativa", "rag", "retrieval augmented generation", "prompt engineering", "fine tuning", "langchain",
           "llamaindex", "openai", "gpt"]],
  ["ai-agents", ["ai agents", "ai agent", "agentic", "llm agents", "multi agent", "autonomous agents", "mcp"]],
  // "chatbot" and "n8n" found nothing on 2026-11-12, in junior AI searches. Not "voice agent":
  // one company's every posting, sales included, says it sells them.
  ["conversational-ai", ["chatbot", "chat bot", "conversational ai", "conversational agent", "conversational design",
                         "conversational interface", "dialogflow"]],
  ["workflow-automation", ["n8n", "zapier", "workflow automation", "power automate", "uipath", "rpa",
                           "robotic process automation"]],
  ["low-code", ["low code", "no code", "lowcode", "nocode"]],
  // Not bare "inference": statistics has its own.
  ["inference", ["model inference", "llm inference", "inference optimization", "inference serving", "inference engine",
                 "inference infrastructure", "vllm", "model serving", "tensorrt"], { query: ["inference"] }],
  ["mlops", ["mlops", "ml ops", "ml platform", "mlflow", "kubeflow", "sagemaker", "vertex ai"]],
  ["computer-vision", ["computer vision", "image recognition", "opencv", "vision artificial"]],
  ["nlp", ["nlp", "natural language processing", "procesamiento de lenguaje natural"]],
  ["recommender-systems", ["recommender systems", "recommendation systems", "recommender system", "recommendation engine", "personalization"]],
  ["statistics", ["statistics", "statistical", "estadistica", "a b testing", "experimentation", "causal inference", "econometrics"]],
  // "robot" only as a query word: descriptions say "not a robot" in their captcha notes.
  ["robotics", ["robotics", "robotica", "ros", "autonomous driving", "slam"], { query: ["robot"] }],
  // Security and compliance
  ["cybersecurity", ["cybersecurity", "cyber security", "ciberseguridad", "information security", "infosec",
                     "seguridad de la informacion", "security engineering", "application security", "appsec",
                     "cloud security", "devsecops", "threat detection", "vulnerability management"],
   { query: ["security", "seguridad", "cyber"] }],
  ["pentesting", ["penetration testing", "pentesting", "pentest", "red team", "ethical hacking", "bug bounty"]],
  ["soc", ["siem", "soar", "incident response", "security operations center", "soc analyst", "threat hunting"]],
  ["iam", ["identity and access management", "iam", "okta", "sso", "zero trust"]],
  ["grc", ["grc", "governance risk and compliance", "governance risk compliance", "risk management", "gestion de riesgos",
           "internal audit", "auditoria interna", "it audit"]],
  ["compliance", ["regulatory compliance", "compliance officer", "compliance analyst", "compliance manager",
                  "compliance program", "compliance framework", "compliance frameworks", "cumplimiento normativo",
                  "aml", "kyc", "anti money laundering", "regulatory reporting"], { query: ["compliance", "regulatory"] }],
  ["iso-27001", ["iso 27001", "iso27001", "27001", "ens", "esquema nacional de seguridad", "nist", "nis2", "dora"]],
  ["soc2", ["soc 2", "soc2", "pci dss", "pci"]],
  // Not bare "privacy" or "data protection": nearly every posting ends with a privacy notice.
  ["privacy", ["privacy engineering", "privacy program", "privacy counsel", "privacy compliance", "privacy by design",
               "data protection officer", "dpo", "lopd", "lopdgdd", "privacy regulations", "privacy laws"],
   { query: ["privacy", "data protection", "proteccion de datos", "gdpr", "rgpd"] }],
  // Industries
  ["fintech", ["fintech", "financial services", "banking", "neobank", "lending", "wealth management", "banca", "capital markets"]],
  ["payments", ["payments", "payment processing", "payment methods", "checkout", "acquiring", "card issuing", "psd2",
                "medios de pago", "pasarela de pago"], { query: ["payment", "pagos"] }],
  ["crypto", ["crypto", "cryptocurrency", "cryptocurrencies", "blockchain", "web3", "defi", "bitcoin", "ethereum"]],
  // Health insurance is a benefit almost everywhere: only the industry counts.
  ["insurtech", ["insurtech", "insurance company", "insurance industry", "insurance sector", "insurance products",
                 "insurance carriers", "insurance platform", "reinsurance", "aseguradora", "sector asegurador",
                 "underwriting", "claims management"], { query: ["insurance", "seguros"] }],
  ["healthtech", ["healthtech", "health tech", "digital health", "medtech", "medical devices", "healthcare industry",
                  "healthcare technology", "healthcare providers", "healthcare sector", "patients", "clinicians",
                  "salud digital", "sector sanitario", "pacientes"], { query: ["healthcare", "health", "salud", "sanidad"] }],
  ["biotech", ["biotech", "life sciences", "pharma", "pharmaceutical", "drug discovery", "bioinformatics", "genomics"]],
  ["edtech", ["edtech", "education technology", "e learning", "elearning", "online learning"]],
  ["ecommerce", ["ecommerce", "e commerce", "marketplace", "retail", "comercio electronico"]],
  // "Willing to travel" and travel benefits are not the industry.
  ["travel", ["travel industry", "travel tech", "traveltech", "travel technology", "online travel", "tourism", "turismo",
              "hospitality industry", "airlines", "travellers", "travelers", "sector turistico"],
   { query: ["travel", "viajes", "hospitality", "hotels"] }],
  ["mobility", ["mobility services", "mobility platform", "urban mobility", "mobility solutions", "ride hailing",
                "micromobility", "movilidad urbana", "electric vehicles", "ev charging", "car sharing", "carsharing"],
   { query: ["mobility", "movilidad"] }],
  ["logistics", ["logistics", "logistica", "supply chain", "shipping industry", "freight", "maritime", "warehouse management",
                 "last mile", "fleet management", "transportation management", "cadena de suministro"],
   { query: ["shipping", "transport", "transporte"] }],
  ["gaming", ["gaming", "video games", "videogames", "videojuegos", "game development", "unity3d", "unity engine",
              "unreal engine", "igaming", "betting"], { query: ["games", "unity"] }],
  ["adtech", ["adtech", "programmatic", "advertising technology", "ad tech", "martech"]],
  ["energy", ["renewable energy", "renewables", "energias renovables", "energy transition", "solar energy", "wind energy", "utilities", "smart grid", "energy sector"]],
  // Not bare "sustainability": "technical sustainability", "long-term sustainability".
  ["sustainability", ["environmental sustainability", "sustainability reporting", "sustainability strategy", "csrd",
                      "sostenibilidad ambiental", "esg", "climate tech", "climate change", "decarbonization",
                      "decarbonisation", "net zero", "carbon emissions", "carbon accounting", "carbon footprint",
                      "circular economy"], { query: ["sustainability", "sostenibilidad", "climate", "carbon"] }],
  ["proptech", ["proptech", "real estate", "inmobiliaria"]],
  ["legaltech", ["legaltech", "legal tech"]],
  ["telecom", ["telecom", "telecommunications", "telecomunicaciones", "telco", "5g"]],
  ["automotive", ["automotive", "automocion", "vehicles", "autonomous vehicles"]],
  ["aerospace", ["aerospace", "aeroespacial", "aviation", "space industry", "satellites", "satellite", "defence industry",
                 "defense industry", "defence sector", "defense sector"], { query: ["defence", "defense", "defensa", "space"] }],
  ["media", ["media company", "media industry", "streaming platform", "video streaming", "music industry",
             "entertainment industry", "publishing", "newsroom", "broadcasting", "broadcast"],
   { query: ["media", "streaming", "music", "entertainment"] }],
  ["saas", ["saas", "b2b saas"]],
  ["govtech", ["govtech", "public sector", "sector publico", "administracion publica"]],
  // Business tools and practices
  ["crm", ["crm", "hubspot", "pipedrive"]],
  ["seo", ["seo", "sem", "google ads", "ppc", "paid media", "performance marketing", "paid social"]],
  ["product-analytics", ["amplitude", "mixpanel", "google analytics", "ga4", "product analytics", "posthog"]],
  ["fp-a", ["fp a", "financial planning", "ifrs", "us gaap", "consolidation", "treasury"]],
  ["agile", ["scrum", "kanban", "agile"]],
  ["ux-research", ["user research", "usability testing", "ux research", "investigacion de usuarios"]],
  // Spoken languages asked for
  ["english", ["english", "ingles"]],
  ["spanish", ["spanish", "castellano", "espanol"]],
  ["catalan", ["catalan", "catala"]],
  ["french", ["french", "frances"]],
  ["german", ["german", "aleman"]],
  ["italian", ["italian", "italiano"]],
  ["portuguese", ["portuguese", "portugues"]],
  ["dutch", ["dutch", "neerlandes"]],
];

const formsOf = ([, forms, x]) => [...forms, ...(x?.query ?? [])];
const MAX_FORM_WORDS = Math.max(...KEYWORDS.flatMap((k) => formsOf(k).map((f) => f.split(" ").length)));
const ORDER_OF = new Map(KEYWORDS.map(([id], i) => [id, i]));
// A description form, and its plural, to the id it names.
const FORM_ID = new Map(KEYWORDS.flatMap(([id, forms]) => forms.flatMap((f) => [[f, id], [`${f}s`, id], [`${f}es`, id]])));
// A query word or phrase to the id it names: the forms and the looser query forms.
export const QUERY_KEYWORD = new Map(KEYWORDS.flatMap((k) => formsOf(k).flatMap((f) => [[f, k[0]], [`${f}s`, k[0]]])));
// Every way a keyword is written: what a query term naming it may also match in a title.
export const KEYWORD_FORMS = new Map(KEYWORDS.map((k) => [k[0], formsOf(k)]));
export const KEYWORD_WORDS = MAX_FORM_WORDS;

// The keyword ids a title and a description name, in KEYWORDS order.
export function keywordsOf(title, description = "") {
  const found = new Set();
  for (const text of [title, description]) {
    const tokens = words(text).split(" ").filter(Boolean);
    for (let i = 0; i < tokens.length; i++) {
      let phrase = "";
      for (let n = 0; n < MAX_FORM_WORDS && i + n < tokens.length; n++) {
        phrase = n ? `${phrase} ${tokens[i + n]}` : tokens[i];
        const id = FORM_ID.get(phrase);
        if (id) found.add(id);
      }
    }
    const cased = String(text ?? "").normalize("NFKD").replace(/[^\x00-\x7f]/g, "");
    for (const [id, , x] of KEYWORDS) if (x?.cased && !found.has(id) && x.cased.test(cased)) found.add(id);
  }
  return [...found].sort((a, b) => ORDER_OF.get(a) - ORDER_OF.get(b));
}

// Everything above for one posting, as jobs.mjs stores it. The description is
// read and left behind.
export function classify(job, description, known, readKeywords = keywordsOf) {
  const years = yearsAsked(description);
  return { roles: titleRoles(job.title, known), seniority: seniorityOf(job.title) ?? levelOfYears(years),
           years, regions: regionsOf(job.location, job.location_classes),
           ...workplaceEvidence(job, description, true),
           keywords: readKeywords(job.title, description) };
}
