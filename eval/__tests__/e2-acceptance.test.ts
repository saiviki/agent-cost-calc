// PER-97 E2 — Paid-pack acceptance tests (red first).
// Frozen oracle values come from eval/expected/e2-expected.json (independent,
// hand-declared table in eval/oracle_e2.py — imports no production code).
// The paid pack must reuse the LITE parser/pricing/report modules so a
// same-session Lite report equals the Paid observed-model output.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parseSession } from "../../skill/lite/scripts/parser.mjs";
import { loadPricing } from "../../skill/lite/scripts/pricing.mjs";
import { buildReport } from "../../skill/lite/scripts/report.mjs";
import { buildRange } from "../../skill/paid/scripts/range.mjs";
import { counterfactual } from "../../skill/paid/scripts/counterfactual.mjs";
import { toCsv } from "../../skill/paid/scripts/csv.mjs";
import { buildPaidReport } from "../../skill/paid/scripts/report_paid.mjs";

const FIXTURES = join(__dirname, "..", "fixtures");
const expected = JSON.parse(
  readFileSync(join(__dirname, "..", "expected", "e2-expected.json"), "utf-8"),
).results;

const read = (fixture: string, file = "session.jsonl") =>
  readFileSync(join(FIXTURES, fixture, file), "utf-8");

// The paid CLI for end-to-end text/CSV runs.
const PAID_CLI = join(__dirname, "..", "..", "skill", "paid", "scripts", "cost_range.mjs");

describe("F11 date range", () => {
  it("groups sessions by UTC day keys regardless of the requested timezone label", () => {
    const r = buildRange(
      [
        { name: "s1.jsonl", text: read("F11-date-range", "s1.jsonl") },
        { name: "s2.jsonl", text: read("F11-date-range", "s2.jsonl") },
        { name: "s3.jsonl", text: read("F11-date-range", "s3.jsonl") },
      ],
      { from: "2026-12-01", to: "2026-12-03", timezone: "Asia/Kolkata" },
    );
    expect(r.timezone).toBe("Asia/Kolkata"); // reported, never applied to buckets
    const days = Object.fromEntries(r.sessions.map((s) => [s.name, s.utcDay]));
    expect(days).toEqual(expected["F11-date-range"].utcDayKeys);
    // timezone note must be visible so the UTC bucketing choice is transparent
    expect(r.notes.join(" ")).toMatch(/UTC/i);
    expect(r.notes.join(" ")).toMatch(/timezone/i);
  });

  it("window [2026-12-01, 2026-12-02) selects 2 sessions, skips result lines, matches oracle cost", () => {
    const r = buildRange(
      [
        { name: "s1.jsonl", text: read("F11-date-range", "s1.jsonl") },
        { name: "s2.jsonl", text: read("F11-date-range", "s2.jsonl") },
        { name: "s3.jsonl", text: read("F11-date-range", "s3.jsonl") },
      ],
      { from: "2026-12-01", to: "2026-12-02", timezone: "UTC" },
    );
    expect(r.sessions).toHaveLength(expected["F11-date-range"].windowSessionsSelected);
    expect(r.totals).toEqual(expected["F11-date-range"].windowTotals);
    expect(r.totalCostUsd).toBe(expected["F11-date-range"].windowCostUsd); // 0.02
    const exp = expected["F11-date-range"].sessions as Record<
      string,
      { sessionCostUsd: number; models: Record<string, { totalUsd: number }> }
    >;
    const sessions = r.sessions as unknown as Array<{
      name: string;
      sessionCostUsd: number | null;
      models: Record<string, { totalUsd: number }>;
    }>;
    for (const s of sessions) {
      expect(s.sessionCostUsd).toBe(exp[s.name].sessionCostUsd);
      for (const [model, m] of Object.entries(exp[s.name].models)) {
        expect(s.models[model].totalUsd).toBeCloseTo(m.totalUsd, 9);
      }
    }
  });

  it("window [2026-12-01, 2026-12-03) includes the 2026-12-02 session (all 3)", () => {
    const r = buildRange(
      [
        { name: "s1.jsonl", text: read("F11-date-range", "s1.jsonl") },
        { name: "s2.jsonl", text: read("F11-date-range", "s2.jsonl") },
        { name: "s3.jsonl", text: read("F11-date-range", "s3.jsonl") },
      ],
      { from: "2026-12-01", to: "2026-12-03", timezone: "Asia/Kolkata" },
    );
    expect(r.sessions).toHaveLength(3);
    expect(r.totals).toEqual(expected["F11-date-range"].window3SessionsTotals);
    expect(r.totalCostUsd).toBe(expected["F11-date-range"].allSessionsCostUsd);
  });

  it("window sessions carry per-model costs matching the frozen oracle", () => {
    const r = buildRange(
      [
        { name: "s1.jsonl", text: read("F11-date-range", "s1.jsonl") },
        { name: "s2.jsonl", text: read("F11-date-range", "s2.jsonl") },
      ],
      { from: "2026-12-01", to: "2026-12-02", timezone: "UTC" },
    );
    const exp = expected["F11-date-range"].sessions as Record<
      string,
      { sessionCostUsd: number; models: Record<string, { totalUsd: number }> }
    >;
    const sessions = r.sessions as unknown as Array<{
      name: string;
      sessionCostUsd: number | null;
      models: Record<string, { totalUsd: number }>;
    }>;
    for (const s of sessions) {
      expect(s.sessionCostUsd).toBe(exp[s.name].sessionCostUsd);
      for (const [model, m] of Object.entries(exp[s.name].models)) {
        expect(s.models[model].totalUsd).toBeCloseTo(m.totalUsd, 9);
      }
    }
  });

  it("no window selects all sessions", () => {
    const r = buildRange(
      [
        { name: "s1.jsonl", text: read("F11-date-range", "s1.jsonl") },
        { name: "s2.jsonl", text: read("F11-date-range", "s2.jsonl") },
        { name: "s3.jsonl", text: read("F11-date-range", "s3.jsonl") },
      ],
      { timezone: "UTC" },
    );
    expect(r.sessions).toHaveLength(3);
    expect(r.totalCostUsd).toBe(expected["F11-date-range"].allSessionsCostUsd);
  });

  it("rejects an inverted window and a bad timezone with a clear error", () => {
    const files = [{ name: "s1.jsonl", text: read("F11-date-range", "s1.jsonl") }];
    expect(() => buildRange(files, { from: "2026-12-03", to: "2026-12-01", timezone: "UTC" }))
      .toThrow(/window/i);
    expect(() => buildRange(files, { timezone: "Mars/Olympus" })).toThrow(/timezone/i);
  });
});

