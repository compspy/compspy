import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
// @ts-ignore Vercel functions use plain JavaScript.
import { handleMcp, mcpStore } from "../site/lib/mcp-handler.js";

const issuer = "https://compspy.com";
const resource = issuer + "/mcp";
const client = "00000000-0000-0000-0000-000000000001";
const project_id = "00000000-0000-0000-0000-000000000002";
const requestId = "00000000-0000-0000-0000-000000000003";
const current = "2026-07-28";
const callback = "https://claude.ai/api/mcp/auth_callback";
const random = () => randomBytes(32).toString("base64url");
const digest = (value: string, encoding: "hex" | "base64url" = "hex") => createHash("sha256").update(value).digest(encoding);

function fixture() {
  const access = random();
  let valid = true;
  let plan = "spy_plus";
  let active = true;
  let lang = "en";
  let full = false;
  let data: unknown = { items: [{ name: "Fixture" }] };
  const calls: { name: string; args: Record<string, any> }[] = [];
  const authState = { redirects: [callback], method: "none", digest: null as string | null, challenge: "", codeHash: "", redirect: callback, used: false };
  const refreshes = new Set<string>();
  const oldRefreshes = new Set<string>();
  const accessHashes = new Set([digest(access)]);
  const eligibility = new Set(["spy_plus", "agency", "ai_agency"]);
  const fakeFetch = async (url: string, init: RequestInit) => {
    const name = url.split("/").at(-1);
    const args = JSON.parse(String(init.body));
    calls.push({ name: name!, args });
    const accessible = valid && accessHashes.has(args.token);
    const context = { plan, active, mcp_access: eligibility.has(plan), lang };
    let result: unknown;
    switch (name) {
      case "mcp_register":
        Object.assign(authState, { redirects: args.redirects, method: args.method, digest: args.digest });
        result = full ? null : client;
        break;
      case "mcp_auth_client":
        result = args.client === client && args.method === authState.method && args.digest === authState.digest;
        break;
      case "mcp_create_request":
        result = args.client === client && authState.redirects.includes(args.redirect) ? requestId : null;
        if (result) Object.assign(authState, { challenge: args.pkce, redirect: args.redirect, used: false });
        break;
      case "mcp_exchange":
        result = !authState.used && args.client === client && args.code === authState.codeHash &&
          args.pkce === authState.challenge && args.redirect === authState.redirect;
        if (result) authState.used = true;
        break;
      case "mcp_refresh":
        if (oldRefreshes.has(args.token)) valid = false;
        result = valid && refreshes.delete(args.token);
        if (result) oldRefreshes.add(args.token);
        break;
      case "mcp_revoke":
        if (accessible || refreshes.has(args.token)) valid = false;
        result = null;
        break;
      case "mcp_resolve":
        result = accessible ? context : null;
        break;
      case "mcp_read":
        result = !accessible ? { error: "unauthorized" } :
          !active || !context.mcp_access ? { error: "plan", lang } : data;
        break;
      default:
        throw new Error("Unexpected RPC");
    }
    if (result === true && ["mcp_exchange", "mcp_refresh"].includes(name!)) {
      accessHashes.add(args.access_hash);
      refreshes.add(args.refresh_hash);
    }
    return Response.json(result);
  };
  const rpc = mcpStore("https://supabase.example", "test-key", fakeFetch);
  const send = (path: string, init?: RequestInit, off = false) =>
    handleMcp(new Request(issuer + path, init), { rpc, off });
  const json = (path: string, body: unknown, headers: Record<string, string> = {}, off = false) =>
    send(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }, off);
  const form = (path: string, params: Record<string, string>, headers: Record<string, string> = {}) =>
    send(path, { method: "POST", headers, body: new URLSearchParams(params) });
  const register = (redirect_uris = [callback], token_endpoint_auth_method: string | undefined = "none") =>
    json("/oauth/register", { client_name: "Test AI app", redirect_uris, token_endpoint_auth_method });
  const invoke = (method: string, params = {}, headers: Record<string, string> = {}, token: string | null = access) =>
    json("/mcp", { jsonrpc: "2.0", id: 1, method, params }, { ...(token && { authorization: "Bearer " + token }), ...headers });
  const call = (name: string, args = {}) => invoke("tools/call", { name, arguments: args });
  return {
    calls, send, json, form, register, invoke, call, access, authState,
    use: (p: string, enabled = true, language = "en") => { plan = p; active = enabled; lang = language; },
    invalidate: () => { valid = false; },
    fill: () => { full = true; },
    setResult: (r: unknown) => { data = r; },
  };
}

