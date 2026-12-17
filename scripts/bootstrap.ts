// Creates an organization and prints a one-time owner invitation link.
// Usage: npm run bootstrap -- --org "Acme Ltd" --slug acme --email owner@acme.com [--currency USD] [--timezone Asia/Karachi]
import { parseArgs } from "node:util";
import { bootstrapOrganization } from "@/lib/auth/service";

async function main() {
  const { values } = parseArgs({ options: {
    org: { type: "string" }, slug: { type: "string" }, email: { type: "string" },
    currency: { type: "string", default: "USD" }, timezone: { type: "string", default: "UTC" },
  }});
  if (!values.org || !values.slug || !values.email) {
    console.error('Usage: npm run bootstrap -- --org "Name" --slug name --email owner@example.com');
    process.exit(1);
  }
  const { inviteToken } = await bootstrapOrganization({
    name: values.org, slug: values.slug, ownerEmail: values.email, baseCurrency: values.currency, timezone: values.timezone,
  });
  const base = process.env["APP_URL"] ?? "http://localhost:3000";
  console.log(`Organization created. Owner invitation (valid 7 days, single use):\n${base}/invite/${inviteToken}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
