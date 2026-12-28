import { expect, test } from "bun:test";
import { Glob } from "bun";

/** The address of a route, with the lines of its file that this names. Every address is in the script each page begins with. */
function saidAtOnce(whole: string) {
  const file = whole.replace(/\/\*[\s\S]*?\*\//g, "");
  const own = file.slice(file.indexOf("createFileRoute("));
  let said = own.slice(0, own.search(/component:|beforeLoad:/));
  for (const [, name, value] of file.matchAll(/^(?:export )?const (\w+)\b[^=]*= ([\s\S]*?);\n/gm)) if (name !== "Route" && new RegExp(`\\b${name}\\b(?!:)`).test(said)) said += value;
  return said.replace(/(["'`]).*?\1/g, "");
}

/** What it takes there from files that draw. */
function drawnAtOnce(file: string) {
  const said = saidAtOnce(file);
  return [...file.matchAll(/^import (?!type)\{([^}]+)\} from "([^"]+(?:\.tsx|\/kit\/index\.ts))";/gm)].flatMap(([, names, from]) =>
    names!.split(",").filter((name) => !name.trim().startsWith("type ") && new RegExp(`\\b${name.trim().split(" as ").at(-1)}\\b`).test(said)).map((name) => `${name.trim()} of ${from}`));
}

test("no address brings a drawing to every page", async () => {
  const routes = [...new Glob("web/src/routes/*.tsx").scanSync()].toSorted();
  expect(routes.length).toBeGreaterThan(50);
  const found = await Promise.all(routes.map(async (route) => drawnAtOnce(await Bun.file(route).text()).map((what) => `${route}: ${what}`)));
  expect(found.flat()).toEqual([]);
});

test("one that does is found", () => {
  const file = (from: string) => `import { NAMES, Chart } from "${from}";\nconst search = z.object({\n  show: z.enum(NAMES),\n});\nexport const Route = createFileRoute("/_app/web/")({ validateSearch: search, component: Overview });\n`;
  expect(drawnAtOnce(file("../web/overview.tsx"))).toEqual(["NAMES of ../web/overview.tsx"]);
  expect(drawnAtOnce(file("../web/search.ts"))).toEqual([]);
});
