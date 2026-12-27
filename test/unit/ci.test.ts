import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import pkg from "../../package.json";

const root = join(import.meta.dir, "../..");

test("CI, the image and whoever builds Vigie use one Bun", async () => {
  // setup-bun reads `packageManager`. Without it, it takes the newest that `engines` allows, so a release of Bun could turn CI red by itself.
  const { version } = pkg.devEngines.packageManager;
  expect(pkg.packageManager).toBe(`bun@${version}`);
  expect(await Bun.file(join(root, "Dockerfile")).text()).toContain(`FROM oven/bun:${version}-alpine`);
});

test("CI runs every browser test there is, but those that measure the machine", async () => {
  const ci = await Bun.file(join(root, ".github/workflows/ci.yml")).text();
  const run = Object.entries(pkg.scripts).filter(([name]) => name.startsWith("test:e2e:") && ci.includes(`bun run ${name}`)).map(([, command]) => command).join(" ");
  const files = readdirSync(join(root, "test/e2e")).filter((file) => file.endsWith(".e2e.ts") && !pkg.scripts["test:speed"].includes(`/${file}`));
  expect(files.filter((file) => !run.includes(`/${file}`))).toEqual([]);
});
