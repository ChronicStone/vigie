/** What deploy/update.sh decides by itself, without Docker. The rest is in test/update. */
import { expect, test } from "bun:test";

const script = await Bun.file(new URL("../../deploy/update.sh", import.meta.url)).text();
const newer = script.match(/^later\(\) \{\n[\s\S]*?^newer\(\) \{\n[\s\S]*?^\}\n/m)![0];

test("versions are in the order of semver, those before a release too", () => {
  const order = ["2.4.0-alpha", "2.4.0-alpha.1", "2.4.0-beta.2", "2.4.0-beta.11", "2.4.0-rc.1", "2.4.0-rc.2", "2.4.0-rc.10", "2.4.0", "2.4.1-rc.1", "2.4.1", "2.10.0", "3.0.0"];
  const pairs = order.flatMap((a, i) => order.map((b, j) => ({ a, b, is: i > j })));
  const asks = pairs.map(({ a, b }) => `if newer ${a} ${b}; then echo true; else echo false; fi`).join("\n");
  const { stdout } = Bun.spawnSync(["sh", "-euc", `${newer}\n${asks}`]);
  const said = stdout.toString().trim().split("\n");
  expect(pairs.filter(({ is }, i) => said[i] !== String(is)).map(({ a, b }) => `${a} and ${b}`)).toEqual([]);
});
