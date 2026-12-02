// Every engine script the web app runs must be copied into the hosted build. (check.py was once left out: the hand
// editor and the spreadsheet upload then failed on the hosted site only, because tests run from the project folder.)
//   node tests/dockerfile-check.mjs
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
const root = new URL("../..", import.meta.url).pathname;
const docker = readFileSync(join(root, "Dockerfile"), "utf8");
const copied = new Set(docker.split("\n").filter((l) => /^COPY\s/.test(l) && !l.includes("--from")).flatMap((l) => l.trim().split(/\s+/).slice(1, -1)));
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const used = new Set(walk(join(root, "web/src")).filter((f) => /\.(ts|tsx)$/.test(f)).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/"([\w-]+\.py)"/g)].map((m) => m[1])));
let bad = 0;
for (const s of used) { const ok = copied.has(s); if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${s} is ${ok ? "" : "NOT "}copied into the hosted build`); }
for (const d of ["cadence"]) { const ok = copied.has(d); if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} the ${d}/ package is ${ok ? "" : "NOT "}copied`); }
process.exit(bad ? 1 : 0);
