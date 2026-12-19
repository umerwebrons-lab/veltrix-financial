/* eslint-disable @typescript-eslint/no-require-imports -- cPanel loads this file as plain CommonJS */
// Startup file for cPanel's "Setup Node.js App". It only finds the live release, so updates never have to touch this folder.
const fs = require("node:fs"), path = require("node:path");
const home = process.env.VELTRIX_HOME || path.join(require("node:os").homedir(), "veltrix");
process.loadEnvFile(path.join(home, "shared", ".env"));
process.env.NODE_ENV = "production";
// The real path, not the link: a running process keeps its own release while the next one is switched in.
const release = fs.realpathSync(path.join(home, "current"));
process.env.VELTRIX_RELEASE = path.basename(release);
require(path.join(release, "server.js"));
