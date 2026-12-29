import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "m2a-tests-"));
const outfile = path.join(dir, "engine.test.mjs");

try {
  await build({
    entryPoints: ["tests/engine.test.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
  });
  const res = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
  process.exitCode = res.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
