import { createHash, randomBytes } from 'node:crypto';

const ISSUER = 'https://compspy.com';
const RESOURCE = ISSUER + '/mcp';
const METADATA = ISSUER + '/.well-known/oauth-protected-resource/mcp';
const SCOPE = 'compspy.read';
const CLIENT_AUTH = ['none', 'client_secret_basic', 'client_secret_post'];
const CURRENT = '2026-07-28';
const VERSIONS = [CURRENT, '2025-11-25', '2025-06-18'];
const SERVER = { name: 'CompSpy', version: '1.0.0' };
const CAPABILITIES = { tools: {} };
const RESULT_BYTES = 20_000;
const CHANGE_KINDS = [
  'price_up', 'price_down', 'sale_started', 'sale_ended', 'out_of_stock', 'back_in_stock',
  'product_added', 'product_removed', 'promo_added', 'promo_removed', 'title_changed',
  'description_changed', 'homepage_changed', 'ad_started', 'ad_stopped', 'rating_changed',
  'reviews_added', 'bad_review',
];
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const HOST = /^[a-z0-9][a-z0-9.-]{0,252}(?::[0-9]{1,5})?$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2}))?$/;
const ORIGINS = new Set([ISSUER, 'https://claude.ai', 'https://claude.com', 'https://chatgpt.com',
  'http://localhost:6274', 'http://127.0.0.1:6274']);
const hash = (value, encoding = 'hex') => createHash('sha256').update(value).digest(encoding);
const secret = () => randomBytes(32).toString('base64url');
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);

const project = { type: 'string', pattern: UUID.source, description: 'Project ID from list_projects.' };
const rival = { type: 'string', pattern: HOST.source, description: 'Tracked host as shown in list_projects.' };
const page = {
  limit: { type: 'integer', minimum: 1, maximum: 200, default: 25, description: 'Maximum number of records.' },
  offset: { type: 'integer', minimum: 0, maximum: 2147483447, description: 'Use next_offset from the previous result with the same filters.' },
};
const since = { type: 'string', description: 'ISO date or timestamp. Defaults to seven days ago.' };
const tool = (name, description, properties, required = ['project_id']) => ({
  name, description,
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
});
export const tools = [
  tool('list_projects', 'List the connected account’s websites, tracked rivals, plan and last report dates.', page, []),
  tool('get_overview', 'Read the saved dashboard summary. Select a section or use get_price_comparison for paginated matches.', {
    project_id: project, section: { type: 'string', enum: ['self', 'rivals', 'actions', 'matches'] }, ...page,
  }),
  tool('get_rival_changes', 'Read recent changes on this website and its tracked rivals, newest first.', {
    project_id: project, since, rival, kinds: { type: 'array', maxItems: CHANGE_KINDS.length, items: { type: 'string', enum: CHANGE_KINDS } }, ...page,
  }),
  tool('get_price_comparison', 'Read saved product matches and price gaps.', { project_id: project, ...page }),
  tool('get_rival_products', 'Read a tracked rival’s saved product prices, regular prices and stock.', {
    project_id: project, rival, search: { type: 'string', maxLength: 200, description: 'Case-insensitive product name search.' }, ...page,
  }, ['project_id', 'rival']),
  tool('get_rival_ads', 'Read active Meta ads and recent ad changes with Ad Library links. Select a feed to paginate it separately.', {
    project_id: project, rival, since, feed: { type: 'string', enum: ['active', 'changes'] }, ...page,
  }),
  tool('get_reviews', 'Read saved ratings and review counts plus recent rating changes and low-rating events.', { project_id: project, since, ...page }),
  tool('get_ai_visibility', 'Read the profile confirmation, published files and latest observed AI visibility checks and score.', { project_id: project, offset: page.offset }),
  tool('get_latest_report', 'Read the most recent saved report as plain text. Use next_offset to continue reading.', {
    project_id: project, offset: page.offset,
  }),
];

function validArgs(schema, args) {
  if (!object(args) || !schema.required.every((key) => Object.hasOwn(args, key))) return false;
  return Object.entries(args).every(([key, value]) => {
    if (!Object.hasOwn(schema.properties, key)) return false;
    const rule = schema.properties[key];
    if (rule.type === 'integer') return Number.isInteger(value) && value >= rule.minimum && value <= rule.maximum;
    if (rule.type === 'array') return Array.isArray(value) && value.length <= rule.maxItems && value.every((v) => rule.items.enum.includes(v));
    if (typeof value !== 'string') return false;
    if (key === 'since') return INSTANT.test(value) && Number.isFinite(Date.parse(value));
    return (!rule.enum || rule.enum.includes(value)) &&
      (!rule.pattern || new RegExp(rule.pattern, 'i').test(value)) && (!rule.maxLength || value.length <= rule.maxLength);
  });
}

