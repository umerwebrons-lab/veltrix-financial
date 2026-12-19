// Prints a one-time link to choose a new password, for servers without e-mail. Run it on the server.
// Usage: npm run reset-link -- --email person@example.com
import { parseArgs } from "node:util";
import { requestPasswordReset } from "@/lib/auth/service";

async function main() {
  const { values } = parseArgs({ options: { email: { type: "string" } } });
  if (!values.email) { console.error("Usage: npm run reset-link -- --email person@example.com"); process.exit(1); }
  const r = await requestPasswordReset(values.email);
  if (!r) { console.error("No active account with that address, or too many links in the last 15 minutes."); process.exit(1); }
  console.log(`New password link (valid 1 hour, single use). Give it to that person only:\n${(process.env["APP_URL"] ?? "http://localhost:3000").replace(/\/$/, "")}/reset-password/${r.token}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
