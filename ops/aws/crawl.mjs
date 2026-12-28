// Starts the day's crawl: crawl.tf's schedule calls this function, which
// starts deploy.yml through GitHub's API, and a run started so begins at once.
// GitHub creates its own scheduled runs hours late, or not at all.
//
// It is a function of its own, with no address, so the token that may start
// workflows is never in the one that answers the public (handler.mjs). An
// error is a failed call, which Lambda makes again a minute later and two
// after that; deploy.yml's own schedule still crawls later in the day.
const WORKFLOW = "https://api.github.com/repos/pugarte7/spanish-top-tech-companies/actions/workflows/deploy.yml/dispatches";

/** Starts deploy.yml on main with no inputs, which is a crawl. A second start
 *  the same hour crawls nothing: deploy.yml reuses an index that fresh. */
export async function dispatch(token, send = fetch) {
  if (!token || token === "unset") throw new Error("the GitHub token is not set");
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
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
}

export async function handler() {
  const { SSMClient, GetParameterCommand } = await import("@aws-sdk/client-ssm");
  const { Parameter } = await new SSMClient({}).send(new GetParameterCommand({
    Name: process.env.TOKEN_PARAMETER, WithDecryption: true }));
  await dispatch(Parameter.Value);
}
