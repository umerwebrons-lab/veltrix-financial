import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Native/worker packages must load from node_modules, not from the bundle.
  serverExternalPackages: ["@electric-sql/pglite", "pg-boss", "nodemailer", "unpdf", "tesseract.js", "@napi-rs/canvas", "@tesseract.js-data/eng"],
  // Loaded dynamically at runtime (OCR worker, WASM core, language data), so file tracing can't see them.
  outputFileTracingIncludes: {
    "/**": [
      "./node_modules/tesseract.js/**/*", "./node_modules/tesseract.js-core/**/*", "./node_modules/@napi-rs/**/*",
      "./node_modules/{bmp-js,is-url,node-fetch,whatwg-url,tr46,webidl-conversions,regenerator-runtime,wasm-feature-detect,zlibjs}/**/*", // what tesseract.js needs
      "./node_modules/@tesseract.js-data/eng/{index.js,package.json}", "./node_modules/@tesseract.js-data/eng/4.0.0/**/*",
    ],
  },
  // Never ship local data, secrets or test output with a build, whatever tracing finds.
  outputFileTracingExcludes: { "/**": ["./.data/**/*", "./.env*", "./src/**/*", "./docs/**/*", "./infra/**/*", "./test-results/**/*", "./playwright-report/**/*"] },
  experimental: {
    // Uploads are sent one file per request, up to 15 MB (MAX_UPLOAD_BYTES) plus form overhead.
    serverActions: { bodySizeLimit: "17mb" },
    // Default is 10 MB; anything larger would be silently truncated before reaching the action.
    proxyClientMaxBodySize: "17mb",
  },
};

export default nextConfig;
