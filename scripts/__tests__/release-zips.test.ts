import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, existsSync, readdirSync, readFileSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Release-ZIP contract tests (E2 deliverable).
 *
 * `node scripts/build-release-zips.mjs --out <dir>` must produce two clean,
 * deterministic ZIPs — one per pack (real-agent-cost-lite, real-agent-cost-paid)
 * — each with a manifest.json containing sha256 digests for every packed file,
 * plus a top-level SHA256SUMS file covering the ZIPs. Extracted packs must run
 * offline with Lite/Paid parity (the observed deny-network check over the same
 * extracted packs lives in eval/offline_guard_release.py).
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function build(outDir: string): { zips: string[]; sums: string } {
  const p = spawnSync("node", [path.join(ROOT, "scripts", "build-release-zips.mjs"), "--out", outDir], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (p.status !== 0) {
    throw new Error(`build-release-zips exited ${p.status}\nstdout: ${p.stdout}\nstderr: ${p.stderr}`);
  }
  const zips = readdirSync(outDir)
    .filter((f) => f.endsWith(".zip"))
    .sort()
    .map((f) => path.join(outDir, f));
  const sums = readFileSync(path.join(outDir, "SHA256SUMS"), "utf8");
  return { zips, sums };
}

function unzipTo(zip: string, dir: string): string {
  const p = spawnSync("unzip", ["-q", zip, "-d", dir], { encoding: "utf8" });
  if (p.status !== 0) throw new Error(`unzip failed: ${p.stderr}`);
  const entries = readdirSync(dir).filter((e) => !e.startsWith("."));
  if (entries.length < 1) throw new Error(`nothing extracted from ${zip}`);
  return dir;
}

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

describe("release zips", () => {
  it("builds exactly two zips (lite, paid) plus SHA256SUMS, deterministically", () => {
    const a = mkdtempSync(path.join(tmpdir(), "rel-a-"));
    const b = mkdtempSync(path.join(tmpdir(), "rel-b-"));
    try {
      const first = build(a);
      const second = build(b);
      expect(first.zips).toHaveLength(2);
      expect(first.zips.map((z) => path.basename(z))).toEqual([
        "real-agent-cost-lite-0.1.0-e1.zip",
        "real-agent-cost-paid-0.1.0-e2.zip",
      ]);
      // Byte-deterministic rebuild.
      expect(readFileSync(first.zips[0]).equals(readFileSync(second.zips[0]))).toBe(true);
      expect(readFileSync(first.zips[1]).equals(readFileSync(second.zips[1]))).toBe(true);
      // SHA256SUMS covers both zips and verifies.
      const names = first.zips.map((z) => path.basename(z));
      for (const n of names) expect(first.sums).toContain(n);
      const check = spawnSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: a, encoding: "utf8" });
      expect(check.status).toBe(0);
    } finally {
      rmSync(a, { recursive: true, force: true });
      rmSync(b, { recursive: true, force: true });
    }
  });

  it("each zip extracts to a hygienic pack with SKILL.md, scripts, data, manifest with sha256s", () => {
    const out = mkdtempSync(path.join(tmpdir(), "rel-c-"));
    try {
      build(out);
      const paid = unzipTo(path.join(out, "real-agent-cost-paid-0.1.0-e2.zip"), path.join(out, "x-paid"));
      const lite = unzipTo(path.join(out, "real-agent-cost-lite-0.1.0-e1.zip"), path.join(out, "x-lite"));

      // Paid ZIP layout: the pack dir plus its sibling lite/ engine tree.
      expect(readdirSync(paid).sort()).toEqual(["lite", "real-agent-cost-paid"]);
      expect(readdirSync(path.join(lite)).sort()).toEqual(["real-agent-cost-lite"]);
      expect(existsSync(path.join(paid, "lite", "scripts", "parser.mjs"))).toBe(true);
      expect(existsSync(path.join(paid, "lite", "data", "pricing.generated.json"))).toBe(true);
      // Engine tree carries no SKILL.md — payload, not an installable skill.
      expect(existsSync(path.join(paid, "lite", "SKILL.md"))).toBe(false);

      for (const pack of [path.join(lite, "real-agent-cost-lite"), path.join(paid, "real-agent-cost-paid")]) {
        expect(existsSync(path.join(pack, "SKILL.md"))).toBe(true);
        expect(existsSync(path.join(pack, "manifest.json"))).toBe(true);
        expect(readdirSync(path.join(pack, "scripts")).length).toBeGreaterThan(0);

        // Manifest: every file in the ZIP (walked from the ZIP root — manifest
        // paths are ZIP-root-relative) except manifest.json itself.
        const manifest = JSON.parse(readFileSync(path.join(pack, "manifest.json"), "utf8"));
        expect(typeof manifest.pack).toBe("string");
        expect(typeof manifest.version).toBe("string");
        expect(manifest.files).toBeInstanceOf(Array);
        const zipRoot = path.dirname(pack);
        const listed = new Set<string>(manifest.files.map((f: { path: string }) => f.path));
        const actual: string[] = [];
        const walk = (d: string) => {
          for (const e of readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else actual.push(path.relative(zipRoot, p));
          }
        };
        walk(zipRoot);
        for (const f of actual) if (f !== path.join(path.basename(pack), "manifest.json")) expect(listed.has(f), `manifest missing ${f}`).toBe(true);
        for (const f of manifest.files as Array<{ path: string; sha256: string }>) {
          expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
          expect(sha256(readFileSync(path.join(zipRoot, f.path)))).toBe(f.sha256);
        }
        // Public distribution hygiene: ZIP-root entries only under the pack
        // dir (SKILL.md/manifest.json/scripts/data inside it) or the engine
        // tree (paid ZIP: lite/scripts + lite/data).
        expect(actual.every((f) => /^real-agent-cost-(lite|paid)\/(SKILL\.md|manifest\.json|(scripts|data)\/)/.test(f) || /^lite\/(scripts|data)\//.test(f), JSON.stringify(actual))).toBe(true);
        for (const f of actual) {
          expect(f).not.toMatch(/\.test\.|\.spec\.|tests\.json|__tests__/);
        }
        // The pricing snapshot must ship somewhere in every pack (offline claim).
        expect(actual.some((f) => f.endsWith("pricing.generated.json")), `${pack} missing pricing snapshot`).toBe(true);
      }

      // Paid pack ships the range/counterfactual/CSV helpers; lite must not.
      const paidScripts = readdirSync(path.join(paid, "real-agent-cost-paid", "scripts"));
      for (const s of ["cost_range.mjs", "csv.mjs", "counterfactual.mjs", "range.mjs", "report_paid.mjs", "compare_invoice.mjs"]) {
        expect(paidScripts, `paid pack missing ${s}`).toContain(s);
      }
      const liteScripts = readdirSync(path.join(lite, "real-agent-cost-lite", "scripts"));
      for (const s of ["cost_range.mjs", "csv.mjs", "counterfactual.mjs", "range.mjs", "report_paid.mjs", "compare_invoice.mjs"]) {
        expect(liteScripts, `lite pack must not ship ${s}`).not.toContain(s);
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("extracted packs run offline end-to-end with Lite/Paid parity", () => {
    const out = mkdtempSync(path.join(tmpdir(), "rel-d-"));
    try {
      build(out);
      const paid = unzipTo(path.join(out, "real-agent-cost-paid-0.1.0-e2.zip"), path.join(out, "x-paid"));
      const lite = unzipTo(path.join(out, "real-agent-cost-lite-0.1.0-e1.zip"), path.join(out, "x-lite"));
      const f01 = path.join(ROOT, "eval", "fixtures", "F01-ordinary", "session.jsonl");

      const liteRun = spawnSync("node", [path.join(lite, "real-agent-cost-lite", "scripts", "price_session.mjs"), "--file", f01], { encoding: "utf8", timeout: 60_000 });
      expect(liteRun.status).toBe(0);
      expect(liteRun.stdout).toContain("$0.03");

      const paidRun = spawnSync("node", [path.join(paid, "real-agent-cost-paid", "scripts", "cost_range.mjs"), "--file", f01], { encoding: "utf8", timeout: 60_000 });
      expect(paidRun.status).toBe(0);
      expect(paidRun.stdout).toContain("$0.03");

      // Parity on the same file, from extracted packs: the core costing keys
      // (the observed-model output) must be exactly equal — same definition
      // the committed acceptance harness uses (paid adds only envelope keys
      // mode/files).
      const paidJson = spawnSync("node", [path.join(paid, "real-agent-cost-paid", "scripts", "cost_range.mjs"), "--file", f01, "--json"], { encoding: "utf8", timeout: 60_000 });
      expect(paidJson.status).toBe(0);
      const liteJson = spawnSync("node", [path.join(lite, "real-agent-cost-lite", "scripts", "price_session.mjs"), "--file", f01, "--json"], { encoding: "utf8", timeout: 60_000 });
      expect(liteJson.status).toBe(0);
      const coreKeys = ["totals", "cacheHitRate", "sessionCostUsd", "models", "pricingSnapshot"] as const;
      const lj = JSON.parse(liteJson.stdout) as Record<string, unknown>;
      const pj = JSON.parse(paidJson.stdout) as Record<string, unknown>;
      for (const k of coreKeys) expect(pj[k], `parity key ${k}`).toEqual(lj[k]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
