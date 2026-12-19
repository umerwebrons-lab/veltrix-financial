// Packs a finished `next build` into ./release: the server, its files, and the command-line tools as single files.
// The hosting account then needs no npm install and no build, which shared hosting has too little memory for.
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { build } from "esbuild";

const out = "release";
const EXTERNAL = ["@napi-rs/canvas", "tesseract.js", "@tesseract.js-data/eng", "unpdf"];
if (!existsSync(".next/standalone/server.js")) throw new Error("Run `npm run build` first.");
rmSync(out, { recursive: true, force: true });
cpSync(".next/standalone", out, { recursive: true });
cpSync(".next/static", `${out}/.next/static`, { recursive: true });
cpSync("public", `${out}/public`, { recursive: true });
// The build keeps only the files the web server was seen to load, and the OCR packages load more at run time.
// So take these packages whole, with everything they depend on.
const copied = new Set();
function take(name) {
  if (copied.has(name) || !existsSync(`node_modules/${name}/package.json`)) return;
  copied.add(name);
  cpSync(`node_modules/${name}`, `${out}/node_modules/${name}`, { recursive: true });
  Object.keys(JSON.parse(readFileSync(`node_modules/${name}/package.json`, "utf8")).dependencies ?? {}).forEach(take);
}
EXTERNAL.forEach(take);
cpSync("src/db/migrations", `${out}/src/db/migrations`, { recursive: true });
await build({
  entryPoints: { migrate: "scripts/migrate.ts", bootstrap: "scripts/bootstrap.ts", "reset-link": "scripts/reset-link.ts", jobs: "src/workers/run-once.ts" },
  outdir: `${out}/bin`, outExtension: { ".js": ".cjs" },
  bundle: true, platform: "node", format: "cjs", target: "node22", conditions: ["react-server"], logLevel: "warning",
  // Native code, or files they load by path, so these stay in node_modules.
  external: EXTERNAL,
});
cpSync("infra/cpanel/app.js", `${out}/infra/app.js`);
