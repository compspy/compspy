import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chatgptAdsCutoff } from "./ads.js";
import type { Change, CompanySnapshot } from "./types.js";

export interface LoggedChange extends Change {
  /** Row id in the app's database, used to link an alert straight to the change. */
  id?: number | string;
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
 *   <dir>/sites/<host>/changes.jsonl  retained changes, one JSON per line
 * Each customer has <dir>/customers/<host>.json with the time of their last report,
 * so a rival crawled once can feed every customer's report with the changes they haven't seen yet.
 * The app uses a database behind the same methods (src/app-store.ts).
 */
export class FileStore implements Store {
  private static logWrites = new Map<string, Promise<unknown>>();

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
    const at = company.website.fetchedAt;
    await this.changeLog(company.host, changes.map((c) => ({ ...c, at })));
  }

  async changesSince(host: string, since?: string): Promise<LoggedChange[]> {
    return (await this.changeLog(host)).filter((c) => !since || c.at > since);
  }

  /** Serialize appends and retention rewrites for a host within this process. */
  private async changeLog(host: string, incoming: LoggedChange[] = []): Promise<LoggedChange[]> {
    const path = resolve(this.site(host), "changes.jsonl");
    const cutoff = Date.parse(chatgptAdsCutoff());
    const retained = (c: LoggedChange) => c.source !== "chatgpt" || Date.parse(c.at) >= cutoff;
    const entries = incoming.filter(retained);
    const update = (FileStore.logWrites.get(path) ?? Promise.resolve()).catch(() => {}).then(async () => {
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        text = "";
      }
      const rows = text.split("\n").filter(Boolean).map((line) => ({ line, change: JSON.parse(line) as LoggedChange }));
      const kept = rows.filter(({ change }) => retained(change));
      const lines = entries.map((c) => JSON.stringify(c));
      if (kept.length < rows.length) {
        const replacement = `${path}.${randomUUID()}.tmp`;
        try {
          await writeFile(replacement, [...kept.map(({ line }) => line), ...lines].map((line) => line + "\n").join(""));
          await rename(replacement, path);
        } finally {
          await rm(replacement, { force: true });
        }
      } else if (lines.length) {
        await appendFile(path, lines.join("\n") + "\n");
      }
      return [...kept.map(({ change }) => change), ...entries];
    });
    FileStore.logWrites.set(path, update);
    try {
      return await update;
    } finally {
      if (FileStore.logWrites.get(path) === update) FileStore.logWrites.delete(path);
    }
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
