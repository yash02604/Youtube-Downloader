// Full development dashboard regression, or production direct-media validation.
// The two live publisher tests are opt-in via --live-media.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const relative = process.platform === "win32" ? "Scripts/python.exe" : "bin/python";
const venv = [".release-venv", ".venv"].map(name => resolve("../..", name, relative)).find(existsSync);
const live = process.argv.includes("--live-media");
const production = live || process.argv.includes("--production");
const env = { ...process.env, DOWNLOADER_TEST_PYTHON: process.env.DOWNLOADER_TEST_PYTHON || venv || "python", DOWNLOADER_LOCAL_WEB: production ? "1" : "0", FRONTEND_SERVER_COMMAND: production ? "npm run start" : "npm run dev", DIRECT_MEDIA_LIVE_SMOKE: live ? "1" : "0" };
delete env.VERCEL;
// Production API_URL is same-origin. Build the explicit local-test rewrite first.
const build = production ? spawnSync(process.execPath, [resolve("node_modules/next/dist/bin/next"), "build", "--webpack"], { env, stdio: "inherit" }) : { status: 0 };
if (build.status !== 0) process.exitCode = build.status ?? 1;
else {
  // The legacy dashboard smoke uses its established direct-backend dev profile.
  const result = spawnSync(process.execPath, [resolve("node_modules/@playwright/test/cli.js"), "test", ...(production ? ["direct-media.spec.ts"] : [])], { env, stdio: "inherit" });
  process.exitCode = result.status ?? 1;
}