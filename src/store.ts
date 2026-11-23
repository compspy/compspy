import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Change, CompanySnapshot } from "./types.js";

export interface LoggedChange extends Change {
  /** When the crawl that found this change ran. */
  at: string;
}

/** What one customer (one report) has seen so far. */
export interface CustomerState {
  lastReportAt?: string;
  rivals: string[];
}

/** Where crawls and changes are kept: files on disk (FileStore) or the app's database (src/app-store.ts). */
export interface Store {
  latest(host: string): Promise<CompanySnapshot | undefined>;
  save(company: CompanySnapshot, changes: Change[]): Promise<void>;
  changesSince(host: string, since?: string): Promise<LoggedChange[]>;
  customer(host: string): Promise<CustomerState>;
  saveCustomer(host: string, state: CustomerState): Promise<void>;
}

/**
 * Shared, diff-only storage. Each tracked site has:
 *   <dir>/sites/<host>/latest.json    the last crawl, needed to compute the next diff
 *   <dir>/sites/<host>/changes.jsonl  every change ever found, one JSON per line
 * Each customer has <dir>/customers/<host>.json with the time of their last report,
 * so a rival crawled once can feed every customer's report with the changes they haven't seen yet.
 * The app uses a database behind the same methods (src/app-store.ts).
 */
export class FileStore implements Store {
  constructor(private dir = "data") {}

  private site(host: string) {
    return join(this.dir, "sites", safe(host));
  }

  async latest(host: string): Promise<CompanySnapshot | undefined> {
    try {
      return JSON.parse(await readFile(join(this.site(host), "latest.json"), "utf8")) as CompanySnapshot;
    } catch {
      return this.legacyLatest(host);
    }
  }

  /** Snapshots written by the first version (one full file per run under data/snapshots). */
  private async legacyLatest(host: string): Promise<CompanySnapshot | undefined> {
    const d = join(this.dir, "snapshots", safe(host));
    try {
      const last = (await readdir(d)).filter((f) => f.endsWith(".json")).sort().at(-1);
      return last ? (JSON.parse(await readFile(join(d, last), "utf8")) as CompanySnapshot) : undefined;
    } catch {
      return undefined;
    }
  }

  async save(company: CompanySnapshot, changes: Change[]): Promise<void> {
    const d = this.site(company.host);
    await mkdir(d, { recursive: true });
    await writeFile(join(d, "latest.json"), JSON.stringify(company));
    if (changes.length) {
      const at = company.website.fetchedAt;
      await appendFile(join(d, "changes.jsonl"), changes.map((c) => JSON.stringify({ at, ...c })).join("\n") + "\n");
    }
  }

  async changesSince(host: string, since?: string): Promise<LoggedChange[]> {
    let text: string;
    try {
      text = await readFile(join(this.site(host), "changes.jsonl"), "utf8");
    } catch {
      return [];
    }
    return text
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as LoggedChange)
      .filter((c) => !since || c.at > since);
  }

  async customer(host: string): Promise<CustomerState> {
    try {
      return JSON.parse(await readFile(join(this.dir, "customers", `${safe(host)}.json`), "utf8")) as CustomerState;
    } catch {
      return { rivals: [] };
    }
  }

  async saveCustomer(host: string, state: CustomerState): Promise<void> {
    await mkdir(join(this.dir, "customers"), { recursive: true });
    await writeFile(join(this.dir, "customers", `${safe(host)}.json`), JSON.stringify(state, null, 2));
  }
}

/** Hosts can carry a port ("shop.bg:8080"); ':' is not allowed in Windows file names. */
const safe = (host: string) => host.replace(/[^a-z0-9.-]/gi, "_");
