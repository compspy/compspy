import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-ignore plain JS modules shared with Vercel
import { buildPluginModule } from "../scripts/wp-build.mjs";
// @ts-ignore
import { handleAiPlugin, pluginZip } from "../site/lib/ai-plugin.js";

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const KEY = "ab".repeat(32);

describe("CompSpy AI WordPress plugin", () => {
  it("keeps site/lib/wp-plugin-files.js in step with wordpress/compspy-ai (run npm run wp:build)", () => {
    expect(readFileSync("site/lib/wp-plugin-files.js", "utf8")).toBe(buildPluginModule());
  });

  it.skipIf(!has("php"))("works against stand-ins for WordPress", () => {
    expect(execFileSync("php", ["test/wordpress/plugin-test.php"], { encoding: "utf8" })).toContain("ALL PLUGIN CHECKS PASSED");
  });

  it.skipIf(!has("unzip") || !has("php"))("hands out a valid zip with the key inside", () => {
    const dir = mkdtempSync(join(tmpdir(), "cs-wp-"));
    writeFileSync(join(dir, "p.zip"), pluginZip(KEY));
    execFileSync("unzip", ["-q", "p.zip"], { cwd: dir });
    for (const f of ["compspy-ai.php", "uninstall.php", "site-key.php"]) execFileSync("php", ["-l", join(dir, "compspy-ai", f)], { stdio: "ignore" });
    expect(readFileSync(join(dir, "compspy-ai", "site-key.php"), "utf8")).toContain(`return '${KEY}';`);
    expect(readFileSync(join(dir, "compspy-ai", "compspy-ai.php"), "utf8")).toBe(readFileSync("wordpress/compspy-ai/compspy-ai.php", "utf8"));
  });

  it("refuses anything that isn't a site key", async () => {
    expect(handleAiPlugin(new Request("https://compspy.com/api/ai-plugin?key=x';phpinfo();//")).status).toBe(404);
    const ok = handleAiPlugin(new Request(`https://compspy.com/api/ai-plugin?key=${KEY}`));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-disposition")).toContain("compspy-ai.zip");
    expect(new Uint8Array(await ok.arrayBuffer()).slice(0, 4)).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
  });
});
