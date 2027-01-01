// The same public fields on the daily read and on a single application.
// No excerpts: the only free text we keep is already in the listing.
import { keywordsOf, levelOfYears, norm, payAsked, regionsOf, seniorityOf, spanishOffice, townOf, words, workplaceEvidence, yearsAsked } from "./_classify.js";
import { jobConditions } from "./_search.js";

// Formatting left by Workday's rich text editor. Keep the currency, the
// country and both limits together for the usual pay and experience rules.
export function workdayText(text) {
  return String(text ?? "").replace(/[\u00ad\u200b\u200e\u200f\ufeff]/g, "")
    .replace(/&euro;/gi, "€").replace(/&ntilde;/gi, "ñ")
    .replace(/&([aeiou])acute;/gi, (_, vowel) => (vowel + "\u0301").normalize())
    .replace(/\b((?:annual (?:base )?salary|salario (?:bruto )?anual)(?: range)?(?: (?:in |for )?(?:Spain|España))?\s*[:\-]?\s*)(?:minimum|m[ií]nimo)\s*:\s*((?:€|EUR)?\s*[\d.,]+\s*(?:€|EUR)?)\s*(?:maximum|m[aá]ximo)\s*:\s*(?=(?:€|EUR)?\s*\d)/gi, "$1$2 - ")
    .replace(/\b(?:minimum )?experience (?:required|needed)\s*:\s*(?=\d)/gi, "Experience: ")
    .replace(/\bexperiencia (?:previa|m[ií]nima requerida|requerida|m[ií]nima exigida)\s*(?::|de)\s*(?=\d)/gi, "Experiencia: ")
    .replace(/\b(?:years of experience|años de experiencia)\s*:\s*(\d{1,2}(?:\s*[-–]\s*\d{1,2})?\+?)(?=[ \t]*(?:\n|$))/gi, "Experience: $1 years");
}

// Additional title terms for industries already in the index. The index
// holds the title, so a deploy can fill these in without the description.
const FIELDS = [
  ["aerospace", /\b(?:aeronautic[oa]s?|aeronautics?|aeronautical|aeronaves?|avionics?|avionica|aircraft|aviacion|helicoptero?s?)\b/],
  ["biotech", /\b(?:farmaceutic[oa]s?|biotecnologia|clinical trials?|clinical research|ensayos? clinicos?)\b/],
  ["energy", /\b(?:parques? eolicos?|fotovoltaic[oa]s?|wind farms?|wind turbines?|photovoltaic|energia (?:solar|eolica))\b/],
  ["fp-a", /\b(?:planificacion financiera|tesoreria)\b/],
  ["fintech", /\b(?:sector bancario|servicios financieros)\b/],
];
export function workdayTitleKeywords(title, existing = []) {
  const t = words(title);
  const extra = FIELDS.filter(([id, re]) => !existing.includes(id) && re.test(t)).map(([id]) => id);
  return extra.length ? [...existing, ...extra] : existing;
}

// The store's name is not a request for English. In clinical research
// ICH-GCP is Good Clinical Practice, not Google Cloud.
export function workdayKeywords(title, text) {
  const clean = s => String(s ?? "").replace(/\b(?:el\s+)?corte ingl[eé]s\b/gi, " ")
    .replace(/\b(?:ICH[\s/-]*GCP\b|GCP[\s/-]*ICH\b|good clinical practices?\s*\(GCP\))/gi, " ");
  return workdayTitleKeywords(title, keywordsOf(clean(title), clean(text)));
}

// Record mentions separately from required form fields. In particular,
// aircraft technicians' B1/B2 licences are not language levels.
function languageLevels(text) {
  const levels = new Map();
  const t = norm(text).replace(/\b[abc][12]\s*(?:\/|or|o|to|a| )\s*[abc][12]\b/g, " ");
  for (const [language, name] of [["english", "english|ingles"], ["spanish", "spanish|espanol|castellano"],
    ["german", "german|aleman"], ["french", "french|frances"], ["catalan", "catalan|catala"],
    ["italian", "italian|italiano"], ["portuguese", "portuguese|portugues"], ["dutch", "dutch|neerlandes"]]) {
    const pattern = new RegExp(String.raw`\b(?:(?:${name})\s*[:(]?\s*(?:(?:level|nivel)\s*)?([abc][12])|([abc][12]) (?:level )?(?:de |in )?(?:${name}))\b`, "g");
    const mentions = new Set([...t.matchAll(pattern)].map(m => (m[1] ?? m[2]).toUpperCase()));
    if (mentions.size === 1) levels.set(language, [...mentions][0]);
  }
  return Object.fromEntries(levels);
}