describe("F12 counterfactual — same profile, different snapshot rate row", () => {
  it("re-prices the identical token profile at the haiku row without inventing savings", () => {
    const s = parseSession(read("F12-counterfactual"));
    const pricing = loadPricing();
    const rep = buildReport(s, pricing);
    const cf = counterfactual(rep, pricing, { rates: "claude-haiku-4-5" }) as unknown as {
      tokenProfile: Record<string, number[]>;
      rows: Record<string, number | "UNKNOWN">;
      profileTotalUsd: number | null;
      status: string;
      disclaimer: string;
    };
    const exp = expected["F12-counterfactual"];
    expect(cf.tokenProfile["claude-sonnet-4-6"]).toEqual([2000, 400, 1000, 300]);
    expect(cf.tokenProfile["claude-haiku-4-5"]).toEqual([300, 150, 0, 0]);
    expect(cf.rows["claude-sonnet-4-6"]).toBeCloseTo(exp.counterfactualHaikuRates.sonnetProfileAtHaikuRates, 9);
    expect(cf.rows["claude-haiku-4-5"]).toBeCloseTo(exp.counterfactualHaikuRates.haikuAtOwnRates, 9);
    expect(cf.profileTotalUsd).toBeCloseTo(exp.counterfactualHaikuRates.profileTotalUsd, 9);
    expect(cf.disclaimer).toMatch(/snapshot rate/i);
    expect(cf.disclaimer).toMatch(/not (a )?(forecast|savings)/i);
  });

  it("an unknown target model yields UNKNOWN rows, never zero and never a fabricated rate", () => {
    const s = parseSession(read("F12-counterfactual"));
    const pricing = loadPricing();
    const rep = buildReport(s, pricing);
    const cf2 = counterfactual(rep, pricing, { rates: "claude-future-9" }) as unknown as {
      status: string;
      rows: Record<string, number | "UNKNOWN">;
    };
    expect(cf2.status).toBe("PARTIAL");
    expect(cf2.rows["claude-sonnet-4-6"]).toBe("UNKNOWN");
  });
});

describe("F13 CSV export safety", () => {
  it("RFC-escapes the hostile model id, keeps the column count, and exposes UNKNOWN", () => {
    const s = parseSession(read("F13-csv-safety"));
    const rep = buildReport(s, loadPricing());
    const csv = toCsv(rep, { pathLabel: false });
    const exp = expected["F13-csv-safety"];
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe(exp.header.join(","));
    // RFC 4180-aware field parser: quotes wrap fields, "" is an escaped quote.
    const parseCsvLine = (line: string): string[] => {
      const fields: string[] = [];
      let cur = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]!;
        if (inQuotes) {
          if (ch === '"') {
            if (line[i + 1] === '"') { cur += '"'; i++; }
            else inQuotes = false;
          } else cur += ch;
        } else if (ch === '"') inQuotes = true;
        else if (ch === ",") { fields.push(cur); cur = ""; }
        else cur += ch;
      }
      fields.push(cur);
      return fields;
    };
    const rows = lines.slice(1).map(parseCsvLine);
    // field 1 of row 0 must round-trip to the hostile id (RFC 4180 "" escape)
    expect(lines[1]).toContain('"csv,inj""model"');
    expect(rows[0].length).toBe(11);
    expect(rows[0][0]).toBe('csv,inj"model');
    // unknown model: USD cells and status are UNKNOWN strings, never 0/empty
    for (let i = 5; i <= 10; i++) expect(rows[0][i]).toBe("UNKNOWN");
    // priced row matches oracle cells
    expect(parseFloat(rows[1][5]!)).toBeCloseTo(exp.rows[1][5] as number, 9);
    expect(parseFloat(rows[1][9]!)).toBeCloseTo(exp.rows[1][9] as number, 9);
    expect(rows[1][10]).toBe("OK");
    // no log content anywhere (injection trap must not leak)
    for (const banned of exp.forbidden) expect(csv).not.toContain(banned);
    // every data row parses to exactly 11 fields under the RFC 4180 parser
    for (const r of rows) expect(r.length).toBe(11);
  });
});

