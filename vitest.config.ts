import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    expect: { requireAssertions: true },
    environment: "node",
    include: [
      "tests/**/*.{test,spec}.{ts,js}",
      "benchmarks/**/*.{test,spec}.{ts,js}",
    ],
    exclude: ["node_modules", "dist"],
    testTimeout: 10000,
  },
});