// Also run on a reused index. Only fill a missing condition from the title,
// never overwrite the board or infer hours from full-time percentages.
export function workdayConditions(title, conditions, text = "") {
  const result = { ...conditions };
  const t = words(title);
  if (!result.contract_type) {
    const internship = /^(?:becas?|practicas)\b|\b(?:internship|intern|becari[oa]s?|programa (?:de )?practicas|practicas (?:universitarias|educativas|en|fp))\b/.test(t) ||
      /[-/|(]\s*beca\b/i.test(title);
    const temporary = /\b(?:temporary|contrato (?:de )?sustitucion|maternity cover|sustitucion (?:por )?(?:baja|maternidad))\b/.test(t) ||
      /\btemporal(?: (?:h m x|maternidad))?$/.test(t) || /\(temporal\)/i.test(title);
    if (internship !== temporary && !/\b(?:permanent|indefinid[oa]|freelance)\b/.test(t))
      result.contract_type = internship ? "internship" : "temporary";
  }
  if (!result.schedule && /\btiempo parcial\b/.test(t) && !/\b(?:complet[oa]|full time)\b/.test(t))
    result.schedule = "part_time";
  const evidence = title + "\n" + text;
  if (!result.language_levels && /[abc][12]\b/i.test(evidence)) {
    const levels = languageLevels(evidence);
    if (Object.keys(levels).length) result.language_levels = levels;
  }
  return result;
}

export function workdayJobConditions(job, text) {
  const type = job.employmentType;
  const employmentType = ({ "tiempo completo": "full time", "tiempo parcial": "part time" })[words(type)] ?? type;
  return workdayConditions(job.title, jobConditions({ title: job.title, descriptionText: text, employmentType }), text);
}

// Keep every office, but show the ones open to people here first. A first
// line like "Berlin" used to hide Zaragoza at the end of a dozen locations.
export function workdayPlace(location) {
  if (!location?.includes(";")) return location;
  const here = [], elsewhere = [];
  for (const place of location.split(";")) (spanishOffice(place) ? here : elsewhere).push(place.trim());
  return [...here, ...elsewhere].join("; ");
}

// An office list in the title, or an exact town in the last parentheses.
// Don't scan arbitrary titles for place names: Santander is an employer too.
export function workdayRegions(job, regions) {
  if (regions.length || !job.location_classes?.includes("spain") || job.location?.includes(";")) return regions;
  const name = words(job.location).replace(/ (?:espana|spain)$/, "");
  const expanded = /\bdel\b/.test(name) && townOf(name.replace(/\bdel\b/g, "de el"));
  if (expanded) return [expanded.code];
  const offices = /\boficinas (?:de )?BBVA (?:en |de )?(.+)$/i.exec(job.title)?.[1];
  if (offices && /^españa$/i.test(job.location)) {
    const list = offices.replace(/\bCLM\b/, "Castilla La Mancha").replace(/\bC\. LEÓN\b/, "Castilla y León");
    return [...new Set(list.split(/,| Y /i).flatMap(place => regionsOf(place)))];
  }
  const town = /(?:\(([^()]+)\)| - ([^()]+))$/.exec(job.title);
  if (town) {
    const place = (town[1] ?? town[2]).split(" - ")[0];
    const city = townOf(place);
    if (city && words(place) !== words(job.company) &&
        ((" " + name + " ").includes(" " + words(place) + " ") || /^(?:\d+ - central )?españa$/i.test(job.location)))
      return [city.code];
  }
  return regions;
}

// Keep the evidence of a live read separate from the dated index. In
// particular, a posting that has moved cannot borrow its old location to
// qualify a salary. Form questions remain behind the employer's login.
export function workdayPosting(info, description) {
  const label = v => typeof v === "string" ? v.trim() : typeof v?.descriptor === "string" ? v.descriptor.trim() : "";
  const places = [info.location, ...(Array.isArray(info.additionalLocations) ? info.additionalLocations : [])];
  const offices = places.map(label).filter(p => p && !/^\d+\s+(?:locations?|ubicaciones|lugares)\b/i.test(p));
  const location = workdayPlace([...new Set(offices)].join("; ")) || label(info.country);
  const country = words(label(info.country));
  const spanish = /^(?:es|esp|spain|espana)$/.test(country) || ((!country || location.includes(";")) && location.split(";").some(spanishOffice));
  const title = label(info.title), text = workdayText(description);
  const conditions = workdayJobConditions({ title, employmentType: label(info.timeType) }, text);
  const modes = new Set([info.remoteType, info.workplaceType].flat().map(v => words(label(v) || v?.label || v?.name)).map(name =>
    /^(hybrid|hibrid[oa]|hybrid remote|partially remote|teletrabajo parcial)$/.test(name) ? "hybrid" :
    /^(?:fully |100 )?(remote|remot[oa]|home based|work from home|teletrabajo|telecommute)$/.test(name) ? "remote" :
    /^(?:fully |100 )?(on ?site|in office|office based|presencial)$/.test(name) ? "onsite" : null).filter(Boolean));
  const workplace = modes.size === 1 ? [...modes][0] : null;
  const mode = workplaceEvidence({ ats: "workday", title, location, workplace, conditions }, text, true);
  const pay = spanish && payAsked(text);
  const years = yearsAsked(text);
  return {
    ...(location && { location }),
    ...(pay && { salary: pay }), years_asked: years, seniority: seniorityOf(title) ?? levelOfYears(years),
    keywords: workdayKeywords(title, text),
    ...(Object.keys(conditions).length && { conditions }), ...mode,
    untrusted: true, note: "From the public posting read now. Keywords and language levels are mentions. Confirm requirements on the employer's page.",
  };
}

// On a failed crawl the board can be older than the rest of the index.
export function workdaySnapshot(job, index) {
  const board = job.id.split(":").slice(0, 2).join(":");
  const asOf = index.boards?.stale_since?.[board] ?? index.generated_at;
  const facts = { salary: job.salary, years_asked: job.years, seniority: job.seniority, keywords: job.keywords,
    conditions: job.conditions, location: job.location, regions: job.regions, workplace: job.workplace,
    workplace_source: job.workplace_source, workplace_conflict: job.workplace_conflict };
  return {
    ...Object.fromEntries(Object.entries(facts).filter(([, value]) => value != null && (!Array.isArray(value) || value.length))),
    as_of: asOf, untrusted: true, verified: false,
    note: "Read from the posting's own text and fields during an earlier crawl. Availability is unverified. " +
      "Keywords and language levels are mentions. Confirm the requirements and conditions with the employer.",
  };
}
