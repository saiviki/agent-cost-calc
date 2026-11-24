import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSession } from "../../skill/lite/scripts/parser.mjs";
import { priceUsage, cacheHitRate, loadPricing } from "../../skill/lite/scripts/pricing.mjs";
import { buildReport } from "../../skill/lite/scripts/report.mjs";

const FIXTURES = join(__dirname, "..", "fixtures");
const expected = JSON.parse(
  readFileSync(join(__dirname, "..", "expected", "oracle-expected.json"), "utf-8"),
);

const read = (fixture: string, file = "session.jsonl") =>
  readFileSync(join(FIXTURES, fixture, file), "utf-8");

describe("parseSession", () => {
  it("F01 ordinary: sums the 3 assistant records, skips result/user lines", () => {
    const s = parseSession(read("F01-ordinary"));
    expect(s.records).toHaveLength(3);
    expect(s.totals).toEqual({ input: 4100, output: 990, cacheRead: 2300, cacheWrite: 700 });
    expect(s.malformedLines).toBe(0);
  });

  it("F02 streamed records counted once (final record per message id)", () => {
    const s = parseSession(read("F02-streamed-dedup"));
    expect(s.records).toHaveLength(2);
    expect(s.totals).toEqual({ input: 1500, output: 200, cacheRead: 400, cacheWrite: 0 });
    const first = s.records.find((r) => r.messageId === "msg_f02a");
    expect(first?.output).toBe(80);
  });

  it("F03 mixed models: per-model totals and observed models recorded", () => {
    const s = parseSession(read("F03-mixed-models"));
    expect(s.totals).toEqual({ input: 2400, output: 600, cacheRead: 1700, cacheWrite: 200 });
    const byModel = Object.fromEntries(s.records.map((r) => [r.messageId, r.model]));
    expect(byModel).toEqual({
      msg_f03s: "claude-sonnet-4-6",
      msg_f03h: "claude-haiku-4-5",
      msg_f03o: "claude-opus-4-7",
    });
  });

  it("F04 preserves cache-write duration tiers", () => {
    const s = parseSession(read("F04-cache-tiers"));
    expect(s.totals.cacheWrite).toBe(800);
    expect(s.cacheWriteDurations).toEqual({
      ephemeral_5m_input_tokens: 600,
      ephemeral_1h_input_tokens: 200,
    });
  });

  it("F05 missing usage: records without usage excluded and disclosed", () => {
    const s = parseSession(read("F05-missing-usage"));
    expect(s.totals).toEqual({ input: 400, output: 100, cacheRead: 0, cacheWrite: 0 });
    expect(s.recordsWithoutUsage).toBe(3);
    expect(s.limitations.some((l) => l.toLowerCase().includes("without usage"))).toBe(true);
  });

  it("F06 malformed + truncated lines skipped and disclosed", () => {
    const s = parseSession(read("F06-malformed-truncated"));
    expect(s.records).toHaveLength(2);
    expect(s.totals).toEqual({ input: 400, output: 100, cacheRead: 0, cacheWrite: 0 });
    expect(s.malformedLines).toBe(2);
    expect(s.limitations.length).toBeGreaterThan(0);
  });

  it("F07 unknown model recorded, tokens kept", () => {
    const s = parseSession(read("F07-unknown-model"));
    expect(s.totals.input).toBe(1500);
    const rep = buildReport(s, loadPricing());
    expect(rep.unknownModels).toEqual(["claude-future-9"]);
  });

  it("F09 empty log throws a visible no-usage error", () => {
    expect(() => parseSession(read("F09-empty-log"))).toThrow(/no usage records/i);
  });
});

