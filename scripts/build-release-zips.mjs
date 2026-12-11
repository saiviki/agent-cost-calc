#!/usr/bin/env node
// PER-97 E2 — build the two release ZIPs (Real Agent Cost Lite + Paid).
//
//   node scripts/build-release-zips.mjs --out <dir>
//
// Produces, inside <dir>:
//   real-agent-cost-lite-0.1.0-e1.zip   — Lite pack: extracts to one dir
//                                         real-agent-cost-lite/
//   real-agent-cost-paid-0.1.0-e2.zip   — Paid pack: extracts to
//                                         real-agent-cost-paid/ + lite/
//                                         (the lite engine tree — paid
//                                         scripts import ../../lite/scripts/*
//                                         exactly as they do in the repo,
//                                         where the packs are siblings under
//                                         skill/. No source rewriting.)
//   SHA256SUMS                          — sha256 of both ZIPs
//
// Each ZIP carries a generated manifest.json (in the pack dir) listing every
// other file in the ZIP with its sha256, paths relative to the ZIP root.
//
// Determinism: file mtimes are pinned to SOURCE_DATE_EPOCH (default: the
// bundled snapshot's fetchedAt, so the ZIP dates carry price provenance) and
// Info-ZIP honors SOURCE_DATE_EPOCH; entries are added in sorted order and
// build order never affects content. Two runs over the same tree are
// byte-identical. No checkout files are modified; everything is staged in a
// temp dir.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync, utimesSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

const PACKS = [
  {
    zip: "real-agent-cost-lite",
    top: "real-agent-cost-lite",
    version: "0.1.0-e1",
    skill: path.join(ROOT, "skill", "lite"),
  },
  {
    zip: "real-agent-cost-paid",
    top: "real-agent-cost-paid",
    version: "0.1.0-e2",
    skill: path.join(ROOT, "skill", "paid"),
    // Paid scripts import "../../lite/scripts/*.mjs" and pricing.mjs resolves
    // "../data/pricing.generated.json" relative to itself. Ship the lite
    // engine tree as a sibling of the pack inside the ZIP so those specifiers
    // resolve exactly as in the checkout.
    engineTree: { top: "lite", skill: path.join(ROOT, "skill", "lite") },
  },
];

function parseArgs(argv) {
  const out = { out: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") out.out = argv[++i];
  }
  if (!out.out) {
    console.error("usage: node scripts/build-release-zips.mjs --out <dir>");
    process.exit(2);
  }
  return out;
}

function snapshotEpoch() {
  const env = process.env.SOURCE_DATE_EPOCH;
  if (env && /^\d+$/.test(env)) return Number(env);
  const snap = JSON.parse(readFileSync(path.join(ROOT, "skill", "lite", "data", "pricing.generated.json"), "utf8"));
  return Math.floor(new Date(snap.fetchedAt).getTime() / 1000);
}

function listFiles(dir) {
  const acc = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else acc.push(p);
    }
  };
  walk(dir);
  return acc;
}

