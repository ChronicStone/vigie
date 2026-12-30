import { readFileSync } from "node:fs";
import { join } from "node:path";
import { version } from "../../package.json";
import { config } from "../config.ts";

/** The newer version that `deploy/update.sh` found the last time it looked. Vigie itself asks nobody, so it knows of none before that. */
export function newerVersion(running = version) {
  try {
    const found = readFileSync(join(config.dataDir, "newest-version"), "utf8").trim();
    return /^\d+\.\d+\.\d+$/.test(found) && Bun.semver.order(found, running) > 0 ? found : null;
  } catch {
    return null;
  }
}
