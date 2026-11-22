import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CompanySnapshot, Snapshot } from "./types.js";

/**
 * Snapshots live as JSON files: <dir>/<host>/<timestamp>.json, one per company per run.
 * Per-company files let several clients share the same rival without re-fetching history.
 * The app will swap this for a database behind the same two functions.
 */
export class FileStore {
  constructor(private dir = "data/snapshots") {}

  async latest(host: string): Promise<CompanySnapshot | undefined> {
    const d = join(this.dir, safe(host));
    let files: string[];
    try {
      files = (await readdir(d)).filter((f) => f.endsWith(".json")).sort();
    } catch {
      return undefined;
    }
    const last = files.at(-1);
    return last ? (JSON.parse(await readFile(join(d, last), "utf8")) as CompanySnapshot) : undefined;
  }

  async save(snapshot: Snapshot): Promise<void> {
    const stamp = snapshot.createdAt.replace(/[:.]/g, "-");
    for (const c of [snapshot.self, ...snapshot.rivals]) {
      const d = join(this.dir, safe(c.host));
      await mkdir(d, { recursive: true });
      await writeFile(join(d, `${stamp}.json`), JSON.stringify(c, null, 2));
    }
  }
}

/** Hosts can carry a port ("shop.bg:8080"); ':' is not allowed in Windows file names. */
const safe = (host: string) => host.replace(/[^a-z0-9.-]/gi, "_");