export function mcpStore(url, key, fetchImpl = fetch) {
  const headers = { apikey: key, 'content-type': 'application/json' };
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;
  return async (name, args) => {
    const res = await fetchImpl(`${url.replace(/\/+$/, '')}/rest/v1/rpc/mcp_${name}`, {
      method: 'POST', headers, body: JSON.stringify(args),
    });
    if (!res.ok) throw new Error('Connector database request failed');
    const body = await res.text();
    return body ? JSON.parse(body) : null;
  };
}

function response(status, value, headers = {}) {
  return new Response(value === null ? null : JSON.stringify(value), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
      'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', ...headers },
  });
}

const oauthError = (error, status = 400) => response(status, { error });
const methodNotAllowed = (allow) => response(405, { error: 'method_not_allowed' }, { allow });
function unauthorized(invalid = false) {
  return response(401, { error: invalid ? 'invalid_token' : 'unauthorized' }, {
    'www-authenticate': `Bearer resource_metadata="${METADATA}"${invalid ? ', error="invalid_token"' : ''}`,
  });
}

async function body(request, type) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== type) return null;
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 32_768) return null;
  try {
    if (type === 'application/json') return JSON.parse(raw);
    const params = new URLSearchParams(raw);
    if (new Set(params.keys()).size !== params.size) return null;
    return Object.fromEntries(params);
  } catch {
    return null;
  }
}

function validRedirect(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\#\u0000-\u001f\u007f]/u.test(value) ||
    !/^https?:\/\/[^/]/.test(value)) return false;
  try {
    const u = new URL(value);
    return !u.username && !u.password && !['code', 'error', 'state', 'iss'].some((key) => u.searchParams.has(key)) &&
      (u.protocol === 'https:' || (u.protocol === 'http:' && /^http:\/\/(?:localhost|127\.0\.0\.1)(?=[:/?]|$)/.test(value)));
  } catch {
    return false;
  }
}

function metadata(path) {
  if (path.startsWith('/.well-known/oauth-protected-resource')) {
    return { resource: RESOURCE, authorization_servers: [ISSUER], scopes_supported: [SCOPE], bearer_methods_supported: ['header'] };
  }
  return {
    issuer: ISSUER, authorization_endpoint: ISSUER + '/oauth/authorize',
    token_endpoint: ISSUER + '/oauth/token', registration_endpoint: ISSUER + '/oauth/register',
    revocation_endpoint: ISSUER + '/oauth/revoke', response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: CLIENT_AUTH, revocation_endpoint_auth_methods_supported: CLIENT_AUTH,
    authorization_response_iss_parameter_supported: true, scopes_supported: [SCOPE],
  };
}

function clientCredentials(request, data) {
  let client = data.client_id;
  let clientSecret = data.client_secret;
  let method = clientSecret === undefined ? 'none' : 'client_secret_post';
  const header = request.headers.get('authorization');
  if (header !== null) {
    const encoded = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header)?.[1];
    if (!encoded || clientSecret !== undefined) return null;
    const pair = Buffer.from(encoded, 'base64').toString('utf8');
    const separator = pair.indexOf(':');
    if (separator < 0) return null;
    const headerClient = pair.slice(0, separator);
    if (client !== undefined && client !== headerClient) return null;
    client = headerClient;
    clientSecret = pair.slice(separator + 1);
    method = 'client_secret_basic';
  }
  if (!matches(UUID, client) || (method !== 'none' && !matches(TOKEN, clientSecret))) return null;
  return { client, method, digest: method === 'none' ? null : hash(clientSecret) };
}

