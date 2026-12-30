import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

test("each job of the release has the one right it needs, under the names that npm trusts", async () => {
  type Job = { environment?: string; needs?: string; permissions: Record<string, string> };
  const release = Bun.YAML.parse(await Bun.file(join(root, ".github/workflows/release.yml")).text()) as { permissions: object; jobs: Record<string, Job> };
  const writers = (right: string) => Object.entries(release.jobs).filter(([, { permissions }]) => permissions[right] === "write").map(([name]) => name);
  expect(release.permissions).toEqual({});
  expect(writers("packages")).toEqual(["publish-image"]);
  expect(writers("id-token")).toEqual(["publish", "prove"]);
  expect([release.jobs.publish!.environment, release.jobs.prove!.environment]).toEqual(["npm", "npm"]);
  expect([release.jobs.image!.needs, release.jobs["publish-image"]!.needs]).toEqual(["check", "image"]);
});

test("a release moves the names of the major and minor version it is the newest of, which update.sh follows", async () => {
  type Step = { name?: string; run?: string };
  const { jobs } = Bun.YAML.parse(await Bun.file(join(root, ".github/workflows/release.yml")).text()) as { jobs: Record<string, { steps: Step[] }> };
  const { run } = jobs["publish-image"]!.steps.find(({ name }) => name?.startsWith("Publish"))!;
  const bin = mkdtempSync(join(tmpdir(), "vigie-release-"));
  // What the registry has. The version itself is there already, so nothing is copied.
  writeFileSync(join(bin, "docker"), `#!/bin/sh\ncase "$*" in\n  *inspect*) case "\${5##*:}" in "$VERSION") v=$VERSION ;; 2 | latest) v=2.5.0 ;; 2.4) v=2.4.1 ;; *) exit 1 ;; esac; echo "{\\"annotations\\":{\\"org.opencontainers.image.version\\":\\"$v\\"}}" ;;\n  *) echo "$*" | tr ' ' '\\n' | sed -n 's/^i://p' ;;\nesac\n`, { mode: 0o755 });
  const names = (version: string) => {
    const { stdout } = Bun.spawnSync(["bash", "-ec", run!], { env: { PATH: `${bin}:${process.env.PATH}`, IMAGE: "i", VERSION: version, GITHUB_REF_NAME: `v${version}`, GITHUB_SERVER_URL: "", GITHUB_REPOSITORY: "" } });
    // The last one is what it is made from.
    return stdout.toString().trim().split("\n").slice(0, -1);
  };
  expect({ fix: names("2.4.2"), older: names("2.4.0"), minor: names("2.6.0"), major: names("3.0.0"), early: names("2.6.0-rc.1") }).toEqual({
    fix: ["2.4.2", "2.4"], older: ["2.4.0"], minor: ["2.6.0", "2", "2.6", "latest"], major: ["3.0.0", "3", "3.0", "latest"], early: ["2.6.0-rc.1"],
  });
  rmSync(bin, { recursive: true });
});
