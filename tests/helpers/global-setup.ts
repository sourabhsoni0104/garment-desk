import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Fresh SQLite database for every test run (never touches the dev database). */
export default function setup() {
  const name = process.env.TEST_DB ?? "test.db";
  const file = path.resolve(__dirname, `../../prisma/${name}`);
  for (const f of [file, `${file}-journal`]) if (fs.existsSync(f)) fs.rmSync(f);
  execSync("npx prisma db push --skip-generate", {
    env: { ...process.env, DATABASE_URL: `file:./${name}` },
    stdio: "ignore",
  });
}
