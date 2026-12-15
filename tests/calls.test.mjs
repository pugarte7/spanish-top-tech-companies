import assert from "node:assert/strict";
import { test } from "node:test";
import { counter } from "../api/calls.js";

const response = n => Response.json({ results: [[n]] });

test("visitors share a cold query and a recent reading survives a new instance", async () => {
  const cache = new Map();
  let requests = 0;
  const options = { cache, request: async () => { requests++; return response(12345); } };
  const read = counter(options);
  assert.equal(await read(), null);
  assert.deepEqual(await Promise.all([read("key"), read("key")]), [12345, 12345]);
  assert.equal(await counter(options)("key"), 12345);
  assert.equal(requests, 1);
});

test("serve the saved value while a slow refresh runs, then serve the new reading", async () => {
  const cache = new Map([["total", { calls: 100, at: 0 }]]);
  const next = Promise.withResolvers();
  let refresh;
  const read = counter({ cache, now: () => 60000, request: () => next.promise,
    background: task => { refresh = task; } });
  assert.equal(await read("key"), 100);
  assert(refresh);
  next.resolve(response(101));
  await refresh;
  assert.equal(await read("key"), 101);
  assert.deepEqual(cache.get("total"), { calls: 101, at: 60000 });
});

test("an outage or invalid answer never overwrites the last good reading", async t => {
  t.mock.method(console, "error", () => {});
  const cache = new Map([["total", { calls: 100, at: 0 }]]);
  for (const request of [
    async () => { throw new DOMException("timeout", "TimeoutError"); },
    async () => new Response(null, { status: 429 }),
    async () => response(null),
    async () => response(0),
  ]) {
    let refresh;
    const read = counter({ cache, now: () => 60000, request, background: task => { refresh = task; } });
    assert.equal(await read("key"), 100);
    await refresh;
    assert.deepEqual(cache.get("total"), { calls: 100, at: 0 });
  }
  const expired = counter({ cache, now: () => 8 * 86400000, request: async () => response(null) });
  assert.equal(await expired("key"), null);
});

test("a cache outage still allows a warm instance to keep its reading", async t => {
  t.mock.method(console, "error", () => {});
  const fail = async () => { throw new Error("unavailable"); };
  let now = 0, refresh;
  const read = counter({ cache: { get: fail, set: fail }, now: () => now,
    request: async () => now ? fail() : response(100), background: task => { refresh = task; } });
  assert.equal(await read("key"), 100);
  now = 60000;
  assert.equal(await read("key"), 100);
  await refresh;
});

test("a dated snapshot covers an empty cache but gives way to newer readings", async t => {
  t.mock.method(console, "error", () => {});
  const cache = new Map();
  let refresh;
  const options = { cache, snapshot: JSON.stringify({ calls: 100, at: 0 }), now: () => 60000,
    request: async () => { throw new Error("timeout"); }, background: task => { refresh = task; } };
  const read = counter(options);
  assert.equal(await read("key"), 100);
  await refresh;
  assert.equal(cache.size, 0);
  cache.set("total", { calls: 110, at: 59000 });
  assert.equal(await read("key"), 110);
  assert.equal(await counter(options)("key"), 110);
});

test("invalid, expired or future snapshots are never displayed", async t => {
  t.mock.method(console, "error", () => {});
  const now = 8 * 86400000;
  for (const snapshot of ["{", '{"calls":1,"at":0}', JSON.stringify({ calls: 0, at: now }),
    JSON.stringify({ calls: 12345, at: now + 1 })]) {
    const read = counter({ cache: new Map(), snapshot, now: () => now, request: async () => response(null) });
    assert.equal(await read("key"), null);
  }
});