function sha256File(p) {
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

function copyTree(srcDir, dstDir) {
  mkdirSync(dstDir, { recursive: true });
  for (const f of listFiles(srcDir)) {
    const target = path.join(dstDir, path.relative(srcDir, f));
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(f, target);
  }
}

function pinTimes(root, epoch) {
  utimesSync(root, epoch, epoch);
  for (const e of readdirSync(root, { withFileTypes: true })) {
    const p = path.join(root, e.name);
    utimesSync(p, epoch, epoch);
    if (e.isDirectory()) pinTimes(p, epoch);
  }
}

// Stage one pack (SKILL.md + scripts/ + data/) into <stageRoot>/<top>/.
function stagePackTree(pack, stageRoot, epoch) {
  const root = path.join(stageRoot, pack.top);
  mkdirSync(root, { recursive: true });
  copyFileSync(path.join(pack.skill, "SKILL.md"), path.join(root, "SKILL.md"));
  for (const sub of ["scripts", "data"]) {
    const src = path.join(pack.skill, sub);
    if (!statSync(src, { throwIfNoEntry: false })?.isDirectory()) continue;
    copyTree(src, path.join(root, sub));
  }
  return root;
}

function stageAll(pack, stageRoot, epoch) {
  // Main pack tree.
  const packRoot = stagePackTree(pack, stageRoot, epoch);

  // Engine tree for the paid ZIP (scripts/ + data/ only — no SKILL.md, the
  // engine is payload, not an installable skill).
  if (pack.engineTree) {
    const engRoot = path.join(stageRoot, pack.engineTree.top);
    mkdirSync(engRoot, { recursive: true });
    for (const sub of ["scripts", "data"]) {
      const src = path.join(pack.engineTree.skill, sub);
      if (!statSync(src, { throwIfNoEntry: false })?.isDirectory()) continue;
      copyTree(src, path.join(engRoot, sub));
    }
    // Hygiene: the engine tree carries only scripts/ and data/.
    for (const e of readdirSync(engRoot, { withFileTypes: true })) {
      if (e.name !== "scripts" && e.name !== "data") {
        throw new Error(`hygiene violation in engine tree: unexpected entry ${e.name}`);
      }
    }
  }

  // Hygiene gate for the pack tree: nothing outside SKILL.md /
  // manifest.json / scripts/ / data/.
  const allowed = new Set(["SKILL.md", "manifest.json", "scripts", "data"]);
  for (const e of readdirSync(packRoot, { withFileTypes: true })) {
    if (!allowed.has(e.name)) {
      throw new Error(`hygiene violation in staged pack ${pack.top}: unexpected entry ${e.name}`);
    }
  }

  // Pin mtimes across the whole staged ZIP tree for deterministic archives.
  for (const top of readdirSync(stageRoot, { withFileTypes: true })) {
    pinTimes(path.join(stageRoot, top.name), epoch);
  }

  // Manifest: every file in the ZIP except manifest.json itself, sorted,
  // paths relative to the ZIP root, with sha256.
  const files = listFiles(stageRoot)
    .map((p) => ({ path: path.relative(stageRoot, p), sha256: sha256File(p) }))
    .filter((f) => f.path !== path.join(pack.top, "manifest.json"))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const manifest = {
    pack: pack.zip,
    product: pack.top,
    version: pack.version,
    builtFrom: "saiviki/agent-cost-calc",
    offline: true,
    telemetry: "none",
    engine: pack.engineTree
      ? `sibling ${pack.engineTree.top}/ tree inside this ZIP (self-contained; same files as the Lite pack engine)`
      : "bundled",
    files,
  };
  writeFileSync(path.join(packRoot, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  utimesSync(path.join(packRoot, "manifest.json"), epoch, epoch);
}

function buildZip(stageRoot, tops, zipPath, epoch) {
  const rels = listFiles(stageRoot).map((p) => path.relative(stageRoot, p)).sort();
  const res = spawnSync("zip", ["-q", "-X", "-r", path.resolve(zipPath), ...tops], {
    cwd: stageRoot,
    encoding: "utf8",
    env: { ...process.env, SOURCE_DATE_EPOCH: String(epoch) },
    timeout: 60_000,
  });
  if (res.status !== 0) {
    throw new Error(`zip exited ${res.status}: ${res.stderr}`);
  }
}

function main() {
  const { out } = parseArgs(process.argv.slice(2));
  const epoch = snapshotEpoch();
  mkdirSync(out, { recursive: true });
  const stage = mkdtempSync(path.join(tmpdir(), "relstage-"));
  try {
    const zips = [];
    for (const pack of PACKS) {
      stageAll(pack, stage, epoch);
      const zipPath = path.join(out, `${pack.zip}-${pack.version}.zip`);
      buildZip(stage, [pack.top, ...(pack.engineTree ? [pack.engineTree.top] : [])], zipPath, epoch);
      zips.push(zipPath);
      rmSync(stage, { recursive: true, force: true });
      mkdirSync(stage, { recursive: true });
    }
    // SHA256SUMS over the ZIPs.
    const lines = zips
      .sort()
      .map((z) => `${sha256File(z)}  ${path.basename(z)}`)
      .join("\n");
    writeFileSync(path.join(out, "SHA256SUMS"), lines + "\n");
    for (const z of zips) {
      console.log(`${path.basename(z)}  ${statSync(z).size} bytes`);
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

main();
