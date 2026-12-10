// /es/empresas/<slug>/ and /en/companies/<slug>/ when no page is there (the
// rewrites in vercel.json, which run after the files): a company under
// company_pages.py's minimum of postings, one that left the index, or an
// address of the company pages the site had until 2026-11. Sent to the home
// page, as all of them were while there were no company pages. A redirect in
// vercel.json would run before the files and take the pages that exist too.
export default {
  fetch(request) {
    const lang = new URL(request.url).searchParams.get("lang") === "en" ? "en" : "es";
    return new Response(null, { status: 302, headers: { Location: `/${lang}/` } });
  },
};
