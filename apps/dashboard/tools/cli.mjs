// Command-line plumbing shared by the proof and screenshot tools: --key value parsing, an elapsed-time logger and the
// backend / spacetime CLI paths with a spawn wrapper.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const args = process.argv.slice(2);
export const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};

export const t0 = Date.now();
export const log = (m) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s] ${m}`);

export const BACKEND = process.env.CLAURA_BACKEND ?? fileURLToPath(new URL("../../../backend", import.meta.url));
export const SPACETIME = process.env.SPACETIME ?? "spacetime";
export const sh = (cmd, a, o = {}) => spawnSync(cmd, a, { encoding: "utf8", env: { ...process.env, NODE_USE_SYSTEM_CA: undefined }, ...o });
