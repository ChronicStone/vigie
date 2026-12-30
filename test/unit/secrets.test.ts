import { expect, test } from "bun:test";
import { $ } from "bun";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import manifest from "../../packages/cli/package.json";

/** Everything git would take: what it has, and what a careless `git add .` would add. Null outside a checkout. */
const checkout = await $`git ls-files --cached --others --exclude-standard`.quiet().nothrow();
const files = checkout.exitCode === 0 ? checkout.text().trim().split("\n") : null;
/** The server made for the upgrade tests never held anything, and the masking tests need something to mask. */
const MADE_UP = ["test/fixtures/v1/", "test/unit/safety.test.ts", "test/unit/masks.test.ts"];
const isMadeUp = (file: string) => MADE_UP.some((path) => file.startsWith(path));

test.skipIf(!files)("no file that usually holds a secret can be committed", () => {
  expect(files!.filter((file) => /(^|\/)\.env|\.(pem|key|p12|db|db-wal|db-shm)$|(^|\/)(setup-code|auth-secret)$/.test(file) && !isMadeUp(file) && !file.endsWith(".env.example"))).toEqual([]);
});

/** How the keys of the services people use with Vigie look, and how Vigie's own do. */
const KEYS = [/-----BEGIN [A-Z ]*PRIVATE KEY-----\n[A-Za-z0-9+/=\n]{200}/, /\bgh[pousr]_[A-Za-z0-9]{36}/, /\bgithub_pat_\w{50}/, /\bAKIA[0-9A-Z]{16}\b/, /\bsk-(proj-)?[A-Za-z0-9_-]{40}/, /\bxox[abpr]-\d{10}/, /hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/\w{20}/, /\blin_api_\w{30}/, /\bv[kamd]_[A-Za-z0-9_-]{32,}/];
test.skipIf(!files)("no key is written in a file", async () => {
  const found = await Promise.all(files!.filter((file) => /\.(ts|tsx|js|json|md|ya?ml|sh|sql|html|css|txt|xml)$/.test(file) && !isMadeUp(file)).map(async (file) => {
    const text = await Bun.file(file).text().catch(() => "");
    return KEYS.some((key) => key.test(text)) ? [file] : [];
  }));
  expect(found.flat()).toEqual([]);
});

test("the published package leaves out the secrets an install writes beside it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vigie-pack-"));
  await Promise.all(["server/.env", "server/deploy/clickhouse/.env.local", "server/deploy/clickhouse/vigie.xml", "build/small.js"].map((file) => Bun.write(join(dir, file), "")));
  await Bun.write(join(dir, "package.json"), JSON.stringify({ name: "pack", version: "1.0.0", files: manifest.files }));
  const packed = await $`bun pm pack --dry-run --ignore-scripts`.cwd(dir).text();
  expect(packed).toContain("server/deploy/clickhouse/vigie.xml");
  expect(packed).not.toContain(".env");
});
