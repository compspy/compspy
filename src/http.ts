const USER_AGENT = "CompSpyBot/0.1 (+https://compspy.bg/bot)";

export interface FetchOptions {
  timeoutMs?: number;
  accept?: string;
}

export interface FetchResult {
  status: number;
  url: string;
  contentType: string;
  body: string;
}

/** A small, polite GET with a timeout. Never throws on HTTP errors, only on network failure. */
export async function get(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
  const res = await fetch(url, {
    headers: {
      "user-agent": USER_AGENT,
      accept: opts.accept ?? "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      "accept-language": "bg,en;q=0.8",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
  });
  return {
    status: res.status,
    url: res.url || url,
    contentType: res.headers.get("content-type") ?? "",
    body: await res.text(),
  };
}

export async function getJson<T>(url: string, opts: FetchOptions = {}): Promise<T | undefined> {
  try {
    const r = await get(url, { ...opts, accept: "application/json" });
    if (r.status !== 200 || !/json/i.test(r.contentType)) return undefined;
    return JSON.parse(r.body) as T;
  } catch {
    return undefined;
  }
}

/** Run tasks with at most `limit` in flight, keeping order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Normalise "example.bg", "www.example.bg/" etc. to an https origin URL. */
export function normaliseSite(input: string): URL {
  const withScheme = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  const u = new URL(withScheme);
  u.hash = "";
  return u;
}

export function hostOf(u: URL | string): string {
  return (typeof u === "string" ? new URL(u) : u).host.replace(/^www\./, "");
}

export function redact(message: string, secret: string): string {
  return message.split(secret).join("***");
}
