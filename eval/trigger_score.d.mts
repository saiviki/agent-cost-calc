// Type declarations for eval/trigger_score.mjs (imported by vitest tests).
export interface ScoredPrompt {
  selected: string[];
  invoked: string[];
  answered: boolean;
  crossHits: string[];
  contribution: "TP" | "FP" | "TN" | "FN";
}

export interface Expectation {
  expect: string;
  mustNot: string[];
}

export interface PromptEvent {
  item: {
    type?: string;
    command?: string;
    text?: string;
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

export interface Cell {
  TP: number;
  FP: number;
  TN: number;
  FN: number;
  precision: number | null;
  recall: number | null;
  defined: boolean;
  crossHits?: Record<string, number>;
}

export declare const SKILLS: Record<string, { id: string; skillDir: string; entryScripts: string[] }>;

export declare function scorePrompt(events: PromptEvent[], expectation: Expectation): ScoredPrompt;
export declare function cellKey(skillId: string, split: string, label: string): string;
export declare function aggregate(
  outcomes: Array<{ cell: string; contribution: "TP" | "FP" | "TN" | "FN"; crossHits?: string[] }>,
): Record<string, Cell>;
export declare function gateCheck(
  cells: Record<string, Cell>,
  requiredCells: string[],
  threshold?: number,
): { pass: boolean; failures: string[] };
