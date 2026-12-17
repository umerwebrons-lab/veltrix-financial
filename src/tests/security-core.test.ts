import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword, passwordPolicyError, encryptSecret, decryptSecret, sha256, safeEqual } from "@/lib/security/crypto";
import { base32Encode, base32Decode, hotp, totp, verifyTotp, generateTotpSecret } from "@/lib/security/totp";
import { hasPermission, assignableRoles, ROLES, PERMISSIONS } from "@/lib/rbac";
import { sanitizeText, sanitizeCurrencyCode, requireUuid, sanitizePagination } from "@/lib/security/validation";

describe("password hashing", () => {
  it("verifies correct and rejects wrong passwords", async () => {
    const h = await hashPassword("Correct-Horse-9");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("Correct-Horse-9", h)).toBe(true);
    expect(await verifyPassword("correct-horse-9", h)).toBe(false);
  });
  it("produces unique salts", async () => {
    expect(await hashPassword("Same-Password-1")).not.toBe(await hashPassword("Same-Password-1"));
  });
  it("returns false for missing or malformed hashes", async () => {
    expect(await verifyPassword("x", null)).toBe(false);
    expect(await verifyPassword("x", "md5$abc")).toBe(false);
  });
  it("enforces policy", () => {
    expect(passwordPolicyError("short")).toMatch(/12/);
    expect(passwordPolicyError("alllowercaseletters")).toMatch(/three/);
    expect(passwordPolicyError("Good-Password-123")).toBeNull();
  });
});

describe("secret encryption", () => {
  it("round-trips and detects tampering", () => {
    const enc = encryptSecret("JBSWY3DPEHPK3PXP");
    expect(enc).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decryptSecret(enc)).toBe("JBSWY3DPEHPK3PXP");
    const parts = enc.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });
  it("hash/compare helpers", () => {
    expect(sha256("a")).toHaveLength(64);
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "ab")).toBe(false);
  });
});

describe("TOTP (RFC 6238)", () => {
  // RFC 4226 Appendix D test vectors, secret "12345678901234567890".
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  it("matches RFC 4226 HOTP vectors", () => {
    expect(["755224", "287082", "359152", "969429", "338314"]).toEqual([0, 1, 2, 3, 4].map((c) => hotp(secret, c)));
  });
  it("matches RFC 6238 SHA-1 vector at T=59s (8-digit 94287082 → 6-digit 287082)", () => {
    expect(totp(secret, 59_000)).toBe("287082");
  });
  it("accepts ±1 step drift only", () => {
    const now = 1_700_000_000_000;
    expect(verifyTotp(secret, totp(secret, now - 30_000), now)).not.toBeNull();
    expect(verifyTotp(secret, totp(secret, now + 30_000), now)).not.toBeNull();
    expect(verifyTotp(secret, totp(secret, now - 90_000), now)).toBeNull();
    expect(verifyTotp(secret, "abcdef", now)).toBeNull();
  });
  it("base32 round-trips", () => {
    const s = generateTotpSecret();
    expect(base32Encode(base32Decode(s))).toBe(s);
  });
});

describe("RBAC", () => {
  it("owner holds every permission", () => {
    for (const p of PERMISSIONS) expect(hasPermission("owner", p)).toBe(true);
  });
  it("finance_admin cannot change org settings or AI budgets", () => {
    expect(hasPermission("finance_admin", "settings:write")).toBe(false);
    expect(hasPermission("finance_admin", "ai:manage")).toBe(false);
    expect(hasPermission("finance_admin", "payment:verify")).toBe(true);
  });
  it("operators record but cannot verify payments or approve invoices", () => {
    expect(hasPermission("finance_operator", "payment:write")).toBe(true);
    expect(hasPermission("finance_operator", "payment:verify")).toBe(false);
    expect(hasPermission("finance_operator", "invoice:approve")).toBe(false);
  });
  it("auditor is read-only plus export/audit", () => {
    for (const p of PERMISSIONS.filter((x) => x.endsWith(":write") || x.endsWith(":verify") || x.endsWith(":approve"))) {
      expect(hasPermission("auditor", p)).toBe(false);
    }
    expect(hasPermission("auditor", "audit:read")).toBe(true);
  });
  it("viewer cannot see payments or invoices", () => {
    expect(hasPermission("viewer", "payment:read")).toBe(false);
    expect(hasPermission("viewer", "invoice:read")).toBe(false);
  });
  it("only owner/finance_admin can invite, and nobody but owner can grant owner", () => {
    expect(assignableRoles("owner")).toContain("owner");
    expect(assignableRoles("finance_admin")).not.toContain("owner");
    for (const r of ROLES.filter((x) => x !== "owner" && x !== "finance_admin")) expect(assignableRoles(r)).toEqual([]);
  });
});

describe("validation helpers", () => {
  it("sanitizes text and codes", () => {
    expect(sanitizeText("<b>Hi</b>\u0007")).toBe("Hi");
    expect(sanitizeCurrencyCode("usd")).toBe("USD");
    expect(() => sanitizeCurrencyCode("US")).toThrow();
    expect(() => requireUuid("nope")).toThrow();
    expect(sanitizePagination("-5", "100000")).toEqual({ page: 1, limit: 200 });
  });
});