async function oauth(request, url, rpc) {
  const path = url.pathname;
  if (path === '/oauth/authorize') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const q = url.searchParams;
    if (new Set(q.keys()).size !== q.size || !matches(UUID, q.get('client_id')) || !validRedirect(q.get('redirect_uri'))) {
      return oauthError('invalid_request');
    }
    if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256' || !matches(TOKEN, q.get('code_challenge')) ||
      (q.get('state')?.length ?? 0) > 1024) return oauthError('invalid_request');
    if (q.has('resource') && q.get('resource') !== RESOURCE) return oauthError('invalid_target');
    // Any requested scope (for example "offline_access") is accepted; the grant is always read-only compspy.read.
    if ((q.get('scope')?.length ?? 0) > 1024) return oauthError('invalid_scope');
    const id = await rpc('create_request', {
      client: q.get('client_id'), redirect: q.get('redirect_uri'), oauth_state: q.get('state'), pkce: q.get('code_challenge'),
    });
    return id ? response(302, null, { location: `${ISSUER}/app/#connect?request=${id}` }) : oauthError('invalid_request');
  }

  if (request.method !== 'POST') return methodNotAllowed('POST');
  const registration = path === '/oauth/register';
  const data = await body(request, registration ? 'application/json' : 'application/x-www-form-urlencoded');
  if (!object(data)) return oauthError('invalid_request');
  if (registration) {
    if (!Array.isArray(data.redirect_uris) || !data.redirect_uris.length || data.redirect_uris.length > 10 ||
      !data.redirect_uris.every(validRedirect)) return oauthError('invalid_redirect_uri');
    const method = data.token_endpoint_auth_method === undefined ? 'client_secret_basic' : data.token_endpoint_auth_method;
    if (!CLIENT_AUTH.includes(method) ||
      (data.grant_types !== undefined && (!Array.isArray(data.grant_types) || !data.grant_types.includes('authorization_code') ||
        !data.grant_types.every((g) => ['authorization_code', 'refresh_token'].includes(g)))) ||
      (data.response_types !== undefined && (!Array.isArray(data.response_types) || data.response_types.length !== 1 || data.response_types[0] !== 'code')) ||
      (data.scope !== undefined && typeof data.scope !== 'string')) return oauthError('invalid_client_metadata');
    const name = String(typeof data.client_name === 'string' ? data.client_name : '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 120)
      || new URL(data.redirect_uris[0]).hostname;
    const redirects = [...new Set(data.redirect_uris)];
    const clientSecret = method === 'none' ? null : secret();
    const id = await rpc('register', { client_name: name, redirects, method, digest: clientSecret === null ? null : hash(clientSecret) });
    // The database refuses new registrations above an hourly cap, so open registration can't flood the free plan.
    if (!id) return response(503, { error: 'temporarily_unavailable' }, { 'retry-after': '3600' });
    return response(201, { client_id: id, client_name: name, redirect_uris: redirects, token_endpoint_auth_method: method,
      ...(clientSecret && { client_secret: clientSecret, client_secret_expires_at: 0 }),
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: SCOPE });
  }

  const credentials = clientCredentials(request, data);
  if (!credentials || !await rpc('auth_client', credentials)) {
    return request.headers.has('authorization')
      ? response(401, { error: 'invalid_client' }, { 'www-authenticate': 'Basic realm="CompSpy"' })
      : oauthError('invalid_client');
  }
  if (path === '/oauth/revoke') {
    if (!data.token) return oauthError('invalid_request');
    if (matches(TOKEN, data.token)) await rpc('revoke', { token: hash(data.token), client: credentials.client });
    return response(200, null);
  }
  if (data.resource !== undefined && data.resource !== RESOURCE) return oauthError('invalid_target');
  const access_token = secret();
  const refresh_token = secret();
  const args = { client: credentials.client, access_hash: hash(access_token), refresh_hash: hash(refresh_token) };
  let success;
  if (data.grant_type === 'authorization_code') {
    if (!matches(TOKEN, data.code) || !matches(VERIFIER, data.code_verifier) || !validRedirect(data.redirect_uri)) return oauthError('invalid_grant');
    success = await rpc('exchange', { ...args, code: hash(data.code), redirect: data.redirect_uri, pkce: hash(data.code_verifier, 'base64url') });
  } else if (data.grant_type === 'refresh_token') {
    if (!matches(TOKEN, data.refresh_token)) return oauthError('invalid_grant');
    success = await rpc('refresh', { ...args, token: hash(data.refresh_token) });
  } else return oauthError('unsupported_grant_type');
  if (!success) return oauthError('invalid_grant');
  return response(200, { access_token, refresh_token, token_type: 'Bearer', expires_in: 3600, scope: SCOPE, resource: RESOURCE });
}

function plainReport(html) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(head|style|script|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(?:h[1-6]|p|br|li|tr|div|section)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity) => {
      if (entity[0] !== '#') return entities[entity.toLowerCase()];
      const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }).replace(/[\t ]+/g, ' ').replace(/ *\n+ */g, '\n').trim();
}

const jsonSize = (value) => Buffer.byteLength(JSON.stringify(value));

