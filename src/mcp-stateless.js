// MCP revision 2026-07-28: no initialize handshake. Each request says its protocol version and the
// client's capabilities in _meta, and server/discover says what the server offers. mcp.js serves it
// beside the handshake revisions; a request that carries the version key is one of these.
// https://modelcontextprotocol.io/specification/2026-07-28/changelog

const STATELESS = '2026-07-28';
const KEY = 'io.modelcontextprotocol/';
const UNSUPPORTED_VERSION = -32022;
const INVALID_PARAMS = -32602;
const TTL_MS = 5 * 60 * 1000; // the lists never change while the server runs

const metaOf = (params) => (params && params._meta && typeof params._meta === 'object' ? params._meta : {});
const isStateless = ({ method, params }) => method === 'server/discover' || metaOf(params)[`${KEY}protocolVersion`] !== undefined;

// -> null, or the JSON-RPC error for a request that does not fit this revision.
function refuse(params, supported) {
  const meta = metaOf(params);
  const requested = meta[`${KEY}protocolVersion`];
  if (typeof requested !== 'string') return { code: INVALID_PARAMS, message: `Missing _meta field: ${KEY}protocolVersion` };
  if (requested !== STATELESS) return { code: UNSUPPORTED_VERSION, message: 'Unsupported protocol version', data: { supported, requested } };
  const caps = meta[`${KEY}clientCapabilities`];
  if (!caps || typeof caps !== 'object') return { code: INVALID_PARAMS, message: `Missing _meta field: ${KEY}clientCapabilities` };
  return null;
}

const CACHEABLE = new Set(['server/discover', 'tools/list', 'prompts/list']);
const wrap = (method, result, serverInfo) => ({ resultType: 'complete', ...result, ...(CACHEABLE.has(method) ? { ttlMs: TTL_MS, cacheScope: 'private' } : {}), _meta: { [`${KEY}serverInfo`]: serverInfo } });

module.exports = { STATELESS, isStateless, refuse, wrap };
