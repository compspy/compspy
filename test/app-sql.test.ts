import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Runs the app's database rules (supabase/migrations) on a real Postgres and checks who can see and change what
// (supabase/test/app-test.sql). Needs psql and a database server: CI starts one; locally set APP_SQL_TEST=1 and
// the usual PGHOST, PGPORT, PGUSER (and PGPASSWORD) variables. Skipped otherwise.
const enabled = process.env.APP_SQL_TEST === "1";

function psql(args: string[], input?: string) {
  return execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-q", "-X", ...args], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
}

describe.skipIf(!enabled)("app database rules", () => {
  it("pass the checks in supabase/test/app-test.sql", () => {
    const db = `compspy_test_${process.pid}`;
    psql(["-d", "postgres", "-c", `drop database if exists ${db}`, "-c", `create database ${db}`]);
    try {
      psql(["-d", db, "-f", "supabase/test/supabase-stub.sql"]);
      for (const f of readdirSync("supabase/migrations").sort()) {
        // pg_cron isn't on a plain Postgres; the stub stands in for cron.schedule.
        const sql = readFileSync(`supabase/migrations/${f}`, "utf8").replace(/^create extension if not exists pg_(cron|net).*$/gm, "");
        psql(["-d", db], sql);
        psql(["-d", db], sql); // safe to run again
      }
      const out = psql(["-d", db, "-f", "supabase/test/app-test.sql"]);
      expect(out).toContain("ALL APP SQL CHECKS PASSED");
    } finally {
      psql(["-d", "postgres", "-c", `drop database if exists ${db}`]);
    }
  });
});
