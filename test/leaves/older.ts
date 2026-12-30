/** A server is updated on another day than its apps, so one of 2.3.1 has to read what they send, as this one does. */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Kept } from "./receiver.ts";

const root = join(import.meta.dir, "../..");
const TAG = "v2.3.1";
/** Beside what is installed here, since it needs nothing else. */
const older = join(root, "node_modules/.cache/vigie", TAG);
function takeOut() {
  if (existsSync(join(older, "server"))) return;
  mkdirSync(older, { recursive: true });
  const { success, stderr } = Bun.spawnSync(["sh", "-c", `git rev-parse -q --verify ${TAG} > /dev/null || git fetch -q --depth 1 origin tag ${TAG}; git archive ${TAG} server sdk cli package.json tsconfig.json | tar -x -C "${older}"`], { cwd: root });
  if (!success) throw new Error(`The code of ${TAG} is not here: ${stderr}`);
}

export type Rows = { signal: string; rows: unknown }[];
export async function readBy(sent: Kept["sent"]): Promise<{ older: Rows; now: Rows }> {
  takeOut();
  const folder = mkdtempSync(join(tmpdir(), "vigie-rows-"));
  try {
    const file = join(folder, "sent.json");
    await Bun.write(file, JSON.stringify(sent.map(({ bytes, ...about }) => ({ ...about, text: bytes.toBase64() }))));
    const rows = async (server: string, name: string) => {
      const reads = Bun.spawn([process.execPath, join(import.meta.dir, "rows.ts"), server, file], { env: { ...process.env, VIGIE_DATA_DIR: join(folder, name) }, stderr: "pipe" });
      const [said, wrong] = await Promise.all([new Response(reads.stdout).text(), new Response(reads.stderr).text()]);
      if (await reads.exited) throw new Error(wrong);
      return JSON.parse(said) as Rows;
    };
    const [then, now] = await Promise.all([rows(older, "older"), rows(root, "now")]);
    return { older: then, now };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
