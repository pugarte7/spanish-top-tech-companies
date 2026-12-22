// What a JSON argument is, for every tool.

// Left out, or nothing but spaces: the schema's "omit for all".
export const blank = (v) => v === undefined || v === null || String(v).trim() === "";

// An integer, a float with nothing after the point or a string of digits; else null.
export const whole = (v) => typeof v === "number" ? (Number.isInteger(v) ? v : null)
  : typeof v === "string" && /^\s*-?\d+\s*$/.test(v) ? parseInt(v, 10) : null;

export const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