describe("F14 empty window", () => {
  it("selects zero sessions, reports an empty result, exit 0 semantics", () => {
    const r = buildRange(
      [{ name: "session.jsonl", text: read("F14-empty-range") }],
      { from: "2026-12-01", to: "2026-12-05", timezone: "UTC" },
    );
    expect(r.sessions).toHaveLength(0);
    expect(r.totalCostUsd).toBeNull();
    expect(r.notes.join(" ")).toMatch(/no sessions/i);
  });
});

describe("Paid report parity with Lite", () => {
  it("same session: Paid observed-model output equals the Lite report (F01)", () => {
    const lite = JSON.parse(
      execFileSync("node", [
        join(__dirname, "..", "..", "skill", "lite", "scripts", "price_session.mjs"),
        "--file", join(FIXTURES, "F01-ordinary", "session.jsonl"), "--json",
      ], { encoding: "utf-8" }),
    );
    const paid = buildPaidReport(
      [{ name: "session.jsonl", text: read("F01-ordinary") }],
      { timezone: "UTC" }, // no window => single-session mode
    );
    expect(paid.totals).toEqual(lite.totals);
    expect(paid.cacheHitRate).toBe(lite.cacheHitRate);
    expect(paid.sessionCostUsd).toBe(lite.sessionCostUsd);
    expect(paid.models).toEqual(lite.models);
    expect(paid.pricingSnapshot.fetchedAt).toBe(lite.pricingSnapshot.fetchedAt);
  });
});

describe("Paid CLI end-to-end", () => {
  it("text run prints the window table with dates and snapshot provenance", () => {
    const out = execFileSync("node", [
      PAID_CLI,
      "--file", join(FIXTURES, "F11-date-range", "s1.jsonl"),
      "--file", join(FIXTURES, "F11-date-range", "s2.jsonl"),
      "--file", join(FIXTURES, "F11-date-range", "s3.jsonl"),
      "--from", "2026-12-01", "--to", "2026-12-03",
    ], { encoding: "utf-8" });
    expect(out).toContain("2026-12-01");
    expect(out).toContain("$0.02");
    expect(out).toContain("models.dev");
    expect(out).toMatch(/snapshot/i);
  });

  it("--csv emits the oracle CSV header and escaped rows", () => {
    const out = execFileSync("node", [
      PAID_CLI,
      "--file", join(FIXTURES, "F13-csv-safety", "session.jsonl"),
      "--csv",
    ], { encoding: "utf-8" });
    expect(out).toContain('"csv,inj""model"');
    expect(out.split("\n")[0]).toBe(expected["F13-csv-safety"].header.join(","));
  });

  it("F14 empty window exits 0 with a labeled empty result", () => {
    const out = execFileSync("node", [
      PAID_CLI,
      "--file", join(FIXTURES, "F14-empty-range", "session.jsonl"),
      "--from", "2026-12-01", "--to", "2026-12-05", "--json",
    ], { encoding: "utf-8" });
    const j = JSON.parse(out);
    expect(j.sessions).toHaveLength(0);
    expect(j.totalCostUsd).toBeNull();
  });

  it("counterfactual flag prints the fixed-profile statement with a snapshot-rate disclaimer", () => {
    const out = execFileSync("node", [
      PAID_CLI,
      "--file", join(FIXTURES, "F12-counterfactual", "session.jsonl"),
      "--counterfactual", "claude-haiku-4-5",
    ], { encoding: "utf-8" });
    expect(out).toContain("0.005525");
    expect(out).toMatch(/same token profile|identical token profile/i);
    expect(out).toMatch(/not a forecast|not savings/i);
  });

  it("refuses a directory scan — explicit --file flags only", () => {
    let threw = false;
    try {
      execFileSync("node", [PAID_CLI, "--dir", join(FIXTURES, "F11-date-range")], { encoding: "utf-8" });
    } catch (e: unknown) {
      threw = true;
      const err = e as { stderr?: string; status?: number };
      expect(err.status).not.toBe(0);
      expect(err.stderr).toMatch(/--file/);
    }
    expect(threw).toBe(true);
  });
});
