import { describe, it, expect, vi, afterEach } from "vitest";
import { log, withTiming } from "@/lib/logger";

// ── Logger — PII redaction ─────────────────────────────────────────────────

describe("logger PII redaction", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("redacts email field", () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => lines.push(args[0] as string));

    log.info("test", { org_id: "org-1", email: "alice@example.com" } as Parameters<typeof log.info>[1] & { email: string });

    expect(lines.length).toBeGreaterThan(0);
    const parsed = JSON.parse(lines[0]!);
    expect(parsed.email).toBe("[REDACTED]");
    expect(parsed.msg).toBe("test");
  });

  it("redacts password field", () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => lines.push(args[0] as string));

    (log.info as (m: string, c?: Record<string, unknown>) => void)("test", { password: "supersecret" });

    const parsed = JSON.parse(lines[0]!);
    expect(parsed.password).toBe("[REDACTED]");
  });

  it("preserves non-PII fields", () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => lines.push(args[0] as string));

    log.info("vendor.created", { org_id: "org-1", vendor_name: "Acme" } as Parameters<typeof log.info>[1] & { vendor_name: string });

    const parsed = JSON.parse(lines[0]!);
    expect(parsed.vendor_name).toBe("Acme");
    expect(parsed.org_id).toBe("org-1");
  });

  it("includes level and timestamp fields", () => {
    const lines: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args) => lines.push(args[0] as string));

    log.warn("test warning");

    const parsed = JSON.parse(lines[0]!);
    expect(parsed.level).toBe("warn");
    expect(parsed.timestamp).toBeTruthy();
  });

  it("log.error writes to console.error", () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => lines.push(args[0] as string));

    log.error("something failed", { org_id: "org-1" });

    expect(lines.length).toBeGreaterThan(0);
    const parsed = JSON.parse(lines[0]!);
    expect(parsed.level).toBe("error");
  });

  it("does not throw when context is omitted", () => {
    expect(() => log.info("no context")).not.toThrow();
    expect(() => log.warn("no context")).not.toThrow();
    expect(() => log.error("no context")).not.toThrow();
  });
});

// ── withTiming wrapper ─────────────────────────────────────────────────────

describe("withTiming", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the wrapped function's result", async () => {
    const result = await withTiming("test.op", { org_id: "org-1" }, async () => 42);
    expect(result).toBe(42);
  });

  it("logs duration_ms after success", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => lines.push(args[0] as string));

    await withTiming("test.timed", { org_id: "org-1" }, async () => "done");

    const parsed = JSON.parse(lines[0]!);
    expect(typeof parsed.duration_ms).toBe("number");
    expect(parsed.duration_ms).toBeGreaterThanOrEqual(0);
    expect(parsed.msg).toBe("test.timed");
  });

  it("re-throws errors and logs them", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => lines.push(args[0] as string));

    await expect(
      withTiming("test.fail", { org_id: "org-1" }, async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");

    const parsed = JSON.parse(lines[0]!);
    expect(parsed.level).toBe("error");
    expect(parsed.error).toBe("boom");
  });
});
