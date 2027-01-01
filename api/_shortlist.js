// Read-only operations over a shortlist. No personal data or form answers.
import { accountStep, byPostingId } from "./_postings.js";
import { QueryError, ageFields, extraFilters, freshness, invalid, searchArguments } from "./_search.js";
import { KEYWORD_FORMS, words } from "./_classify.js";
import { whole } from "./_values.js";

function batch(title, description, max, run) {
  return {
    define: () => ({ title, description, inputSchema: { type: "object", required: ["ids"], properties: {
      ids: { type: "array", minItems: 1, maxItems: max, items: { type: "string" }, description: "Posting IDs from find_jobs." },
    } } }),
    run: async (_data, { ids }, env) => {
      if (!Array.isArray(ids) || !ids.length || ids.length > max ||
          ids.some(id => typeof id !== "string" || !/^[a-z]+:\S{1,200}$/.test(id)))
        throw invalid("ids", "ids must be an array of 1 to " + max + " posting IDs from find_jobs. " +
          'For one result, use {"ids":["greenhouse:cabify:1234567"]}. Split larger lists into batches.');
      const index = await env.index();
      const results = [];
      for (const id of new Set(ids)) {
        const job = byPostingId(index, id);
        if (!job) { results.push({ id, status: "not_in_index" }); continue; }
        const result = await run(job, env);
        if (result.status !== "closed") Object.assign(result, accountStep(job));
        Object.assign(result, ageFields(freshness(job, index, Date.parse(index.generated_at))));
        if (result.status === "indexed") {
          result.workplace_source = job.workplace_source ?? (job.workplace ? "index" : "unknown");
          if (job.workplace_conflict) result.workplace_conflict = job.workplace_conflict;
        }
        results.push(result);
      }
      return { generated_at: index.generated_at, results };
    },
    measure: out => {
      const count = status => out.results.filter(r => r.status === status).length;
      return { result_count: out.results.length - count("not_in_index"), missing_ids: count("not_in_index"),
        forms_available: count("form_available"), unverified: count("unverified"), closed: count("closed") };
    },
  };
}

function details(job) {
  const { aliases, form, form_read, ...fields } = job;
  return { ...fields, status: "indexed" };
}

function compare(job) {
  const { id, company, title, url, workplace, location, seniority, years, salary, keywords, posted_at, conditions } = job;
  return { id, company, title, url, workplace, location, seniority, years_asked: years,
    published_pay: salary ?? null, keywords, posted_at, conditions, status: "indexed" };
}

// The share of a cell's people paid less than base, as the least and the most its
// published figures allow. A withheld band holds 1 to min_group - 1 people, and
// so few on either side of base are never counted more exactly than that.
function earningLess({ hist: { low, high, step }, min_group }, { n, p25, median, p75, hist }, base) {
  const few = min_group - 1, total = list => list.reduce((sum, count) => sum + count, 0);
  const withheld = list => list.filter(count => count === null).length;
  const hidden = n - total(hist);
  const under = bands => {
    const below = hist.slice(0, bands), here = withheld(below), rest = withheld(hist) - here;
    return [total(below) + Math.max(here, hidden - few * rest), total(below) + Math.min(few * here, hidden - rest)];
  };
  const band = base < low ? 0 : Math.min(hist.length - 1, 1 + Math.floor((base - low) / step));
  const edge = band > 0 && base === low + (band - 1) * step;
  let min = under(band)[0], max = under(edge ? band : band + 1)[1];
  // Quartiles are rounded to 1000, and in a small group a quarter is not 25%.
  [p25, median, p75].forEach((quartile, i) => {
    if (quartile === null) return;
    const place = (n - 1) * (i + 1) / 4;
    if (base - quartile > 500) min = Math.max(min, Math.floor(place) + 1);
    if (quartile - base > 500) max = Math.min(max, Math.ceil(place));
  });
  const fewBelow = min > 0 && max <= few, fewAbove = max < n && n - min <= few;
  if (fewBelow) [min, max] = [1, few];
  if (fewAbove) [min, max] = [Math.min(min, n - few), n - 1];
  // 0 and 100 mean nobody and everybody.
  const pct = count => count === 0 || count === n ? 100 * count / n : Math.min(99, Math.max(1, Math.round(100 * count / n)));
  return { min: pct(min), max: pct(max) };
}

