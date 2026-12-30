import { expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");

/**
 * A server that listens on every address loses its calls, without a word, to any program that takes the same port on 127.0.0.1
 * after it: the more exact address wins. Another run of these tests does that. Asked for by its address, the port is refused instead.
 */
test("every server a test starts says that it is on 127.0.0.1", async () => {
  const open: string[] = [];
  for (const files of ["test/**/*.ts", "packages/*/test/**/*.ts"]) {
    for await (const file of new Glob(files).scan(root)) {
      // The small apps are written as anyone would write them, and are given a port that is free.
      if (file.includes("node_modules") || file === "test/unit/test-servers.test.ts" || /^test\/apps\/(?!run\/)/.test(file)) continue;
      const text = await Bun.file(join(root, file)).text();
      for (const { index } of text.matchAll(/Bun\.(serve|listen)\(\{/g)) if (!text.slice(index, text.slice(index).search(/\b(fetch|socket|routes)\b/) + index).includes("hostname:")) open.push(`${file}:${text.slice(0, index).split("\n").length}`);
      for (const { index } of text.matchAll(/\.listen\(0\)/g)) open.push(`${file}:${text.slice(0, index).split("\n").length}`);
    }
  }
  expect(open).toEqual([]);
});
