// The code an address can carry, https://…/mcp?c=<code>, one per copy of the link: three characters for the day it
// was made, by Spain's clock, and eight at random. The copy buttons make it (web/landing.js, api/_open.js) and so does
// the command that adds the server (api/_add.js). It says nothing of the person, changes no answer, and the address
// without it works the same. api/_callers.js counts with it (docs/CONTEXT.md, Counting users).

// Whole in itself: the page of /mcp carries it as its own source.
export function newCode() {
  const letters = "abcdefghijkmnpqrstuvwxyz23456789"; // 32, so a byte picks one evenly; no l, o, 0 or 1
  const day = Date.parse(new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(Date.now())) / 86400000;
  return [day >> 10, day >> 5, day, ...crypto.getRandomValues(new Uint8Array(8))].map((n) => letters[n % 32]).join("");
}

const LETTERS = "abcdefghijkmnpqrstuvwxyz23456789", DAY = 86_400_000;
// The AEPD's limit for a code that measures an audience without asking: thirteen months, and no visit extends it.
const MOST_DAYS = 395;

/** The day a code was made, as days since 1970. */
export const madeOn = (code) => [...code.slice(0, 3)].reduce((n, c) => n * 32 + LETTERS.indexOf(c), 0);

/** The code of an address, or null for none, one of another shape, a day still to come and one of over thirteen months.
 * The directories' address never has one. */
export function codeOf(url, now = Date.now()) {
  const code = url.searchParams.get("c") ?? "";
  if (url.pathname.startsWith("/api/mcp/directory") || !/^[a-km-np-z2-9]{11}$/.test(code)) return null;
  const age = Math.floor(now / DAY) - madeOn(code);
  return age >= -1 && age <= MOST_DAYS ? code : null; // past midnight in Madrid it is still yesterday in UTC
}
