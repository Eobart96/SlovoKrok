// Build the server frontend: NEXT_PUBLIC_APP_MODE=server, Next standalone,
// then place the standalone server.js at the frontend root for the launcher.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const frontend = dirname(fileURLToPath(import.meta.url));
process.env.NEXT_PUBLIC_APP_MODE = "server";
process.env.NEXT_TELEMETRY_DISABLED = "1";

const nextBin = join(frontend, "node_modules", "next", "dist", "bin", "next");
if (!existsSync(nextBin)) {
  console.error("Next CLI not found. Run npm ci first.");
  process.exit(1);
}
const result = spawnSync(process.execPath, [nextBin, "build"], {
  cwd: frontend,
  stdio: "inherit",
  env: process.env,
});
if (result.status !== 0) process.exit(result.status ?? 1);

const standaloneServer = join(frontend, ".next", "standalone", "server.js");
if (!existsSync(standaloneServer)) {
  console.error("Standalone server.js is missing after the build.");
  process.exit(1);
}
copyFileSync(standaloneServer, join(frontend, "server.js"));
console.log("FRONTEND_SERVER_BUILD_OK");
