// ops/aws/crawl.mjs, offline: what it sends GitHub to start the day's crawl,
// and that anything but a start is an error, which Lambda tries again.
//     node tests/crawl.test.mjs
import assert from "node:assert/strict";
import { dispatch } from "../ops/aws/crawl.mjs";

/** A stand-in for fetch that answers `status` and keeps what it was sent. */
function github(status) {
  const calls = [];
  return { calls, send: async (url, init) => { calls.push({ url, init }); return { ok: status >= 200 && status < 300, status }; } };
}

for (const token of [undefined, "", "unset"]) {
  const { calls, send } = github(204);
  await assert.rejects(dispatch(token, send), /token is not set/, "no token, no start");
  assert.equal(calls.length, 0, "without a token GitHub is not asked");
}

{
  const { calls, send } = github(204);
  await dispatch("t0ken", send);
  const [{ url, init }] = calls;
  assert.match(url, /\/repos\/pugarte7\/spanish-top-tech-companies\/actions\/workflows\/deploy\.yml\/dispatches$/);
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer t0ken");
  // No inputs: deploy.yml crawls unless reuse_jobs is passed.
  assert.deepEqual(JSON.parse(init.body), { ref: "main" });
}

for (const status of [401, 502])
  await assert.rejects(dispatch("t", github(status).send), new RegExp(`GitHub answered ${status}`));

console.log("crawl: ok");
