import { unstable_cache } from "next/cache";

const DASHBOARD_TTL = 60; // seconds
const REPORT_TTL = 60;

/**
 * Wrap a data-fetching function with Next.js unstable_cache using an
 * org-scoped key so orgs never see each other's cached data.
 */
export function cachedOrgQuery<TArgs extends unknown[], TReturn>(
  fn: (...args: TArgs) => Promise<TReturn>,
  baseKey: string,
  ttl = DASHBOARD_TTL
): (...args: TArgs) => Promise<TReturn> {
  // unstable_cache tags are static; we include orgId in the keyParts array.
  return (...args: TArgs): Promise<TReturn> => {
    const orgId = (args[0] as { organizationId?: string })?.organizationId
      ?? (typeof args[0] === "string" ? args[0] : "unknown");

    return unstable_cache(
      () => fn(...args),
      [`${baseKey}:${orgId}`, ...args.map(String)],
      { revalidate: ttl, tags: [`org:${orgId}`, baseKey] }
    )();
  };
}

/**
 * Build a cache-tag name for org-scoped invalidation.
 * Call revalidateTag(orgCacheTag(orgId)) to bust all org caches.
 */
export function orgCacheTag(organizationId: string): string {
  return `org:${organizationId}`;
}

export { DASHBOARD_TTL, REPORT_TTL };
