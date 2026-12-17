// Input validation helpers (defence in depth; primary validation is Zod at each action boundary).

/** Strip HTML tags and control characters from a string. */
export function sanitizeText(input: string): string {
  return input
    .replace(/<[^>]*>/g, "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim();
}

/** Sanitise a currency code (3 uppercase alpha chars only). */
export function sanitizeCurrencyCode(code: string): string {
  const upper = code.toUpperCase().replace(/[^A-Z]/g, "");
  if (upper.length !== 3) throw new Error("Invalid currency code");
  return upper;
}

/** Validate and return a UUID string or throw. */
export function requireUuid(value: string, field = "id"): string {
  const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(value)) throw new Error(`Invalid UUID for field: ${field}`);
  return value;
}

/** Clamp a numeric page/limit to safe bounds. */
export function sanitizePagination(
  page: unknown,
  limit: unknown,
  maxLimit = 200
): { page: number; limit: number } {
  const p = Math.max(1, Math.floor(Number(page) || 1));
  const l = Math.min(maxLimit, Math.max(1, Math.floor(Number(limit) || 50)));
  return { page: p, limit: l };
}

export const isUuid = (value: string | undefined | null): value is string =>
  !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