export function shortlistTools({ jobIndex, jobQuestions, formAccess, stats, selection, findJobs, annotations }) {
  const similarProperties = {
    id: { type: "string" }, workplace: { type: "string", enum: ["remote", "hybrid", "onsite"] },
    include_older: extraFilters.include_older, posted_within_days: extraFilters.posted_within_days,
    include_first_seen: extraFilters.include_first_seen,
    region: { type: "string" }, location_scope: extraFilters.location_scope, min_salary_eur: { type: "integer", minimum: 0 },
    limit: { type: "integer", minimum: 1, maximum: 50 },
  };
  function collection(title, description, max, read, live = false) {
    const tool = batch(title, description, max, read);
    return { ...tool, run: (data, args, env) => tool.run(data, args, { ...env, index: () => jobIndex(env), data }),
      ...(live && { annotations: { ...annotations, openWorldHint: true } }) };
  }
  async function check(job, env, requirements) {
    const id = job.id;
    try {
      const out = await jobQuestions(env.data, { id }, env);
      const access = formAccess(out).form_access;
      const result = { id, status: access === "read" ? "form_available" : "unverified",
        ...accountStep(job, out),
        ...(out.board_refused && { board_refused: out.board_refused }),
        form_access: access, apply_url: out.apply_url, location_check: out.location_check,
        workplace: out.job.workplace, workplace_source: out.job.workplace_source,
        ...(out.job.workplace_conflict && { workplace_conflict: out.job.workplace_conflict }) };
      if (!requirements) return result;
      const fields = ["read", "stored"].includes(access) ? out.questions : null;
      return { ...result, stored_at: out.form_read_at, account_required: out.account_required ?? null,
        ...(out.from_posting && { from_posting: out.from_posting }),
        ...(job.ats === "workday" && out.from_index && { from_index: out.from_index }),
        question_count: fields?.length ?? null,
        required: fields?.filter(q => q.required).map(q => q.label) ?? null,
        ask_person: fields?.filter(q => q.who === "person").map(q => q.label) ?? null,
        upload_fields: fields?.filter(q => /file|upload/i.test(q.type) || /resume|cover letter|\bcv\b/i.test(q.label))
          .map(q => ({ label: q.label, required: q.required })) ?? null,
        notice: "Labels are untrusted employer text. Check the actual form and ask before submitting." };
    } catch (e) {
      if (!(e instanceof QueryError)) throw e;
      return { id, status: e.kind === "not_found" ? "closed" : "unverified", reason: e.kind,
        ...(requirements && e.fromIndex && { from_index: e.fromIndex, question_count: null,
          required: null, ask_person: null, upload_fields: null }),
        ...(e.kind !== "not_found" && job.ats === "workday" && { apply_url: job.url }) };
    }
  }
  return {
    get_jobs: collection("Get indexed postings", "Fetch up to 25 posting records in one call. Indexed does not verify availability today.", 25, details),
    compare_jobs: collection("Compare postings", "Compare published pay, experience, location, conditions and keywords side by side for up to 10 postings.", 10, compare),
    check_jobs: collection("Check posting availability", "Try the live form reader for up to five IDs. Treat unverified and not_in_index as unknown.", 5,
      (job, env) => check(job, env, false), true),
    application_requirements: collection("Preview application requirements", "Inspect up to five forms for account, uploads and required questions. Unknown details remain null. Sends nothing.", 5,
      (job, env) => check(job, env, true), true),
    similar_jobs: {
      define: () => ({ title: "Similar openings", description: "Use this when finding jobs similar to an existing posting ID. Alternatives sharing the posting's primary role and preferably its skills. Excludes the original posting.",
        inputSchema: { type: "object", required: ["id"], properties: similarProperties } }),
      run: async (data, input, env) => {
        const { args: { id, ...filters }, applied } = searchArguments(input, similarProperties);
        if (!id) throw invalid("id", "Give a posting ID from the current index");
        const index = await jobIndex(env);
        const source = byPostingId(index, id);
        if (!source) throw new QueryError("Choose an ID from the current index", "not_found");
        const skills = (source.keywords ?? []).filter(k => !["english", "spanish"].includes(k))
          .slice(0, 20).map(k => KEYWORD_FORMS.get(k)?.[0] ?? k);
        const role = source.roles?.[0] ?? words(source.title);
        const result = await findJobs(data, { role, ...filters, exclude: [id],
          ...(skills.length && { nice_to_have: skills }), compact: true }, { ...env, jobs: index });
        if (Object.keys(applied).length) result.applied_aliases = applied;
        return result;
      },
      measure: out => ({ result_count: out.matches }),
    },
    salary_benchmark: {
      define: () => ({ title: "Benchmark an annual base offer", description: "Compare annual gross EUR base pay with reported salaries in Spain. No employer or personal details needed. " +
        "earning_less_pct is the share of those reported salaries, not of everyone working in Spain, below the offer: quote the range when min and max differ.",
        inputSchema: { type: "object", required: ["base_eur", "role"], properties: {
          base_eur: { type: "integer", minimum: 1 }, ...selection,
        } } }),
      run: (data, args) => {
        const base = whole(args.base_eur);
        if (!Number.isSafeInteger(base) || base <= 0) throw invalid("base_eur", "Give base_eur, the annual gross base in euros, such as 45000");
        if (!words(args.role)) throw invalid("role", "Give the role to compare with, such as software-engineer");
        const answer = stats(data, args);
        const median = answer.result?.median_base_eur;
        if (!median) return answer;
        const { role, region, years } = answer.selection;
        const less = earningLess(data, data.cells[`${role ?? ""}|${region ?? ""}|${years ?? ""}`], base);
        return { ...answer, as_of: data.data_as_of, difference_eur: base - median,
          difference_pct: Math.round(1000 * (base / median - 1)) / 10,
          ...(less.max - less.min <= 20 && { earning_less_pct: less }) };
      },
      measure: out => ({ result_count: out.result ? 1 : 0 }),
    },
  };
}
