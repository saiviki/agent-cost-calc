// Type declarations for eval/trigger_runner.mjs (imported by vitest tests).
import type { Expectation, ScoredPrompt } from "./trigger_score.d.mts";

export interface Prompt {
  id: string;
  text: string;
}

export interface PlanEntry {
  scenario: string;
  agent: string;
  kind: "positive" | "negative";
  prompt: Prompt;
  expectation: Expectation;
  sandbox: string;
  stageFiles: Array<{ from: string; to: string }>;
}

export interface Plan {
  scenario: string;
  agent: string;
  seed: number;
  entries: PlanEntry[];
}

export declare const SCENARIOS: Record<string, { skillsInstalled: string[] }>;

export declare function resolveExpectations(
  scenario: string,
  prompts: {
    litePos: Prompt[];
    liteNeg: Prompt[];
    paidPos: Prompt[];
    paidNeg: Prompt[];
  },
): Record<string, Expectation>;

export declare function buildPlan(opts: {
  scenario: string;
  agent: string;
  workBase: string;
  seed: number;
  limit?: number;
}): Plan;

export declare function stageSandbox(entry: PlanEntry, root: string): void;

export declare function attributeToCells(
  outcome: ScoredPrompt,
  expectation: Expectation,
  split: string,
): Array<{ cell: string; contribution: "TP" | "FP" | "TN" | "FN" }>;

export declare function runPool<T>(jobs: Array<() => Promise<T>>, concurrency: number): Promise<Array<{ ok: true; value: T } | { ok: false; error: string }>>;
