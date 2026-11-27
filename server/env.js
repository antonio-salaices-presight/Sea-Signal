// Loads .env files into process.env (without overriding variables already set). Imported first by
// index.js so every module below sees the values. Reads the project root .env, then server/.env.
// Kept tiny to avoid a dependency for KEY=value lines.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const loadedEnvFiles = [];
for (const file of [path.join(here, "../.env"), path.join(here, ".env")]) {
  if (!fs.existsSync(file)) continue;
  loadedEnvFiles.push(path.relative(path.join(here, ".."), file));
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