function textPage(text, offset, fields, key) {
  // Use code points so an offset never splits an emoji or other surrogate pair.
  const chars = Array.from(text);
  let end = Math.min(chars.length, offset + RESULT_BYTES);
  let result;
  do {
    result = { ...fields, [key]: chars.slice(offset, end).join(''), next_offset: end < chars.length ? end : null };
    if (jsonSize(result) <= RESULT_BYTES) return result;
    end = offset + Math.floor((end - offset) / 2);
  } while (end > offset);
  return { ...fields, [key]: '', next_offset: null };
}

function formatTool(name, data, args) {
  if (name === 'get_latest_report') {
    return data ? textPage(plainReport(data.html), args.offset ?? 0, { created_at: data.created_at }, 'text') : { report: null };
  }
  if (Array.isArray(data?.items) || Array.isArray(data?.active_ads)) {
    const { items, active_ads, ...fields } = data;
    const limit = args.limit ?? 25;
    const offset = args.offset ?? 0;
    const pageResult = (size) => ({
      ...fields,
      ...(items && { items: items.slice(0, size) }),
      ...(active_ads && { active_ads: active_ads.slice(0, size) }),
      next_offset: Math.max(items?.length ?? 0, active_ads?.length ?? 0) > size ? offset + size : null,
    });
    for (let size = Math.min(limit, Math.max(items?.length ?? 0, active_ads?.length ?? 0)); size > 0; size--) {
      const page = pageResult(size);
      if (jsonSize(page) <= RESULT_BYTES) return page;
    }
    const empty = pageResult(0);
    if (empty.next_offset === null && jsonSize(empty) <= RESULT_BYTES) return empty;
    return { error: 'A record exceeds the response limit.', next_offset: offset + 1,
      ...(name === 'get_rival_ads' && !args.feed && { hint: 'Select the active or changes feed to paginate separately.' }) };
  }
  if (jsonSize(data) <= RESULT_BYTES) return data;
  return textPage(JSON.stringify(data), args.offset ?? 0, {
    truncated: true, ...(name === 'get_overview' && { hint: 'Choose a summary section or use get_price_comparison for matches.' }),
  }, 'preview');
}

const planMessage = {
  en: 'The connector is included with Spy Plus, Agency and CompSpy AI Agency. Choose an active plan at https://compspy.com/app/#plans.',
  bg: 'Връзката е включена в Spy Plus, Agency и CompSpy AI Agency. Изберете активен план на https://compspy.com/app/#plans.',
};
function toolResult(data, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], isError };
}

