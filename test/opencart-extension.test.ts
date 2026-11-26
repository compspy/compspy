import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-ignore plain JS module shared with Vercel
import { handleAiPlugin, opencartZip } from "../site/lib/ai-plugin.js";

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const KEY = "cd".repeat(32);

describe("CompSpy AI OpenCart extension", () => {
  it.skipIf(!has("php"))("patches the header safely, keeps llms.txt up to date and never touches what is not its own", async () => {
    const port = 18000 + (process.pid % 1000);
    const server = spawn("php", ["-S", `127.0.0.1:${port}`, "test/opencart/fixtures/router.php"], { stdio: "ignore" });
    try {
      await new Promise((r) => setTimeout(r, 400));
      expect(execFileSync("php", ["test/opencart/extension-test.php", String(port)], { encoding: "utf8" })).toContain("ALL OPENCART CHECKS PASSED");
    } finally {
      server.kill();
    }
  });

  it.skipIf(!has("unzip") || !has("php"))("hands out an .ocmod.zip with the key inside", () => {
    const dir = mkdtempSync(join(tmpdir(), "cs-oc-"));
    writeFileSync(join(dir, "e.zip"), opencartZip(KEY));
    execFileSync("unzip", ["-q", "e.zip"], { cwd: dir });
    for (const f of ["compspy_ai.php", "compspy_ai_key.php"]) execFileSync("php", ["-l", join(dir, "upload/system/library", f)], { stdio: "ignore" });
    expect(readFileSync(join(dir, "upload/system/library/compspy_ai_key.php"), "utf8")).toContain(`return '${KEY}';`);
    expect(readFileSync(join(dir, "install.xml"), "utf8")).toBe(readFileSync("opencart/compspy-ai/install.xml", "utf8"));
    const res = handleAiPlugin(new Request(`https://compspy.com/api/ai-plugin?key=${KEY}&platform=opencart`));
    expect(res.headers.get("content-disposition")).toContain("compspy-ai.ocmod.zip");
  });
});
