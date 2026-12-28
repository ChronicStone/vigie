/** Each example of the docs that only needs the SDK compiles, so nobody copies one that does not work. */
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const docs = join(root, "site/content/docs");
const out = mkdtempSync(join(tmpdir(), "vigie-docs-"));
afterAll(() => rmSync(out, { recursive: true, force: true }));

/** What a page showed further up, or a file of the reader's app: a name, a module, a test runner. */
const ELSEWHERE = new Set(["TS2304", "TS2552", "TS2307", "TS2593"]);
const OURS = /^(?:@vigiejs\/sdk(?:\/v1)?|zod|#.*|\.\.?\/.*)$/;
type Example = { at: string; code: string; parses: boolean };

function examplesOf(page: string, text: string): Example[] {
  return [...text.matchAll(/```(tsx?)[^\n]*\n([\s\S]*?)```/g)].map(([, lang, code], i, all) => {
    let parses = true;
    try {
      new Bun.Transpiler({ loader: lang as "ts", tsconfig: { compilerOptions: { experimentalDecorators: true } } }).transformSync(code!);
    } catch {
      parses = false;
    }
    return { at: `${page}:${text.slice(0, all[i]!.index).split("\n").length}`, code: code!, parses };
  });
}
const examples = (await Promise.all([...new Bun.Glob("**/*.md").scanSync({ cwd: docs })].toSorted().map(async (page) => examplesOf(page, await Bun.file(join(docs, page)).text())))).flat();

const EXPORTS = Object.keys(await import("../../sdk/index.ts")).join(", ");

test("an example of the SDK parses", () => {
  expect(examples.filter(({ code, parses }) => code.includes("@vigiejs/sdk") && !parses).map(({ at }) => at)).toEqual([]);
});

test("an example of the SDK compiles", async () => {
  // With a file of the app that is not here, everything it gives is unknown, and so is what the example does with it.
  // One without an import goes on from the example above it: it has all that the SDK exports.
  const whole = examples.map((one) => (/\bvigie\.\w+\(/.test(one.code) && !one.code.includes("@vigiejs/sdk") ? { ...one, code: `import { ${EXPORTS} } from "@vigiejs/sdk"; ${one.code}` } : one));
  const mine = whole.filter(({ code, parses }) => parses && code.includes("@vigiejs/sdk") && !code.startsWith("///") && [...code.matchAll(/\bfrom ["']([^"']+)["']/g)].every(([, from]) => OURS.test(from!)));
  expect(mine.length).toBeGreaterThan(10);
  mine.forEach(({ code }, i) => writeFileSync(join(out, `example${i}.tsx`), `${code}\nexport {};\n`));
  const sdk = { "@vigiejs/sdk": [join(root, "sdk/index.ts")], "@vigiejs/sdk/v1": [join(root, "sdk/v1.ts")], zod: [join(root, "node_modules/zod")], "react/jsx-runtime": [join(root, "node_modules/@types/react/jsx-runtime")], react: [join(root, "node_modules/@types/react")] };
  writeFileSync(join(out, "tsconfig.json"), JSON.stringify({ extends: join(root, "tsconfig.json"), compilerOptions: { noEmit: true, noUnusedLocals: false, noUnusedParameters: false, typeRoots: [join(root, "node_modules/@types")], types: ["bun"], paths: sdk }, include: ["*.tsx"] }));
  const said = await new Response(Bun.spawn([join(root, "node_modules/.bin/tsrs"), "-p", out], { stdout: "pipe", cwd: out }).stdout).text();
  const wrong = [...said.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+): (.+)$/gm)].filter(([, , , code]) => !ELSEWHERE.has(code!)).map(([, file, line, code, says]) => {
    const which = mine[Number(file!.match(/example(\d+)\.tsx$/)?.[1])];
    return `${which ? `${which.at} line ${line}` : file} ${code} ${says}`;
  });
  expect(wrong).toEqual([]);
}, 60_000);