async function mcp(request, rpc) {
  const auth = request.headers.get('authorization');
  if (!auth) return unauthorized();
  const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(auth)?.[1];
  if (!bearer) return unauthorized(true);
  const token = hash(bearer);
  if (request.method !== 'POST') {
    return await rpc('resolve', { token }) ? methodNotAllowed('POST') : unauthorized(true);
  }

  const message = await body(request, 'application/json');
  const id = typeof message?.id === 'string' || Number.isFinite(message?.id) ? message.id : null;
  const fail = (code, message, status = 200, data) =>
    response(status, { jsonrpc: '2.0', id, error: { code, message, ...(data && { data }) } });
  const valid = object(message) && message.jsonrpc === '2.0' && typeof message.method === 'string' &&
    (!Object.hasOwn(message, 'id') || id !== null);
  const definition = valid && message.method === 'tools/call' && id !== null && tools.find((t) => t.name === message.params?.name);
  const args = message?.params?.arguments ?? {};
  const headerVersion = request.headers.get('mcp-protocol-version');
  const metaVersion = message?.params?._meta?.['io.modelcontextprotocol/protocolVersion'];
  const modern = headerVersion === CURRENT || metaVersion === CURRENT || message?.method === 'server/discover';
  const version = headerVersion ?? metaVersion ?? (message?.method === 'initialize' ? message.params?.protocolVersion : '2025-06-18');
  const unsupported = version && !VERSIONS.includes(version);
  const toolHeader = request.headers.get('mcp-name');
  const headerMismatch = modern &&
    (headerVersion !== metaVersion || !headerVersion || request.headers.get('mcp-method') !== message?.method ||
      (message?.method === 'tools/call' && toolHeader !== message.params?.name));
  const accept = request.headers.get('accept');
  const acceptsJson = !accept || accept.split(',').some((value) => {
    const [media, ...options] = value.toLowerCase().split(';').map((part) => part.trim());
    return ['application/json', 'application/*', '*/*'].includes(media) && !options.some((p) => /^q=0(?:\.0+)?$/.test(p));
  });
  const call = definition && acceptsJson && !headerMismatch && !unsupported && validArgs(definition.inputSchema, args);
  // For a valid tool call, one database transaction authenticates, gates, counts and reads.
  const result = call
    ? await rpc('read', { token, tool: definition.name, args: { ...args, ...(args.rival && { rival: args.rival.toLowerCase() }) } })
    : await rpc('resolve', { token });
  if ((call && result?.error === 'unauthorized') || (!call && !result)) return unauthorized(true);
  if (!valid) return fail(message === null ? -32700 : -32600, message === null ? 'Parse error' : 'Invalid request', 400);
  if (!acceptsJson) return fail(-32600, 'Accept application/json to use this connector', 406);
  if (unsupported && (message.method !== 'initialize' || headerVersion || modern)) {
    return fail(-32022, 'Unsupported protocol version', 400, { supported: VERSIONS, requested: version });
  }
  if (headerMismatch) return fail(-32020, 'MCP headers must match the request body', 400);
  if (!Object.hasOwn(message, 'id')) return response(202, null);
  const success = (result) => response(200, { jsonrpc: '2.0', id, result: modern
    ? { resultType: 'complete', ...result, _meta: { 'io.modelcontextprotocol/serverInfo': SERVER } }
    : result });
  switch (message.method) {
    case 'initialize':
      if (typeof message.params?.protocolVersion !== 'string') return fail(-32602, 'Expected a protocol version');
      return success({ protocolVersion: unsupported ? VERSIONS[1] : version, capabilities: CAPABILITIES, serverInfo: SERVER });
    case 'server/discover':
      return success({ supportedVersions: VERSIONS, capabilities: CAPABILITIES });
    case 'ping':
      return success({});
    case 'tools/list':
      return success({ tools });
    case 'tools/call':
      if (!definition) return fail(-32602, 'Unknown tool');
      if (!call) return fail(-32602, 'Invalid tool arguments');
      if (result?.error === 'plan') return success(toolResult({ message: planMessage[result.lang] ?? planMessage.en }, true));
      if (result?.error === 'not_found') return success(toolResult({ message: 'Project or tracked rival not found.' }, true));
      if (result?.error === 'quota') return success(toolResult({ message: 'This connection has reached 2,000 calls today. Try again after midnight UTC.' }, true));
      return success(toolResult(formatTool(definition.name, result, args)));
    default:
      return fail(-32601, 'Method not found');
  }
}

// Vercel passes the route as a query parameter when the Request exposes the rewritten URL.
const ROUTES = {
  resource: '/.well-known/oauth-protected-resource', resource_mcp: '/.well-known/oauth-protected-resource/mcp',
  issuer: '/.well-known/oauth-authorization-server', register: '/oauth/register',
  authorize: '/oauth/authorize', token: '/oauth/token', revoke: '/oauth/revoke',
};
export async function handleMcp(request, { rpc, off = false } = {}) {
  if (off) return response(503, { error: 'Connector is switched off.' });
  const url = new URL(request.url);
  if (url.pathname === '/api/mcp') url.pathname = Object.hasOwn(ROUTES, url.searchParams.get('route'))
    ? ROUTES[url.searchParams.get('route')] : '/mcp';
  url.searchParams.delete('route');
  const path = url.pathname;
  const origin = request.headers.get('origin');
  if (origin !== null && !ORIGINS.has(origin)) return response(403, { error: 'Origin is not allowed.' });
  const cors = { vary: 'Origin', ...(origin !== null && { 'access-control-allow-origin': origin,
    'access-control-expose-headers': 'WWW-Authenticate' }) };
  if (request.method === 'OPTIONS') {
    return response(204, null, { ...cors, 'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name' });
  }
  let out;
  try {
    if (path.startsWith('/.well-known/') && Object.values(ROUTES).includes(path)) {
      out = request.method === 'GET' ? response(200, metadata(path)) : methodNotAllowed('GET');
    } else if (!rpc) {
      out = response(503, { error: 'Connector is unavailable.' });
    } else if (path === '/mcp') {
      out = await mcp(request, rpc);
    } else if (Object.values(ROUTES).includes(path)) {
      out = await oauth(request, url, rpc);
    } else {
      out = response(404, { error: 'not_found' });
    }
  } catch {
    out = response(502, { error: 'Connector is temporarily unavailable.' });
  }
  for (const [name, value] of Object.entries(cors)) out.headers.set(name, value);
  return out;
}
