// Checks a tool call's arguments against the tool's own inputSchema before it runs. A misread
// argument must not widen a call: { repos: "alpha" } once scanned every repo, and a severity or limit
// that means nothing gave an answer that looked right. The message goes to the agent, which retries.
// It covers what the schemas in mcp.js use: type, enum, required, minimum/maximum, minItems/maxItems.

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const A = { string: 'a string', boolean: 'true or false', integer: 'a whole number', array: 'an array', object: 'an object' };
const quoted = (xs) => xs.map((x) => `"${x}"`).join(', ');

function checkValue(schema, v, at) {
  if (schema.type && typeOf(v) !== schema.type) return `${at} must be ${A[schema.type] || schema.type}, not ${typeOf(v)}.`;
  if (schema.enum && !schema.enum.includes(v)) return `${at} must be one of ${quoted(schema.enum)}.`;
  if (schema.minimum !== undefined && v < schema.minimum) return `${at} must be ${schema.minimum} or more.`;
  if (schema.maximum !== undefined && v > schema.maximum) return `${at} must be ${schema.maximum} or less.`;
  if (schema.type === 'array') {
    if (schema.minItems !== undefined && v.length < schema.minItems) return `${at} needs at least ${schema.minItems} item${schema.minItems === 1 ? '' : 's'}.`;
    if (schema.maxItems !== undefined && v.length > schema.maxItems) return `${at} takes at most ${schema.maxItems} items.`;
    for (let i = 0; schema.items && i < v.length; i++) { const e = checkValue(schema.items, v[i], `${at}[${i}]`); if (e) return e; }
  }
  if (schema.type === 'object') return checkObject(schema, v, at);
  return null;
}

function checkObject(schema, v, at) {
  for (const k of schema.required || []) if (v[k] === undefined) return `${at ? `${at}.` : ''}${k} is required.`;
  const extra = schema.additionalProperties && typeof schema.additionalProperties === 'object' ? schema.additionalProperties : null;
  for (const [k, x] of Object.entries(v)) {
    const s = Object.hasOwn(schema.properties || {}, k) ? schema.properties[k] : extra;
    const e = s && x !== undefined ? checkValue(s, x, at ? `${at}.${k}` : k) : null;
    if (e) return e;
  }
  return null;
}

// -> { args } (a null for an optional argument counts as left out) or { error }.
function checkArgs(schema, given) {
  if (given !== undefined && given !== null && typeOf(given) !== 'object') return { error: 'arguments must be an object.' };
  const args = Object.fromEntries(Object.entries(given || {}).filter(([, v]) => v !== null));
  const allowed = Object.keys(schema.properties || {});
  const unknown = Object.keys(args).filter((k) => !allowed.includes(k));
  if (unknown.length) return { error: `Unknown argument ${quoted(unknown)}. ${allowed.length ? `This tool takes ${quoted(allowed)}.` : 'This tool takes no arguments.'}` };
  const error = checkObject(schema, args, '');
  return error ? { error } : { args };
}

module.exports = { checkArgs };
