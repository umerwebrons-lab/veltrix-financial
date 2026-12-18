import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    exclude: ["**/node_modules/**", "**/.next/**", "**/e2e/**", "**/*.spec.ts"],
    env: {
      // Synthetic test-only key (32 zero bytes). Never used outside tests.
      APP_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
      "server-only": resolve(__dirname, "./src/tests/helpers/empty.ts"),
    },
  },
});
