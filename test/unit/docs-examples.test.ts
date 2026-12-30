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
const OURS = /^(?:@vigiejs\/sdk(?:\/(?:v1|adapter|relay|worker|bullmq|inngest|hono))?|evlog(?:\/diagnostics)?|tslog|zod|#.*|\.\.?\/.*)$/;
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

test("every TypeScript block parses", () => {
  expect(examples.filter(({ parses }) => !parses).map(({ at }) => at)).toEqual([]);
});

test("an example of the SDK compiles", async () => {
  // With a file of the app that is not here, everything it gives is unknown, and so is what the example does with it.
  // One without an import goes on from the example above it: it has all that the SDK exports.
  const whole = examples.map((one) => (/\bvigie\.\w+\(/.test(one.code) && !one.code.includes("@vigiejs/sdk") ? { ...one, code: `import { ${EXPORTS} } from "@vigiejs/sdk"; ${one.code}` } : one));
  const mine = whole.filter(({ code, parses }) => parses && (code.includes("@vigiejs/sdk") || code.includes('from "evlog"')) && !code.startsWith("///") && [...code.matchAll(/\bfrom ["']([^"']+)["']/g)].every(([, from]) => OURS.test(from!)));
  expect(mine.length).toBeGreaterThan(10);
  mine.forEach(({ code }, i) => writeFileSync(join(out, `example${i}.tsx`), `${code}\nexport {};\n`));
  const sdk = {
    ...Object.fromEntries(Object.entries({ adapter: "host", relay: "relay", worker: "worker", bullmq: "bullmq", inngest: "inngest", hono: "in-hono" }).map(([name, file]) => [`@vigiejs/sdk/${name}`, [join(root, `sdk/${file}.ts`)]])),
    "@vigiejs/sdk": [join(root, "sdk/index.ts")],
    "@vigiejs/sdk/v1": [join(root, "sdk/v1.ts")],
    evlog: [join(root, "node_modules/evlog/dist/index.d.mts")],
    "evlog/diagnostics": [join(root, "node_modules/evlog/dist/diagnostics.d.mts")],
    tslog: [join(root, "node_modules/tslog")],
    zod: [join(root, "node_modules/zod")],
    "react/jsx-runtime": [join(root, "node_modules/@types/react/jsx-runtime")],
    react: [join(root, "node_modules/@types/react")],
  };
  writeFileSync(join(out, "tsconfig.json"), JSON.stringify({ extends: join(root, "tsconfig.json"), compilerOptions: { noEmit: true, noUnusedLocals: false, noUnusedParameters: false, typeRoots: [join(root, "node_modules/@types")], types: ["bun"], paths: sdk }, include: ["*.tsx"] }));
  const compiler = Bun.spawn([join(root, "node_modules/.bin/tsrs"), "-p", out], { stdout: "pipe", cwd: out });
  const said = await new Response(compiler.stdout).text();
  if (await compiler.exited) expect(said).toMatch(/\(\d+,\d+\): error TS\d+:/);
  const wrong = [...said.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+): (.+)$/gm)].filter(([, , , code]) => !ELSEWHERE.has(code!)).map(([, file, line, code, says]) => {
    const which = mine[Number(file!.match(/example(\d+)\.tsx$/)?.[1])];
    return `${which ? `${which.at} line ${line}` : file} ${code} ${says}`;
  });
  expect(wrong).toEqual([]);
}, 60_000);

const shops = { hono: "hono", nestjs: "nest", adonis: "adonis", nuxt: "nuxt", nextjs: "next", "tanstack-start": "start", cloudflare: "workers" };

for (const [slug, app] of Object.entries(shops)) {
  test(`the ${slug} guide uses the shop's TypeScript`, async () => {
    const [page] = new Bun.Glob(`01.start/*.${slug}.md`).scanSync({ cwd: docs });
    const text = await Bun.file(join(docs, page!)).text();
    const [setup, rest] = text.split("## A whole shop");
    expect(setup).toContain("**Logs**");
    expect(rest).toContain("## Check the first order");
    const shop = rest!.split("## Check the first order")[0]!;
    const blocks = [...shop.matchAll(/```tsx? \[([^\n]+)\]\n([\s\S]*?)```/g)];
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    for (const [, file, code] of blocks) {
      const fixture = await Bun.file(join(root, "test/apps", app, file!)).text();
      expect(fixture, file).toContain(code!.trim());
    }
  });
}
