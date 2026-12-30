/** Which image deploy/install.sh takes. Docker is made up here: test/update runs both scripts on a real one. */
import { afterAll, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "vigie-install-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const RELEASED = "ghcr.io/chronicstone/vigie";

let count = 0;
/** A checkout of 2.4.0, what is in its .env, and whether the registry has the image. */
function server({ env, has = true }: { env?: string; has?: boolean }) {
  const at = join(root, String(count++));
  mkdirSync(join(at, "deploy"), { recursive: true });
  mkdirSync(join(at, "bin"));
  copyFileSync(join(import.meta.dir, "../../deploy/install.sh"), join(at, "deploy/install.sh"));
  writeFileSync(join(at, "package.json"), `{\n  "name": "vigie",\n  "version": "2.4.0",\n  "type": "module"\n}\n`);
  writeFileSync(join(at, "Dockerfile"), "");
  if (env !== undefined) writeFileSync(join(at, "deploy/.env"), env);
  writeFileSync(join(at, "bin/docker"), `#!/bin/sh\necho "$*" >> "${at}/asked"\ncase "$*" in "image inspect"*) exit 1 ;; pull*) exit ${has ? 0 : 1} ;; esac\n`, { mode: 0o755 });
  return (...args: string[]) => {
    writeFileSync(join(at, "asked"), "");
    const { exitCode, stdout } = Bun.spawnSync(["sh", join(at, "deploy/install.sh"), ...args], { env: { ...process.env, PATH: `${join(at, "bin")}:${process.env.PATH}` } });
    const asked = readFileSync(join(at, "asked"), "utf8");
    const kept = readFileSync(join(at, "deploy/.env"), "utf8");
    return { code: exitCode, said: stdout.toString(), kept, image: kept.match(/^VIGIE_IMAGE=.*$/gm)?.join(), pulls: asked.match(/^pull .+$/m)?.[0], builds: asked.includes("compose build vigie") };
  };
}

test("a new server takes the image of the release it was installed from, and stays there", () => {
  const install = server({});
  expect(install()).toMatchObject({ code: 0, image: `VIGIE_IMAGE=${RELEASED}:2.4.0`, pulls: `pull ${RELEASED}:2.4.0`, builds: false });
  const first = install().kept;
  expect(install().kept).toBe(first);
  // To move it to a domain changes nothing else.
  expect(install("--domain", "vigie.example.com")).toMatchObject({ image: `VIGIE_IMAGE=${RELEASED}:2.4.0`, builds: false });
});

test("a server from before, which built its own, takes the image and keeps its secrets", () => {
  const install = server({ env: "CLICKHOUSE_PASSWORD=mine\nVIGIE_PUBLIC_URL=http://localhost:4310" });
  expect(install()).toMatchObject({ code: 0, kept: `CLICKHOUSE_PASSWORD=mine\nVIGIE_PUBLIC_URL=http://localhost:4310\nVIGIE_IMAGE=${RELEASED}:2.4.0\n`, builds: false });
});

test("the version that update.sh wrote is not changed by the files of another one", () => {
  const { image, said } = server({ env: `VIGIE_IMAGE=${RELEASED}:2.3.9\n` })();
  // The usual case, some updates later: the checkout is the old one.
  expect(server({ env: `VIGIE_IMAGE=${RELEASED}:2.10.0\n` })().said).not.toContain("stays at");
  expect([image, said.includes("Vigie stays at 2.3.9. To go to 2.4.0: deploy/update.sh 2.4.0")]).toEqual([`VIGIE_IMAGE=${RELEASED}:2.3.9`, true]);
});

test("it builds when asked, or when the image of this source is not out", () => {
  const asked = server({});
  expect(asked("--build")).toMatchObject({ code: 0, image: "VIGIE_IMAGE=vigie:local", pulls: undefined, builds: true });
  expect(asked()).toMatchObject({ image: "VIGIE_IMAGE=vigie:local", builds: true });
  expect(server({ has: false })()).toMatchObject({ code: 0, image: "VIGIE_IMAGE=vigie:local", builds: true });
  // Somebody's own registry that does not answer is no reason to run something else.
  expect(server({ has: false, env: "VIGIE_IMAGE=registry.example.com/vigie:2.4.0\n" })()).toMatchObject({ code: 1, image: "VIGIE_IMAGE=registry.example.com/vigie:2.4.0", builds: false });
});
