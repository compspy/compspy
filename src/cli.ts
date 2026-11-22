#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runSnapshot } from "./engine.js";
import { FileStore } from "./store.js";
import type { Branding } from "./types.js";

const HELP = `Usage: compspy snapshot <your-site> --rivals <site>,<site> [options]

Options:
  --rivals, -r     Comma-separated rival sites (required)
  --brand, -b      JSON file with agency branding (name, logoUrl, ink, accent, paper, footer, preparedFor)
  --out, -o        Folder for the HTML report (default: reports)
  --data           Folder for saved snapshots (default: data/snapshots)
  --max-pages      Most product pages to open per site without a product feed (default: 40)
`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      rivals: { type: "string", short: "r" },
      brand: { type: "string", short: "b" },
      out: { type: "string", short: "o", default: "reports" },
      data: { type: "string", default: "data/snapshots" },
      "max-pages": { type: "string", default: "40" },
      help: { type: "boolean", short: "h" },
    },
  });
  // Accept both "compspy snapshot site" and "compspy site".
  const args = positionals[0] === "snapshot" ? positionals.slice(1) : positionals;
  const site = args[0];
  const rivals = (values.rivals ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (values.help || !site || !rivals.length) {
    console.log(HELP);
    process.exit(values.help ? 0 : 1);
  }

  const branding = values.brand ? (JSON.parse(await readFile(values.brand, "utf8")) as Partial<Branding>) : undefined;
  const started = Date.now();
  const { snapshot, changes, html, firstRun } = await runSnapshot({
    site,
    rivals,
    branding,
    store: new FileStore(values.data),
    maxProductPages: Number(values["max-pages"]),
  });

  await mkdir(values.out!, { recursive: true });
  const file = join(values.out!, `${snapshot.self.host.replace(/[^a-z0-9.-]/gi, "_")}-${snapshot.createdAt.slice(0, 16).replace(/[T:]/g, "-")}.html`);
  await writeFile(file, html);

  for (const c of [snapshot.self, ...snapshot.rivals]) {
    const w = c.website;
    console.log(`${c.host.padEnd(32)} ${w.ok ? `${w.products.length} products (${w.productSource}), ${w.promos.length} promos` : `failed: ${w.error}`}`);
  }
  console.log(`${firstRun ? "First snapshot, nothing to compare yet." : `${changes.length} changes since last run.`} Report: ${file} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
