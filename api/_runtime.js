// What the functions ask of their host, in one file: work that goes on after
// the reply, a small store every instance shares, and the caller's address.
// On AWS Lambda ops/aws/handler.mjs supplies the first and the third and the
// table's name is in STC_CACHE_TABLE. Anywhere else (the tests, a local run)
// the store is this process's memory and nothing outlives the reply.

// The handler sets it once; a test sets it to pass its own store.
const HOST = Symbol.for("stc.host");

// True when the host keeps the instance for the promise. False when nobody
// does and the caller has to await it.
export function waitUntil(promise) {
  const keep = globalThis[HOST]?.waitUntil;
  if (typeof keep !== "function") return false;
  keep(promise);
  return true;
}

// CloudFront's own reading of the viewer, which the handler copies here only
// from a request that came through the distribution.
export const ipAddress = request => request.headers.get("x-real-ip") || undefined;

const memory = new Map();
const local = {
  async get(key) {
    const kept = memory.get(key);
    if (kept && kept.expires <= Date.now()) memory.delete(key);
    return memory.get(key)?.value;
  },
  async set(key, value, ttl) {
    memory.set(key, { value, expires: ttl ? Date.now() + ttl * 1000 : Infinity });
  },
  async add(key, value, ttl) {
    const kept = await local.get(key);
    if (kept !== undefined) return { value: kept, added: false };
    await local.set(key, value, ttl);
    return { value, added: true };
  },
  async delete(key) { memory.delete(key); },
};

// One item per key: `v` is the value as JSON, `expires` the second DynamoDB
// may delete it at. It deletes late (up to two days), so a read checks too.
let table;
async function dynamo(name) {
  const { DynamoDBClient, GetItemCommand, PutItemCommand, DeleteItemCommand } = await import("@aws-sdk/client-dynamodb");
  const db = new DynamoDBClient({});
  const at = key => ({ TableName: name, Key: { k: { S: key } } });
  const item = (key, value, ttl) => ({ k: { S: key }, v: { S: JSON.stringify(value) },
    ...(ttl ? { expires: { N: String(Math.ceil(Date.now() / 1000 + ttl)) } } : {}) });
  return {
    async get(key) {
      const { Item } = await db.send(new GetItemCommand(at(key)));
      if (!Item?.v || (Item.expires && Number(Item.expires.N) * 1000 <= Date.now())) return undefined;
      return JSON.parse(Item.v.S);
    },
    async set(key, value, ttl) {
      await db.send(new PutItemCommand({ TableName: name, Item: item(key, value, ttl) }));
    },
    // In one request, so of two instances that add at once only one does.
    async add(key, value, ttl) {
      try {
        await db.send(new PutItemCommand({ TableName: name, Item: item(key, value, ttl),
          ConditionExpression: "attribute_not_exists(k)", ReturnValuesOnConditionCheckFailure: "ALL_OLD" }));
        return { value, added: true };
      } catch (e) {
        if (e?.name !== "ConditionalCheckFailedException" || !e.Item?.v) throw e;
        return { value: JSON.parse(e.Item.v.S), added: false };
      }
    },
    async delete(key) { await db.send(new DeleteItemCommand(at(key))); },
  };
}

async function store() {
  const given = globalThis[HOST]?.cache;
  if (given) return given;
  const name = process.env.STC_CACHE_TABLE;
  if (!name) return local;
  // A failed import is not kept: the next call tries again.
  return table ??= dynamo(name).catch(e => { table = undefined; throw e; });
}

// get, set (ttl in seconds), add (set unless there is one, and say which stayed)
// and delete, each key under its namespace.
export function getCache({ namespace }) {
  const full = key => `${namespace}:${key}`;
  return {
    get: async key => (await store()).get(full(key)),
    set: async (key, value, { ttl } = {}) => (await store()).set(full(key), value, ttl),
    add: async (key, value, { ttl } = {}) => (await store()).add(full(key), value, ttl),
    delete: async key => (await store()).delete(full(key)),
  };
}