describe("pricing", () => {
  it("exposes the dated models.dev snapshot with provenance", () => {
    const p = loadPricing();
    expect(p.snapshot.fetchedAt).toBe("2026-08-16T14:38:35.901Z");
    expect(p.snapshot.source).toBe("models.dev /catalog.json");
    expect(p.snapshot.sourceEndpoint).toBe("https://models.dev/catalog.json");
  });

  it("F01 sonnet hand-calculated buckets (6 dp)", () => {
    const p = loadPricing();
    const m = p.byId("claude-sonnet-4-6");
    const c = priceUsage(m, { input: 4100, output: 990, cacheRead: 2300, cacheWrite: 700 });
    expect(c.input).toBeCloseTo(0.0123, 9);
    expect(c.output).toBeCloseTo(0.01485, 9);
    expect(c.cacheRead).toBeCloseTo(0.00069, 9);
    expect(c.cacheWrite).toBeCloseTo(0.002625, 9);
    expect(c.total).toBeCloseTo(0.030465, 9);
  });

  it("F03 per-model hand-calculated costs", () => {
    const p = loadPricing();
    const sonnet = priceUsage(p.byId("claude-sonnet-4-6"), { input: 800, output: 200, cacheRead: 1200, cacheWrite: 0 });
    const haiku = priceUsage(p.byId("claude-haiku-4-5"), { input: 600, output: 100, cacheRead: 0, cacheWrite: 200 });
    const opus = priceUsage(p.byId("claude-opus-4-7"), { input: 1000, output: 300, cacheRead: 500, cacheWrite: 0 });
    expect(sonnet.total).toBeCloseTo(0.00576, 9);
    expect(haiku.total).toBeCloseTo(0.00135, 9);
    expect(opus.total).toBeCloseTo(0.01275, 9);
  });

  it("unknown model resolves to nothing — unsupported stays UNKNOWN, never 0", () => {
    const p = loadPricing();
    expect(p.byId("claude-future-9")).toBeUndefined();
  });
});

describe("cacheHitRate", () => {
  it("measured denominator: cacheRead / (input + cacheRead + cacheWrite)", () => {
    expect(cacheHitRate({ input: 4100, output: 990, cacheRead: 2300, cacheWrite: 700 })).toBeCloseTo(2300 / 7100, 12);
    expect(cacheHitRate({ input: 1200, output: 300, cacheRead: 4000, cacheWrite: 800 })).toBeCloseTo(2 / 3, 12);
    expect(cacheHitRate({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })).toBe(0);
  });
});

describe("buildReport", () => {
  it("F01 report matches oracle totals, cache hit and session cost", () => {
    const s = parseSession(read("F01-ordinary"));
    const rep = buildReport(s, loadPricing());
    expect(rep.totals).toEqual({ input: 4100, output: 990, cacheRead: 2300, cacheWrite: 700 });
    expect(rep.cacheHitRate).toBeCloseTo(expected["F01-ordinary"].cacheHitRate, 6);
    expect(rep.cacheDenominator).toBe(7100);
    expect(rep.sessionCostUsd).toBe(0.03);
    expect(rep.pricingSnapshot.fetchedAt).toBe("2026-08-16T14:38:35.901Z");
  });

  it("F07 partial: unknown model leaves session cost null with limitation", () => {
    const s = parseSession(read("F07-unknown-model"));
    const rep = buildReport(s, loadPricing()) as unknown as {
      sessionCostUsd: number | null;
      unknownModels: string[];
      models: Record<string, { totalUsd?: number; supported: boolean }>;
      limitations: string[];
    };
    expect(rep.sessionCostUsd).toBeNull();
    expect(rep.unknownModels).toEqual(["claude-future-9"]);
    expect(rep.models["claude-sonnet-4-6"].totalUsd).toBeCloseTo(0.006, 9);
    expect(rep.limitations.join(" ").toLowerCase()).toContain("unknown");
  });

  it("F08 explicit selection: only the selected file's records", () => {
    const s = parseSession(read("F08-explicit-selection", "session-alpha.jsonl"));
    const rep = buildReport(s, loadPricing());
    expect(rep.totals.input).toBe(2000);
    expect(rep.sessionCostUsd).toBe(0.01);
  });
});
