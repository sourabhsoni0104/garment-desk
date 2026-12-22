import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": path.resolve(__dirname, "tests/helpers/empty.ts"),
    },
  },
  test: {
    environment: "node",
    globalSetup: ["tests/helpers/global-setup.ts"],
    setupFiles: ["tests/helpers/next-mocks.ts"],
    fileParallelism: false, // tests share one SQLite file
    testTimeout: 30_000,
    env: {
      // One connection: SQLite allows a single writer, and waiting writers block Prisma's worker threads.
      // On a machine with few cores (GitHub's runners) that starves the one holding the lock and times out.
      // Production runs on Postgres, which doesn't have this limit.
      // TEST_DB lets shards run side by side, each on its own file.
      DATABASE_URL: `file:./${process.env.TEST_DB ?? "test.db"}?connection_limit=1`,
      LOOM_PROVIDER: "offline",
      HIBP_DISABLED: "1",
      WHATSAPP_APP_SECRET: "test-app-secret",
      WHATSAPP_VERIFY_TOKEN: "test-verify-token",
      NODE_ENV: "test",
    },
  },
});
