// A plain HTML form read as fields, for the readers in api/_forms.js whose
// boards serve their application form in the posting's page. `K` is what
// they pass of their own: { htmlText, decode, question }.

const FIELD_SKIP = /^(hidden|submit|button|image|reset|password|search)$/i;
const INPUT_TYPES = { email: "email", tel: "phone", date: "date", file: "file", checkbox: "checkbox", number: "number", url: "url", radio: "select" };
const PLACEHOLDER = /^(-+|escoge|elige|selecciona|seleccione|choose|select)\b/i;
const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag); return m ? (m[2] ?? m[3]) : null; };
const has = (tag, name) => new RegExp(`\\s${name}(?=[\\s=/>]|$)`, "i").test(tag);

/** The `<form>` holding `marker` (a regex), or null. */
export function formAround(html, marker) {
  const at = html.search(marker);
  if (at < 0) return null;
  const begin = html.lastIndexOf("<form", at), end = html.indexOf("</form>", at);
  return begin < 0 ? null : html.slice(begin, end < 0 ? undefined : end + 7);
}

/**
 * A plain HTML form's fields, in order: [key, label, required, type, options, extra].
 * The label is the <label for>, the <label> around the field, the last <label>
 * without for= since the previous field, the placeholder, or the name. Required:
 * the attribute, aria-required, `requiredClass` (TalentForJobs' "obl"), or a
 * trailing asterisk in the label, the placeholder or a select's first option.
 * A field with neither name nor id is left out, or with `unnamed` keyed by its label (Sapira's).
 */
export function formFields(K, form, { requiredClass = null, unnamed = false } = {}) {
  const text = (html) => K.htmlText(String(html ?? "").replace(/<(input|select|textarea)\b[\s\S]*?(<\/\1>|>)/gi, " "));
  const forLabels = new Map();
  for (const m of form.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/gi)) {
    const id = attr(`<label${m[1]}>`, "for");
    if (id && !forLabels.has(id)) forLabels.set(id, text(m[2]));
  }
  const visible = new Set([...form.matchAll(/<(input|select|textarea)\b[^>]*>/gi)]
    .filter((m) => !FIELD_SKIP.test(m[1].toLowerCase() === "input" ? attr(m[0], "type") ?? "text" : m[1])).map((m) => attr(m[0], "id")).filter(Boolean));
  const out = new Map();
  let last = 0;
  for (const m of form.matchAll(/<(input|select|textarea)\b[^>]*>/gi)) {
    const tag = m[0], kind = m[1].toLowerCase();
    const gap = form.slice(last, m.index);
    last = m.index + tag.length;
    const inputType = kind === "input" ? (attr(tag, "type") ?? "text").toLowerCase() : kind;
    if (FIELD_SKIP.test(inputType)) continue;
    const id = attr(tag, "id");
    let key = (attr(tag, "name") ?? id ?? "").replace(/\[\]$/, "");
    if (!key && !unnamed) continue;
    let options = [], required = has(tag, "required") || attr(tag, "aria-required") === "true" ||
      Boolean(requiredClass && (attr(tag, "class") ?? "").split(/\s+/).includes(requiredClass));
    if (kind === "select") {
      const body = form.slice(last, form.indexOf("</select>", last));
      const opts = [...body.matchAll(/<option\b([^>]*)>([\s\S]*?)(?=<option\b|$)/gi)].map((o) => ({ value: attr(`<o${o[1]}>`, "value"), label: text(o[2]) }));
      if (opts[0] && (opts[0].value === "" || PLACEHOLDER.test(opts[0].label))) required ||= /\*\s*$/.test(opts.shift().label);
      options = opts.map((o) => o.label).filter((l) => l && !/^-+$/.test(l));
      if (!options.length) continue;
    }
    // A label around the field: the nearest <label> still open before it.
    const open = form.lastIndexOf("<label", m.index), closed = form.lastIndexOf("</label>", m.index);
    const around = open > closed ? text(form.slice(form.indexOf(">", open) + 1, form.indexOf("</label>", m.index))) : "";
    // A label in the gap that names no visible field: TalentForJobs' areas label points at a hidden input.
    const before = [...gap.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/gi)].filter((l) => !visible.has(attr(`<l${l[1]}>`, "for")))
      .map((l) => text(l[2])).pop();
    const placeholder = K.decode(attr(tag, "placeholder") ?? "");
    let label = (id && forLabels.get(id)) || around || before || placeholder || attr(tag, "aria-label") || key.replace(/[-_]+/g, " ");
    if (/\*\s*:?\s*$/.test(label) || /\*\s*$/.test(placeholder)) required = true;
    label = label.replace(/\s*\*?\s*:?\s*\*?\s*$/, "").trim() || key;
    key ||= label.toLowerCase().replace(/[^\p{L}\d]+/gu, "_").replace(/^_|_$/g, "");
    if (!key) continue;
    const type = kind === "textarea" ? "textarea" : kind === "select" ? (has(tag, "multiple") ? "multiselect" : "select") : INPUT_TYPES[inputType] ?? "text";
    const prev = out.get(key);
    if (prev && (type === "select" || type === "checkbox")) {      // a radio group, or a checkbox group sent as name[]
      const choice = inputType === "radio" || type === "checkbox" ? (around || attr(tag, "value") || "") : "";
      if (choice) prev[4].push(choice);
      if (type === "checkbox") prev[3] = "multiselect";
      prev[2] ||= required;
      continue;
    }
    if (prev) continue;
    if (inputType === "radio") { options = [around || attr(tag, "value") || ""].filter(Boolean); label = before || placeholder || key; }
    const max = Number(attr(tag, "maxlength"));
    out.set(key, [key, label, required, type, options, Number.isInteger(max) && max > 0 && type !== "file" ? { max_length: max } : {}]);
  }
  return [...out.values()];
}

// A field read from a form, as a question: consents and e-mailed codes are the person's.
export function asQuestion(K, [key, label, required, type, options = [], extra = {}]) {
  const q = K.question(key, label, required, type, options, "application", extra);
  if (type === "checkbox" && q.category === "consent") return { ...q, type: "consent" };
  if (/verification|verificaci|one-time|c[oó]digo de/i.test(`${key} ${label}`)) return { ...q, who: "person", category: "email-code" };
  return q;
}
