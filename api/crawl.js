// Starts the day's crawl. GitHub creates its own scheduled runs hours late, or
// not at all, so Vercel's scheduler calls this function (vercel.json,
// `schedules`) and it starts deploy.yml through GitHub's API, which runs at
// once. The schedule trigger leaves the function without a URL: only the
// scheduler can call it.
//
// Needs GITHUB_DISPATCH_TOKEN on the deployment: a fine-grained token for this
// repository alone, with Actions read and write. Without it, or when GitHub
// refuses, the run fails and shows among the runtime errors, and deploy.yml's
// own schedule still crawls later in the day.
//
// The scheduler's call is a POST with CloudEvents headers, answered with 200.
// @vercel/schedules would read them, at the price of 25 packages; nothing
// here uses what they say.
const SCHEDULED = "com.vercel.schedule.v1beta";
const WORKFLOW = "https://api.github.com/repos/pugarte7/spanish-top-tech-companies/actions/workflows/deploy.yml/dispatches";
const TRIES = 3;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Starts deploy.yml on main with no inputs, which is a crawl. A second start
 *  the same hour crawls nothing: deploy.yml reuses an index that fresh. */
export async function dispatch(env = process.env, send = fetch, wait = pause) {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token) throw new Error("GITHUB_DISPATCH_TOKEN is not set");
  let failure;
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    if (attempt > 1) await wait(5000 * (attempt - 1));
    try {
      const r = await send(WORKFLOW, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "User-Agent": "spanish-top-tech-companies",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({ ref: "main" }),
        signal: AbortSignal.timeout(10_000),
      });
      if (r.ok) return attempt;
      failure = new Error(`GitHub answered ${r.status}`);
      if (r.status < 500) break;  // a refused token does not get better
    } catch (e) {
      failure = e;
    }
  }
  throw failure;
}

export async function POST(request) {
  if (request.headers.get("ce-type") !== SCHEDULED) return new Response(null, { status: 400 });
  try {
    await dispatch();
  } catch (e) {
    console.error("crawl:", e?.message ?? e);
    return new Response(null, { status: 500 });
  }
  return new Response(null, { status: 200 });
}
