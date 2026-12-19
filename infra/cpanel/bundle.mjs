// Packs a finished `next build` into ./release: the server, its files, and the command-line tools as single files.
// The hosting account then needs no npm install and no build, which shared hosting has too little memory for.
import { cpSync, existsSync, rmSync } from "node:fs";
import { build } from "esbuild";

const out = "release";
const EXTERNAL = ["@napi-rs/canvas", "tesseract.js", "@tesseract.js-data/eng", "unpdf"];
if (!existsSync(".next/standalone/server.js")) throw new Error("Run `npm run build` first.");
rmSync(out, { recursive: true, force: true });
cpSync(".next/standalone", out, { recursive: true });
cpSync(".next/static", `${out}/.next/static`, { recursive: true });
cpSync("public", `${out}/public`, { recursive: true });
// The build keeps only the files the web server loads. The jobs may load others (CommonJS instead of ES modules), so take whole packages.
for (const p of EXTERNAL) cpSync(`node_modules/${p}`, `${out}/node_modules/${p}`, { recursive: true });
cpSync("src/db/migrations", `${out}/src/db/migrations`, { recursive: true });
await build({
  entryPoints: { migrate: "scripts/migrate.ts", bootstrap: "scripts/bootstrap.ts", "reset-link": "scripts/reset-link.ts", jobs: "src/workers/run-once.ts" },
  outdir: `${out}/bin`, outExtension: { ".js": ".cjs" },
  bundle: true, platform: "node", format: "cjs", target: "node22", conditions: ["react-server"], logLevel: "warning",
  // Native code, or files they load by path, so these stay in node_modules.
  external: EXTERNAL,
});
cpSync("infra/cpanel/app.js", `${out}/infra/app.js`);