async function toolContent(response: Response) {
  const result = (await response.json()).result;
  return { data: JSON.parse(result.content[0].text), text: result.content[0].text as string, error: result.isError };
}

describe("CompSpy Streamable HTTP", () => {
  it.each(["2025-06-18", "2025-11-25"])("initializes %s and pings with JSON", async (protocolVersion) => {
    const f = fixture();
    const init = await f.invoke("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "Fixture", version: "1" } });
    expect(init.status).toBe(200);
    expect(init.headers.get("mcp-session-id")).toBeNull();
    expect((await init.json()).result.protocolVersion).toBe(protocolVersion);
    expect((await (await f.invoke("ping")).json()).result).toEqual({});
  });

  it("discovers the current version and checks mirrored headers", async () => {
    const f = fixture();
    const params = { _meta: { "io.modelcontextprotocol/protocolVersion": current } };
    const headers = { "MCP-Protocol-Version": current, "Mcp-Method": "server/discover" };
    const res = await f.invoke("server/discover", params, headers);
    expect((await res.json()).result).toMatchObject({ resultType: "complete", supportedVersions: [current, "2025-11-25", "2025-06-18"] });
    expect((await f.invoke("server/discover", params, { ...headers, "Mcp-Method": "ping" })).status).toBe(400);
    const unsupported = await f.invoke("ping", {}, { "MCP-Protocol-Version": "1900-01-01" });
    expect((await unsupported.json()).error).toMatchObject({ code: -32022 });
  });

  const cases = [
    ["list_projects", {}], ["get_overview", { project_id }], ["get_rival_changes", { project_id, kinds: ["price_down"] }],
    ["get_price_comparison", { project_id }], ["get_rival_products", { project_id, rival: "rival.example", search: "Product" }],
    ["get_rival_ads", { project_id, feed: "active" }], ["get_reviews", { project_id }],
    ["get_ai_visibility", { project_id }], ["get_latest_report", { project_id }],
  ] as const;

  it("lists all nine tools with read-only annotations", async () => {
    const result = (await (await fixture().invoke("tools/list")).json()).result;
    expect(result.tools.map((tool: { name: string }) => tool.name)).toEqual(cases.map(([name]) => name));
    expect(result.tools.every((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint)).toBe(true);
  });

  it.each(cases)("calls %s through the scoped RPC", async (name, args) => {
    const f = fixture();
    if (name === "get_latest_report") f.setResult({ html: "<head><style>ignored</style></head><p>First &amp; second</p>", created_at: "2026-11-27" });
    const out = await toolContent(await f.call(name, args));
    expect(out.error).toBe(false);
    expect(f.calls.at(-1)).toEqual({ name: "mcp_read", args: { token: digest(f.access), tool: name, args } });
    expect(name === "get_latest_report" ? out.data.text : out.data.items[0].name)
      .toBe(name === "get_latest_report" ? "First & second" : "Fixture");
  });

  it("rejects invalid arguments before the read RPC", async () => {
    const f = fixture();
    const r = await f.call("get_rival_changes", { project_id, limit: 201, kinds: ["invalid"] });
    expect((await r.json()).error.code).toBe(-32602);
    expect(f.calls.every((call) => call.name !== "mcp_read")).toBe(true);
  });

  it("challenges missing, expired and revoked tokens", async () => {
    const f = fixture();
    const missing = await f.invoke("tools/list", {}, {}, null);
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toContain(issuer + "/.well-known/oauth-protected-resource/mcp");
    const expired = await f.invoke("tools/call", { name: "list_projects" }, {}, random());
    expect(expired.status).toBe(401);
    expect(expired.headers.get("www-authenticate")).toContain('error="invalid_token"');
    f.invalidate();
    expect((await f.call("list_projects")).status).toBe(401);
  });

  it.each(["spy", "ai_basic", "ai_plus", "ended", "canceled"])("refuses %s without returning account data", async (plan) => {
    const f = fixture();
    const active = plan !== "ended" && plan !== "canceled";
    f.use(active ? plan : "spy_plus", active, active ? "en" : "bg");
    for (const [name, args] of cases) {
      const out = await toolContent(await f.call(name, args));
      expect(out.error).toBe(true);
      expect(out.data.message).toContain("https://compspy.com/app/#plans");
      expect(out.data.message).toContain(active ? "The connector" : "Връзката");
      expect(out.text).not.toContain("Fixture");
    }
  });

  it.each(["spy_plus", "agency", "ai_agency"])("allows %s when active", async (plan) => {
    const f = fixture();
    f.use(plan);
    expect((await toolContent(await f.call("list_projects"))).data.items).toHaveLength(1);
  });

  it("rejects foreign origins, accepts known origins, and implements the off switch", async () => {
    const f = fixture();
    expect((await f.invoke("ping", {}, { origin: "https://foreign.example" })).status).toBe(403);
    expect((await f.invoke("ping", {}, { origin: "https://claude.com" })).status).toBe(200);
    expect((await f.json("/mcp", {}, {}, true)).status).toBe(503);
    expect(f.calls).toHaveLength(1);
  });

  it("caps large arrays and reports and supplies continuation offsets", async () => {
    const f = fixture();
    f.setResult({ items: Array.from({ length: 26 }, () => ({ name: "я".repeat(700) })) });
    const list = await toolContent(await f.call("get_rival_products", { project_id, rival: "rival.example" }));
    expect(Buffer.byteLength(list.text)).toBeLessThanOrEqual(20_000);
    expect(list.data.next_offset).toBe(list.data.items.length);
    const body = "🎉".repeat(22_000);
    f.setResult({ html: "<p>" + body + "</p>", created_at: "2026-11-27" });
    const first = await toolContent(await f.call("get_latest_report", { project_id }));
    const next = await toolContent(await f.call("get_latest_report", { project_id, offset: first.data.next_offset }));
    expect(Buffer.byteLength(first.text)).toBeLessThanOrEqual(20_000);
    expect(first.data.text + next.data.text).toBe("🎉".repeat(first.data.next_offset + [...next.data.text].length));
    expect(next.data.next_offset).toBeGreaterThan(first.data.next_offset);
  });
});

describe("CompSpy OAuth", () => {
  it("publishes protected resource and issuer metadata, including rewritten paths", async () => {
    const f = fixture();
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp", "/api/mcp?route=resource_mcp"]) {
      expect(await (await f.send(path)).json()).toMatchObject({ resource, authorization_servers: [issuer] });
    }
    expect(await (await f.send("/.well-known/oauth-authorization-server")).json()).toMatchObject({
      issuer, authorization_endpoint: issuer + "/oauth/authorize", registration_endpoint: issuer + "/oauth/register",
      token_endpoint: issuer + "/oauth/token", revocation_endpoint: issuer + "/oauth/revoke",
      code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
    });
  });

  it.each([callback, "https://claude.com/api/mcp/auth_callback", "https://chatgpt.com/connector_platform_oauth_redirect",
    "https://chatgpt.com/connector/oauth/test-callback", "http://localhost:6274/oauth/callback", "http://127.0.0.1:6274/oauth/callback"])(
    "registers %s and hands off a valid PKCE request", async (redirect_uri) => {
      const f = fixture();
      const reg = await f.register([redirect_uri]);
      expect(reg.status).toBe(201);
      expect(await reg.json()).toMatchObject({ client_id: client, redirect_uris: [redirect_uri], token_endpoint_auth_method: "none" });
      const q = new URLSearchParams({ client_id: client, redirect_uri, response_type: "code",
        code_challenge_method: "S256", code_challenge: digest(random(), "base64url"), state: "fixture", resource });
      const auth = await f.send("/oauth/authorize?" + q);
      expect(auth.status).toBe(302);
      expect(auth.headers.get("location")).toBe(issuer + "/app/#connect?request=" + requestId);
      expect((await f.send("/api/mcp?route=authorize&" + q)).status).toBe(302);
    });

  it.each(["http://elsewhere.example", "http://localhost.example", "http://127.1", "https://user@example.com", "https://example.com/#fragment", "javascript:alert(1)"])(
    "refuses the unsafe redirect %s", async (redirect) => {
      const f = fixture();
      expect(await (await f.register([redirect])).json()).toEqual({ error: "invalid_redirect_uri" });
      expect(f.calls).toEqual([]);
    });

  it("accepts extra requested scopes but grants only read access", async () => {
    const f = fixture();
    const reg = await f.json("/oauth/register", { client_name: "Test AI app", redirect_uris: [callback],
      token_endpoint_auth_method: "none", scope: "compspy.read offline_access" });
    expect(reg.status).toBe(201);
    expect((await reg.json()).scope).toBe("compspy.read");
    const q = new URLSearchParams({ client_id: client, redirect_uri: callback, response_type: "code",
      code_challenge_method: "S256", code_challenge: random(), scope: "offline_access compspy.read", resource });
    expect((await f.send("/oauth/authorize?" + q)).status).toBe(302);
  });

  it("answers 503 when the hourly registration cap is reached", async () => {
    const f = fixture();
    f.fill();
    const reg = await f.register();
    expect(reg.status).toBe(503);
    expect(await reg.json()).toEqual({ error: "temporarily_unavailable" });
  });

  it("requires PKCE S256 and exact redirect matching", async () => {
    const f = fixture();
    const q = new URLSearchParams({ client_id: client, redirect_uri: callback + "/", response_type: "code",
      code_challenge_method: "S256", code_challenge: random() });
    expect((await f.send("/oauth/authorize?" + q)).status).toBe(400);
    q.set("redirect_uri", callback);
    q.set("code_challenge_method", "plain");
    expect((await f.send("/oauth/authorize?" + q)).status).toBe(400);
  });

  it("binds codes to the verifier, rotates refresh tokens, and revokes on reuse", async () => {
    const f = fixture();
    const verifier = random();
    const code = random();
    const q = new URLSearchParams({ client_id: client, redirect_uri: callback, response_type: "code",
      code_challenge_method: "S256", code_challenge: digest(verifier, "base64url") });
    await f.send("/oauth/authorize?" + q);
    f.authState.codeHash = digest(code);
    const exchange = (code_verifier: string) => f.form("/oauth/token", { client_id: client, grant_type: "authorization_code",
      redirect_uri: callback, code, code_verifier, resource });
    expect(await (await exchange(random())).json()).toEqual({ error: "invalid_grant" });
    const first = await (await exchange(verifier)).json();
    expect(first).toMatchObject({ token_type: "Bearer", expires_in: 3600, resource });
    const stored = f.calls.at(-1)!.args;
    expect(stored).toMatchObject({ access_hash: digest(first.access_token), refresh_hash: digest(first.refresh_token), code: digest(code) });
    expect(await (await exchange(verifier)).json()).toEqual({ error: "invalid_grant" });
    const refresh = (refresh_token: string) => f.form("/oauth/token", { client_id: client, grant_type: "refresh_token", refresh_token });
    const rotated = await (await refresh(first.refresh_token)).json();
    expect(rotated.refresh_token).not.toBe(first.refresh_token);
    expect((await f.invoke("ping", {}, {}, rotated.access_token)).status).toBe(200);
    expect(await (await refresh(first.refresh_token)).json()).toEqual({ error: "invalid_grant" });
    expect((await f.invoke("ping", {}, {}, rotated.access_token)).status).toBe(401);
  });

  it("revokes a token and authenticates a client secret by hash", async () => {
    const f = fixture();
    const registration = await (await f.register([callback], "client_secret_basic")).json();
    const args = f.calls.at(-1)!.args;
    expect(args.digest).toBe(digest(registration.client_secret));
    const fields = { client_id: client, token: f.access };
    expect((await f.form("/oauth/revoke", fields)).status).toBe(400);
    const authorization = "Basic " + Buffer.from(client + ":" + registration.client_secret).toString("base64");
    expect((await f.form("/oauth/revoke", fields, { authorization })).status).toBe(200);
    expect((await f.invoke("ping")).status).toBe(401);
  });
});
