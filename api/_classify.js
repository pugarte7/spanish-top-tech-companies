// What a job posting is: its likely roles, the level its title names, the years
// of experience its text asks for, the Spanish regions its location names and
// the skills, tools, industries and spoken languages its text names.
//
// Shared by scripts/jobs.mjs, which stores these in /api/v1/jobs.json when it
// crawls (the description is read there and never stored), and api/mcp.js,
// which filters on them and works them out itself, from the title and the
// location, for a posting stored before they existed. Not a function of its
// own: files starting with _ in api/ answer no address.

export const norm = (text) => String(text ?? "").normalize("NFKD").replace(/[^\x00-\x7f]/g, "")
  .toLowerCase().replace(/-/g, " ").split(/\s+/).filter(Boolean).join(" ");

// Lowercase ASCII words: accents, case and punctuation do not matter. Keeps +
// and # so c++ and c# stay apart from c. Spanish titles name both genders
// ("Ingeniero/a", "Jefe/a", "Delegad@"): the first form stands for both.
export const words = (text) => norm(text)
  .replace(/([a-z])\s*\/\s*(?:a|as|ra|ras)\b/g, "$1").replace(/([a-z])\s*\((?:a|as)\)/g, "$1")
  .replace(/([a-z])@/g, "$1o")
  .replace(/[^a-z0-9+#]+/g, " ").trim();

// --- Places --------------------------------------------------------------------------

// Other names of a region (and the Basque provinces, the only ones named
// unlike their capital or their region), and its main cities; "/" joins names of one city,
// and the first is the one reported back.
export const REGION_NAMES = {
  AN: "Andalucía, Andalusia", AR: "Aragón, Aragon", AS: "Asturias", CB: "Cantabria",
  CE: "Ceuta", CL: "Castilla y León, Castile and León", CM: "Castilla La Mancha, Castile La Mancha",
  CN: "Canary Islands, Canarias", CT: "Catalunya, Catalonia, Cataluña", EX: "Extremadura",
  GA: "Galicia", IB: "Balearic Islands, Illes Balears, Islas Baleares, Baleares",
  MD: "Madrid, Comunidad de Madrid, Community of Madrid", ML: "Melilla",
  MU: "Murcia, Región de Murcia, Region of Murcia", NC: "Navarra, Navarre",
  PV: "Euskadi, Basque Country, País Vasco, Gipuzkoa, Guipúzcoa, Bizkaia, Vizcaya, Biscay, Álava, Araba", RI: "La Rioja",
  VC: "Comunidad Valenciana, Comunitat Valenciana, Valencian Community, C. Valenciana",
};
export const CITIES = {
  AN: "Sevilla/Seville, Málaga, Granada, Córdoba, Cádiz, Almería, Huelva, Jaén, Jerez, Marbella",
  AR: "Zaragoza, Huesca, Teruel", AS: "Oviedo, Gijón", CB: "Santander", CE: "Ceuta",
  CL: "Valladolid, León, Burgos, Salamanca, Segovia, Ávila, Soria, Palencia, Zamora",
  CM: "Toledo, Albacete, Ciudad Real, Cuenca, Guadalajara",
  CN: "Las Palmas/Las Palmas de Gran Canaria, Santa Cruz de Tenerife, Tenerife, Gran Canaria",
  CT: "Barcelona, Girona/Gerona, Lleida/Lérida, Tarragona, Sabadell, Terrassa, Sant Cugat/Sant Cugat del Vallès",
  EX: "Badajoz, Cáceres, Mérida",
  GA: "A Coruña/La Coruña/Coruña, Vigo, Santiago de Compostela/Santiago, Pontevedra, Lugo, Ourense",
  IB: "Palma/Palma de Mallorca, Mallorca/Majorca, Ibiza/Eivissa, Menorca",
  MD: "Alcobendas, Las Rozas, Pozuelo/Pozuelo de Alarcón, Getafe, Tres Cantos",
  ML: "Melilla", MU: "Cartagena", NC: "Pamplona/Iruña",
  PV: "Bilbao, San Sebastián/Donostia/Donostia-San Sebastián, Vitoria/Vitoria-Gasteiz/Gasteiz",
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
  PLACES.filter(([, c, ci]) => c === code && (!city || ci === city)).map(([n]) => n);

const hasPhrase = (haystack, phrase) => ` ${haystack} `.includes(` ${phrase} `);

// The region codes a location names, by region or city, in the order of PLACES.
export function regionsOf(location) {
  const where = words(location);
  if (!where) return [];
  const found = new Set();
  for (const [name, code] of PLACES) if (name && hasPhrase(where, name)) found.add(code);
  return [...found];
}

// --- Roles ---------------------------------------------------------------------------

// Engineering that is not software: a bare "engineer" in a title with one of
// these, and none of SOFTWARE, is not a software engineer (Airbus's "Landing
// Gear Engineer" got software medians when every engineer was one).
const PHYSICAL = /\b(aerospace|aeronaut\w*|aerodynamics?|aircraft|airframe|landing gear|propulsion|avionics|flight|stress|structures?|structural|estructur\w*|mechanical|mecanic\w*|manufactur\w*|industri\w*|process|procesos|production|produccion|maintenance|mantenimiento|chemical|quimic\w*|civil|electric\w*|hvac|climatiz\w*|installation|instalacion\w*|field service|quality|calidad|materials?|materiales|thermal|piping|plant|planta|construction|construccion|obra|mining|petroleum|naval|nuclear|automotive|automocion|rail|ferroviari\w*|telecom\w*|rf|hardware|electronic\w*|optical|photonics|biomedical|clinical|energ\w*|renovables|solar|eolic\w*|subestacion\w*|alta tension|aeropuertos?)\b/;
const SOFTWARE = /\b(software|backend|frontend|front end|back end|full ?stack|web|mobile|ios|android|data|ml|machine learning|ai|cloud|devops|sre|platform|infrastructure|security|qa|test automation|automation|sdet|api|java|python|golang|go|javascript|typescript|react|node|kotlin|scala|ruby|php|net|c\+\+|c#|rust|firmware|embedded|site reliability|systems?|network|database|salesforce|sap|integration|solutions?|applications?|computer vision|llm|genai|analytics|bi|developer|deployed)\b/;

const AI_LEAD = /\b(head|director|vp|vice president|chief) (of )?(applied |agentic |generative |gen )?(ai|genai|artificial intelligence)( officer)?$|^((tech|technical|senior|applied|agentic|generative) )*(ai|genai) (team )?(lead|leader|director|manager)$|\bresponsable de (ia|inteligencia artificial)$/;
const AI_NOT_BUILT = /\b(sales|marketing|legal|governance|procurement|trainer)\b/;
// A technology in the title of someone who sells, teaches, buys, guards or
// builds the place it runs in is not the job.
const NOT_BUILDING = /\b(trainers?|training|docente|profesor\w*|clases|curso|teacher|tutor|academy|buyer|procurement|compras|alliances?|partners?|partnerships?|channel|gtm|bdm|account specialist|presales|preventa|community manager|writer|journalist|vigilantes?|guard|loss prevention|real estate|building|obra|construction|site supervisor|electric\w*|mecanic\w*|mechanical|clinical|clinic[oa]s?|biostatistic\w*|ensayos|laborator\w+|co founder|legal|abogad\w+|social media|ads)\b/;
const NOT_SOFTWARE = { test: (t) => PHYSICAL.test(t) && !SOFTWARE.test(t) };

// A posting's roles, from its title, in data.json's role vocabulary. Every
// entry that matches counts, in this order: the narrower titles come first
// ("Sales Engineer" before software-engineer). Each entry is [slug, pattern,
// unless]; patterns read words(title).
export const ROLE_TITLES = [
  ["sales-engineer", /\b(sales|solutions?|pre ?sales) engineering (manager|director|head|lead)\b/],
  ["software-engineering-manager", /\bengineering (manager|director|head)\b|\bmanager (i{1,3} )?(of )?(software |machine learning |ml |data |platform |backend |frontend |mobile |infrastructure )?engineering\b|\b(head|director|vp|vice president) (of )?(software |platform )?engineering\b|\bjefe de (desarrollo|ingenieria)\b/,
    /\b(sales|solutions?|pre ?sales|customer|field|manufacturing|process|quality) engineering\b/],
  ["data-science-manager", /\b(data science|machine learning|ml|analytics) (manager|director|head)\b|\b(head|director) of (data science|machine learning|analytics)\b/],
  // Whoever leads AI leads both the people who build it and the data scientists.
  ["software-engineering-manager", AI_LEAD, AI_NOT_BUILT],
  ["data-science-manager", AI_LEAD, AI_NOT_BUILT],
  ["technical-program-manager", /\btechnical program(me)? manager\b|\btpm\b/],
  ["program-manager", /\bprogram(me)? (manager|lead|specialist|management)\b/],
  ["project-manager", /\bproject (manager|lead|coordinator)\b|\bscrum master\b|\bdelivery (manager|lead)\b|\bjefe de proyecto|\bproject (management|specialist|officer|controller|leader)\b|\bpmo\b|\b(gestor|responsable|director) de proyecto/],
  ["product-manager", /\bproduct (manager|owner|lead)\b|\b(head|director|vp) (of )?product\b/],
  ["ux-researcher", /\b(ux|user) research/],
  ["product-designer", /\bdesigner\b|\bdisenador/, NOT_SOFTWARE],
  ["sales-engineer", /\b(sales|solutions?|pre ?sales) engineer\b|\bsolutions? consultant\b/],
  ["solution-architect", /\barchitect\b|\barquitect[oa]\b/, NOT_SOFTWARE],
  ["security-analyst", /\bsecurity (analyst|specialist|operations)\b|\bsoc analyst\b|\bcyber ?security\b|\bcyber\b|\bciberseguridad\b/, /\b(marketing|sales|account|recruit\w*)\b/],
  ["security-analyst", /\b(information|it|cloud|application|offensive|ot) security\b|\bseguridad (de la informacion|informatica|it|ot)\b|\bpentest|\bpenetration test|\bred team\b|\bgrc\b|\bvulnerabilit/,
    /\b(engineer|ingenier[oa]|marketing|sales|account|recruit\w*)\b/],
  ["data-scientist", /\bdata scien|\b(research|applied|applied ai|ai|machine learning|ml) scientist\b|\bcientific[oa] de datos\b/],
  ["data-analyst", /\b(data|bi|business intelligence|analytics|product|marketing) analyst\b|\banalista de datos\b/],
  ["business-analyst", /\bbusiness analyst\b|\banalista de negocio/],
  ["financial-analyst", /\b(financial|finance|fp a) analyst\b/],
  ["legal", /\blegal\b|\bcounsel\b|\blawyer\b|\battorney\b|\bparalegal\b|\babogad[oa]\b|\bjurist/],
  ["legal", /\bcompliance\b|\bcumplimiento normativo\b/, /\b(engineer|ingenier[oa]|sales|ventas)\b/],
  ["aerospace-engineer", /\b(aerospace|aeronautic(al)?|aerodynamics?|aircraft|airframe|landing gear|propulsion|avionics|flight physics|flight test|stress|structures|airworthiness)\b.*\b(engineer|ingenier[oa])\b|\bingenier[oa] aeronautic/],
  ["civil-engineer", /\b(civil|structural|construction) engineer\b|\bingenier[oa] (civil|de caminos)/],
  ["electrical-engineer", /\belectrical (design )?engineer\b|\bingenier[oa] electric/],
  ["mechanical-engineer", /\bmechanical (design )?engineer|\bingenier[oa] mecanic/],
  ["hardware-engineer", /\b(hardware|electronics?|asic|fpga|rf)( design| test| validation| verification)? engineer\b|\bingenier[oa] electronic/],
  ["hardware-engineer", /\b(telecom\w*|radio ?frecuencia|radiofrequency|rf|electronic\w*|electronica)\b.*\b(engineer|ingenier[oa])\b|\b(engineer|ingenier[oa])\b.*\b(telecom\w*|radio ?frecuencia|radiofrequency|rf|electronic\w*)\b/,
    /\b(software|redes|network\w*)\b/],
  ["information-technologist", /\bit (support|specialist|technician|administrator|manager|operations|service|services|analyst|consultant)\b|\bservice desk\b|\bsoporte (it|informatico|tecnico)\b|\bmicroinformatica\b|\bdata center (technician|operator|engineer)\b|\btecnico( \w+)?( de)? (sistemas|soporte|it|helpdesk|redes|microinformatica)\b|\bsys ?admin\b|\b(systems?|sap basis|database|db|network|linux|windows|openshift|salesforce|cloud) administrator\b|\badministrador\b|\bhelp ?desk\b|\btecnico (de )?(sistemas|soporte|it|helpdesk)\b/],
  ["customer-success", /\bcustomer success\b/],
  ["recruiter", /\brecruit(er|ing|ment)\b|\btalent (acquisition|partner|sourcer)\b|\bsourcer\b|\bseleccion\b/],
  ["human-resources", /\bhr\b|\bhrbp\b|\bhuman resources\b|\bpeople (partner|operations|ops|business partner|manager|specialist)\b|\brecursos humanos\b|\bpayroll\b|\btalent (management|development|organization|analytics|culture)\b|\bnominas?\b/],
  ["marketing-operations", /\bmarketing (operations|ops|automation)\b/],
  ["marketing", /\bmarketing\b|\bseo\b|\bcontent (manager|writer|strategist)\b|\bbrand (manager|designer|lead)\b|\bcommunications? (manager|lead|specialist)\b/],
  ["business-development", /\bbusiness development\b|\bpartnerships? (manager|lead|director)\b|\bbdr\b/],
  ["bizops-manager", /\b(business|biz) ?operations\b|\bbizops\b|\bstrategy (and |& )?operations\b/],
  ["accountant", /\baccount(ant|ing)\b|\bcontab\w*|\bbookkeeper\b|\bauditor\b|\baudit\b|\bauditoria\b|\btax\b|\bfiscal\b|\bcontroller\b|\bcontrolling\b|\btreasury\b|\btesoreria\b/,
    /\b(it|security|cyber|quality|calidad|clinical|document|consult\w*|sap|engineer|ingenier[oa])\b/],
  ["customer-service", /\bsupport (agent|specialist|engineer|associate|representative)\b|\bcustomer (service|care|support)\b|\btechnical support\b|\batencion al cliente\b/],
  // Catch-alls, counted only when nothing above matched.
  ["software-engineer", /\b(developer|programmer|sre|devops|tester|qa|sdet)\b|\btech(nical)? lead\b|\btest (automation|analyst|engineer|manager)\b|\bquality assurance (engineer|analyst|lead|manager)\b|\b(software|data|platform|backend|frontend|ml|machine learning|ai) engineering\b|\bdesarrollador|\bprogramador|\bingenier[oa] (de )?(software|datos|sistemas|backend|frontend|devops|cloud|qa|ia)\b/],
  ["software-engineer", /\bengineer\b|\bingenier[oa]\b|\bengineering (intern|internship|graduate|trainee)\b/, NOT_SOFTWARE],
  ["sales", /\bsales\b|\baccount (executive|manager|director)\b|\bkey account\b|\bsdr\b|\bventas\b|\bcomercial\b/],
  ["management-consultant", /\bconsult(ant|ing|or\w*)\b|\bsap\b|\bstrategy\b|\bestrategia\b/],
  ["financial-analyst", /\b(risk|credit|pricing|investment|m a|valuation|inversiones|finance|financial|financ\w*)\b/, /\bfinancial services\b/],
  ["bizops-manager", /\boperations (manager|analyst|specialist|lead|associate|coordinator)\b|\boperaciones\b/],
  ["business-analyst", /\banalyst\b|\banalista\b/, /\b(laboratorio|laboratory|lab)\b/],
  ["marketing", /\bgrowth\b|\bcomunicacion\b/],
  ["product-designer", /\b(ux|ui)\b/],
  // Technical titles that name the technology and not the job: "Kubernetes
  // Containers Specialist", "SOC L2", "DBA SQL Server", "Member of Technical Staff".
  ["hardware-engineer", /\b(fpga|asic|rtl|(design|digital|soc) verification)\b/, NOT_BUILDING],
  ["security-analyst", /\b(siem|csirt|dfir|edr|xdr|iam|pki|ciso|cyberark|malware|threat (intelligence|hunting|detection)|soc (l ?[123]|l[123]|technician|manager|lead|operator|specialist|transformation)|incident (response|handler)|respuesta ante incidentes|ciber\w+|cyber\w+|gestion de identidades|identity (and )?access|clave publica|(network|product|ai|cloud|data|platform|it|application) security|seguridad (cloud|de red(es)?|perimetral)|security (architecture|administrator|engineering))\b|\bservicio soc\b/, NOT_BUILDING],
  ["solution-architect", /\b(software|cloud|solutions?|enterprise|data|it|technical) architecture\b|\barquitectura (de )?(software|cloud|soluciones|datos|sistemas|ti|it)\b/, NOT_BUILDING],
  ["software-engineering-manager", /\b(cto|chief technology officer|chief technology and product officer)\b|\b(software|systems) development (manager|director|lead)\b|\bsoftware (team )?(manager|lead|leader|director)\b|\b(software|platform|product|backend|frontend|data|cloud|ubuntu|rust|technical|qa) engineering (lead|manager|director)\b|\bsquad lead\b/, NOT_BUILDING],
  ["information-technologist", /\b(dba|sys ?admin|servicenow|networking|vmware|unix|active directory|intune|sccm|citrix|exadata|sharepoint)\b|\b(linux|windows|microsoft 365|m365|o365|storage|mainframe|cloud|web|network|security|systems?|hybrid) (administrat\w+|admin|operator|technician)\b|\b(administracion|administrador|operador|especialista|tecnico)( superior| senior| junior)?( en| de)?( administracion de)? (sistemas|redes|networking)\b(?! (electri|mecanic|de gestion|de defensa|audiovisual))|\b(desktop|endpoint|workplace) (support|management|engineering)\b|\bdigital workplace\b|\bcloud (infrastructure|integration|operations|specialist|services)\b|\bespecialista (network|cloud)\b|\bit (director|lead|area lead|coordinator|change|infrastructure|technology|manager|intern|internship|trainee|assurance)\b|\b(head|director) of (enterprise )?it\b|\bservicios it\b|\bcareers it\b|\binternship it\b|\bpracticas it\b/, NOT_BUILDING],
  ["software-engineer", /\b(kubernetes|openshift|docker|terraform|devsecops|full ?stack|back ?end|front ?end|microservici\w+|microservices|cobol|abap|spring boot|sde|sdes|qas|big data|data ?pipeline|power platform|rpa|developers|on board sw)\b|\bmember of technical staff\b|\b(java|python|net|scala|golang|php|rust|kotlin|typescript|javascript|angular|react|android|ios|c\+\+|c#)\b|\b(calidad|ingenieria|desarrollo|development|testing) (y calidad )?(de |of )?(software|sw|mobile|apps?)\b|\bsoftware (development|testing|quality|specialist|intern|internship|trainee)\b|\bsw testing\b|\bsalesforce (developers|technical)\b|\bprogramacion (python|java|web)\b/, NOT_BUILDING],
  ["data-scientist", /\b(ai|ml|machine learning|deep learning|computer vision|nlp) (research|researcher|modeling)\b|\bmachine learning\b|\b(ia|ai) (generativa|agentica)\b|\bexpert\w* ia\b|\blider tecnico ia\b|\bdesarrollo de ia\b|\bciencia de datos\b|\bdecision intelligence\b|\bapplied ai\b/, NOT_BUILDING],
  ["data-analyst", /\b(power ?bi|business intelligence|data (analytics|modeler|modeller|governance|steward\w*|quality)|data (and )?bi|(advanced|product|people|business|web|digital) analytics|data (and )?(ai|analytics) (intern|trainee|junior)|(ai|analytics) (and )?data (intern|trainee)|gobierno del dato|calidad del dato|analisis de datos|analitica)\b/, NOT_BUILDING],
  ["information-technologist", /\b(salesforce|dynamics|odoo|business central|genesys|dynatrace|splunk)\b/, /\b(sales|presales|gtm|account|marketing|alliance|docente|profesor|trainer|administrativ[oa]|compras)\b/],
];
// Entries from the first catch-all on count only when nothing before them did.
const CATCH_FROM = ROLE_TITLES.findIndex(([slug, pattern]) => slug === "software-engineer" && /developer/.test(pattern.source));
// The roles a title can be classified as, whatever data.json holds.
export const CLASSIFIED = new Set(ROLE_TITLES.map(([slug]) => slug));
export const MAX_ROLES = 3;

// The roles a title reads as, best first, among `known` (a Set of role slugs);
// empty when none fits. A catch-all counts only when nothing narrower did.
export function titleRoles(title, known) {
  const t = words(title);
  const out = [];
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
  ["head", /\b(head|director|directora|vp|svp|evp|vice president|chief|cto|cio|ciso|cfo|coo|ceo|cmo|cpo)\b/],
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
const RANGE = `\\s*(?:\\+|plus)?\\s*(?:(?:-|to|a)\\s*${N}\\s*)?\\+?\\s*`;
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
  new RegExp(`\\bexperien(?:ce|cia)[\\s:,-]+(?:of\\s+|de\\s+)?(?:at least\\s+|minimum (?:of\\s+)?|a minimum of\\s+|minima (?:de\\s+)?|de al menos\\s+|al menos\\s+|mas de\\s+|over\\s+|more than\\s+)?${N}${RANGE}(?:years?|yrs?|anos)\\b`, "g"),
];
const count = (n) => n === undefined ? null : /^\d+$/.test(n) ? Number(n) : NUMBERS[n] ?? null;
// Above this a figure is the company's history ("over 20 years of
// experience in the market"), not what the posting asks.
const MAX_ASKED = 15;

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
      if (low === null || low > MAX_ASKED) continue;
      const max = high !== null && high > low && high <= 20 ? high : null;
      if (!best || low > best[0]) best = [low, max];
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

// Reuse the same decision for new crawls and older snapshots. A remote
// checkbox must not erase a stated attendance requirement. Keep both
// signals when they differ, including on repeated index normalization.
export function workplaceEvidence(job, description, crawling = false) {
  const days = job.conditions?.office_days;
  const attendance = days >= 5 ? "onsite" : days > 0 ? "hybrid" : null;
  // Cached indexes can already have an explicit weekly count, even when
  // a board's remote checkbox was the only mode stored at the time.
  if (attendance && job.workplace_source && job.workplace === "remote")
    return { workplace: attendance, workplace_source: "office_days",
      workplace_conflict: { source: job.workplace_source, workplace: job.workplace } };
  if (job.workplace_source) return { workplace: job.workplace, workplace_source: job.workplace_source,
    ...(job.workplace_conflict && { workplace_conflict: job.workplace_conflict }) };
  const title = titleWorkplace(job.title);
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
    .replace(/\b(?:up to|hasta)(?: un)? \d+ ?% (?:de )?(?:teletrabajo|(?:en )?remoto|remote work)\b/g, " ");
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
// is the one. Revenue ("500 M€ de ingresos"), project sizes ("500K€ y 5M€"),
// net pay, perks and bonuses ("plus 650 euros al mes") and dollars are left out.
const EUR_AMOUNT = String.raw`(\d{1,3}(?:[.,\s]\d{3})+|\d{2,3}(?:[.,]\d)?\s?k|\d{5,6}|\d{1,4}(?:[.,]\d{1,2})?)`;
const EUR_SIGN = String.raw`(?:€|eur\b|euros?\b)`;
const PAY_WORD = /\b(?:salario|salarial|salary|salaries|sueldo|retribucion|retribuzione|remuneracion|remuneration|compensation|pay|brutos?|bruts?|gross|lorda|ral|ote|banda|range|rango)\b/;
const NOT_PAY = /\b(?:ingresos|revenue|revenues|facturacion|turnover|proyectos?|projects?|presupuesto|budget|million|millones|billion|inversion|funding|ronda)\b/;
// Words just before a figure that make it something besides the pay.
const EXTRA = /\b(?:plus|bonus|bono|prima|ayuda|cheque|ticket|tickets|dietas?|incentivos?|comision(?:es)?|commission|allowance|stipend)\s*(?:de\s*)?$/;
const SPAN = String.raw`^\s*(?:(?:brutos?|bruts?|gross)\s*)?(?:\/\s*|(?:al|a la|a|per|por|each|cada|an|un|una)\s+)?`;
const PERIOD_OF = [
  ["month", new RegExp(`${SPAN}(?:mes|month|mensual(?:es)?|monthly|mensuales)\\b`)],
  ["hour", new RegExp(`${SPAN}(?:hora|hour|h)\\b|^\\s*(?:hourly)\\b`)],
  ["skip", new RegExp(`${SPAN}(?:dia|day|semana|week|daily|weekly)\\b|^\\s*(?:netos?|net|neto)\\b`)],
];
const BAND = { year: [12_000, 400_000], month: [600, 30_000], hour: [6, 300] };
// The last country named just before a figure is the one it is for.
const COUNTRY = /\b(?:spain|espana|germany|alemania|deutschland|ireland|irlanda|france|francia|italy|italia|portugal|netherlands|paises bajos|holanda|united kingdom|reino unido|uk|england|poland|polonia|sweden|suecia|belgium|belgica|switzerland|suiza|austria|denmark|norway|finland|greece|grecia|romania|czech republic|united states|usa|canada|mexico|brazil|brasil|argentina|colombia|chile|india)\b/g;
// Base plus variable: on-target earnings, or a total with bonus and stock.
const VARIABLE = /\b(?:ote|on target|total comp\w*|total remuneration|total package|retribucion total|paquete total)\b/;
const PAY_RANGE = new RegExp(String.raw`(?:${EUR_SIGN}\s?)?${EUR_AMOUNT}\s?(${EUR_SIGN})?\s*(?:-|–|—|to|a|y|hasta|and)\s*(?:${EUR_SIGN}\s?)?${EUR_AMOUNT}\s?(${EUR_SIGN})?`, "gi");
const PAY_ONE = new RegExp(String.raw`(${EUR_SIGN}\s?)${EUR_AMOUNT}|${EUR_AMOUNT}\s?(${EUR_SIGN})`, "gi");
function euros(raw) {
  const t = raw.toLowerCase().replace(/\s/g, "");
  if (t.endsWith("k")) return Math.round(Number(t.slice(0, -1).replace(",", ".")) * 1000);
  // "12,50" is cents; "1.500" and "35,000" are thousands.
  if (/^\d+[.,]\d{1,2}$/.test(t)) return Number(t.replace(",", "."));
  return Number(t.replace(/[.,]/g, ""));
}
export function payAsked(text) {
  const t = String(text ?? "").replace(/\s+/g, " ");
  if (!t) return null;
  const found = new Map();
  const take = (match, min, max, signed) => {
    if (!signed) return;
    const before = norm(t.slice(Math.max(0, match.index - 120), match.index));
    const after = t.slice(match.index + match[0].length, match.index + match[0].length + 60);
    const next = norm(after);
    const near = `${before} ${norm(after.slice(0, 40))}`;
    if (!PAY_WORD.test(near) || NOT_PAY.test(near) || EXTRA.test(before) || /^\s*(?:m|mm|mil|millones|bn)\b/i.test(after)) return;
    const period = PERIOD_OF.find(([, pattern]) => pattern.test(next))?.[0] ?? "year";
    if (period === "skip") return;
    const [floor, ceiling] = BAND[period];
    if (!(min >= floor && max <= ceiling && min <= max)) return;
    const country = [...before.slice(-90).matchAll(COUNTRY)].pop()?.[0];
    if (country && country !== "spain" && country !== "espana") return;
    // After the figure only "OTE" itself: a total named there is the next figure's.
    const variable = /\b(?:ote|on target)\b/.test(norm(after.slice(0, 30))) || VARIABLE.test(before.slice(-60));
    // "up to 75K€" is a ceiling, "desde 30.000€" a floor.
    const bound = min === max ? (/\b(?:up to|hasta|maximo|max|max of)$/.test(before) ? "max"
      : /\b(?:from|desde|a partir de|starting at|min|minimo)$/.test(before) ? "min" : null) : null;
    const low = bound === "max" ? null : min, high = bound === "min" ? null : max;
    const key = `${low}-${high}-${period}`;
    found.set(key, { min: low, max: high, period, variable, spain: Boolean(country) || Boolean(found.get(key)?.spain) });
  };
  const ranges = [];
  for (const m of t.matchAll(PAY_RANGE)) {
    const signed = /€|eur/i.test(m[0]);
    ranges.push([m.index, m.index + m[0].length]);
    take(m, euros(m[1]), euros(m[3]), signed);
  }
  for (const m of t.matchAll(PAY_ONE)) {
    if (ranges.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const value = euros(m[2] ?? m[3]);
    take(m, value, value, true);
  }
  let all = [...found.values()];
  if (all.some((f) => f.spain)) all = all.filter((f) => f.spain);
  // A yearly figure beside its monthly split ("21.000€ anuales, 1.500€ al mes en 14 pagas") is the yearly one.
  const yearly = all.filter((f) => f.period === "year");
  const base = yearly.filter((f) => !f.variable);
  const picked = all.length === 1 ? all : yearly.length === 1 ? yearly : base.length === 1 ? base : [];
  if (picked.length !== 1) return null;
  const [{ min, max, period, variable }] = picked;
  return { min, max, currency: "EUR", period, source: "description", ...(variable ? { variable_included: true } : {}) };
}

// --- Technical postings ----------------------------------------------------------------

// The index lists technical postings only (maintainer's call). These roles
// always are; the ones in MIXED when the title names a technology or the text
// asks for a stack: an SAP consultant is, a strategy consultant is not.
export const TECHNICAL = new Set(["software-engineer", "software-engineering-manager", "data-scientist", "data-science-manager",
  "data-analyst", "solution-architect", "security-analyst", "information-technologist", "hardware-engineer",
  "technical-program-manager", "sales-engineer", "product-manager", "product-designer", "ux-researcher",
  "aerospace-engineer", "mechanical-engineer", "electrical-engineer", "civil-engineer"]);
export const MIXED = new Set(["management-consultant", "business-analyst", "project-manager", "program-manager", "customer-service"]);
const TECH_TITLE = /\b(it|ti|software|sw|cloud|data|datos|dato|database|sap|abap|salesforce|dynamics|servicenow|oracle|odoo|erp|crm|plm|devops|cyber\w*|ciber\w*|ai|ia|genai|llm|machine learning|bi|power ?bi|tableau|celonis|cobol|java|python|pyspark|net|web|api|apis|kubernetes|network\w*|redes|sistemas|systems|platform|plataforma|automation|automatizacion|technology|technologies|tecnologia|tecnologias|tech|technical|informatic\w*|aplicaciones|applications?|funcional(es)?|scrum|agile|qa|appian|pega|low code|pki|lims|desarrollo seguro|support engineer|testing|blockchain|robotics|information security|digital transformation|microsoft|azure|aws|gcp)\b/;
const STACK = new Set(["python", "java", "kotlin", "scala", "javascript", "typescript", "golang", "rust", "cpp", "csharp", "dotnet",
  "php", "ruby", "swift", "bash", "sql", "nosql", "postgresql", "mysql", "mongodb", "redis", "elasticsearch", "kafka", "spark",
  "airflow", "dbt", "snowflake", "databricks", "etl", "data-warehouse", "aws", "azure", "gcp", "kubernetes", "docker", "terraform",
  "ansible", "linux", "ci-cd", "devops", "sre", "observability", "microservices", "distributed-systems", "react", "angular", "vue",
  "nodejs", "spring", "django", "machine-learning", "mlops", "networking", "servicenow", "abap", "cobol", "embedded", "pentesting"]);
const OTHER_DESIGN = /\b(interior|interiores|fashion|moda|graphic|grafic[oa]|instructional|textile|jewell?ery|floral|packaging|store|retail space|cableado)\b/;
/** Whether the index lists a posting with this title and keywords. */
export function technical(title, keywords = []) {
  const roles = titleRoles(title, CLASSIFIED);
  if (roles[0] === "product-designer" && OTHER_DESIGN.test(words(title))) return false;
  if (roles.some((r) => TECHNICAL.has(r))) return true;
  if (roles.length && !roles.some((r) => MIXED.has(r))) return false;
  const t = words(title);
  if (NOT_BUILDING.test(t) || /\b(customer (service|care)|atencion al cliente)\b/.test(t)) return false;
  const stack = keywords.filter((k) => STACK.has(k)).length;
  return roles.length ? TECH_TITLE.test(t) || stack >= 3 : TECH_TITLE.test(t) && stack >= 2;
}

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
export function classify(job, description, known) {
  const years = yearsAsked(description);
  return { roles: titleRoles(job.title, known), seniority: seniorityOf(job.title) ?? levelOfYears(years),
           years, regions: regionsOf(job.location),
           ...workplaceEvidence(job, description, true),
           keywords: keywordsOf(job.title, description) };
}

/** An index's technical postings, with the roles their titles read as now:
 * for one built before a rule changed. */
export const technicalJobs = (jobs, known) => jobs
  .map((job) => job.roles?.length ? job : { ...job, roles: titleRoles(job.title, known) })
  .filter((job) => technical(job.title, job.keywords));
