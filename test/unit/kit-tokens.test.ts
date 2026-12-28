import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { ARRIVE, DRAW } from "../../web/src/kit/arrive.tsx";

const SRC = `${import.meta.dir}/../../web/src/`;
const read = (file: string) => Bun.file(SRC + file).text();
const every = await Promise.all([...new Glob("**/*.{css,ts,tsx}").scanSync(SRC)].toSorted().map(async (file) => ({ file, text: await read(file) })));
const app = every.filter(({ file }) => file !== "routeTree.gen.ts");
const sheets = app.filter(({ file }) => file.endsWith(".css") && file !== "kit/tokens.css");
// The names a highlighter looks up are never drawn, and a browser's own bar takes no variable.
const code = app.filter(({ file }) => !file.endsWith(".css") && file !== "kit/highlighter.ts");
const TOKENS = await read("kit/tokens.css");
const defined = new Set([...TOKENS.matchAll(/(--(?:k|sql|json|code|cache|call)-[\w-]+)\s*:/g), ...TOKENS.matchAll(/@property (--k-[\w-]+)/g)].map((match) => match[1]!));

/** What only tokens.css may decide. */
const WRITTEN: [string, RegExp][] = [
  ["a colour", /#[0-9a-f]{3,8}\b|\b(rgb|hsl|oklch|oklab)a?\(|[:\s](red|orange|yellow|green|teal|cyan|purple|violet|pink|white|black)\b(?!-)/i],
  ["a size of type", /\bfont-size:\s*[\d.]*[1-9][\d.]*(px|r?em|%)/],
  ["a font", /\bfont:\s*\d/],
  ["a weight", /\bfont-weight:\s*\d/],
  // 1 is the box of one word, a face or a letter on a chart, and 0 is a word that is not drawn.
  ["a height of line", /\bline-height:\s*(?![01]\s*[;}])[\d.]|\bfont:[^;]*\/\s*(?!1\s)[\d.]/],
  ["a tracking", /\bletter-spacing:\s*-?[\d.]+(px|em)/],
  ["a radius", /\bborder-radius:\s*[1-9]/],
  // On white the red of drawings is too pale to read: words take --k-bad-ink. An icon keeps the first.
  ["words in the red of drawings", /^(?!.*(?:svg|\[data-paint)).*[ ;{]color:\s*var\(--k-bad\)/],
  // The same for the blue. An icon and what is drawn keep the first.
  ["words in the blue of drawings", /^(?!.*(?:svg|\[data-paint))(?!\.held |\.stop\[data-lit\] > span |\.track\[data-marks\]).*[ ;{]color:\s*var\(--k-blue\)/],
  // The one thick line of the app is under the tab that is on.
  ["a bar at an edge", /\bborder-(left|top|right|inline-start|block-start)(-width)?:\s*([2-9]|\d\d)px|\binset\s+-?[2-9]px\s+0\s+0\b|\binset\s+0\s+[2-9]px\s+0\b/],
];
/** Without its comments, and without its masks: there, black only means "shown". */
const plain = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\bmask(-image)?:[^;]*;/g, "");

/** The steps between two things. Over 24 it is the place of a drawing, and --k-in and --k-beside are the two steps with a name. */
const STEPS = new Set([0, 1, 2, 4, 8, 12, 16, 20, 24]);
function offSteps(line: string) {
  return [...line.matchAll(/(?<![\w-])(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z-]+)?:\s*([^;}]+)/g)].filter(([, value]) => [...value!.matchAll(/(?<![\w.])([\d.]+)px/g)].some(([, size]) => Number(size) < 24 && !STEPS.has(Number(size)))).map(([rule]) => `a space off the steps: ${rule}`);
}

describe("tokens", () => {
  test("found the sheets", () => expect(sheets.length).toBeGreaterThan(30));

  for (const { file, text } of sheets)
    test(`${file} writes no value of its own`, () => {
      const lines = plain(text).split("\n");
      expect(lines.flatMap((line) => WRITTEN.filter(([, pattern]) => pattern.test(line)).map(([what]) => `${what}: ${line.trim()}`))).toEqual([]);
      expect(lines.flatMap(offSteps)).toEqual([]);
    });

  // One file changes them all.
  test("nothing is written in the code either", () => {
    const found = code.flatMap(({ file, text }) => text.split("\n").filter((line) => !line.includes('"theme-color"') && (/["'`(]#[0-9a-f]{3,8}\b(?!["'`]?\s*\/>)|\b(rgb|hsl|oklch)a?\(/i.test(line) || /\bfontSize:\s*["'\d]|\bborder(Left|Top):/.test(line))).map((line) => `${file}: ${line.trim()}`));
    expect(found.filter((line) => !/href="#/.test(line))).toEqual([]);
  });

  // A route in teal and violet on one page and in grey on the next would say two things: <Read>, <Ident>, <Named> and <CodeLine> are the only ones to ink a name.
  test("no page inks a name by itself", () => {
    // Every theme of a kind of code, by the name its tokens begin with: what is not of the kit is of a theme.
    const themes = new Set([...TOKENS.matchAll(/^\s*--(?!k-)([a-z]+)-[\w-]+\s*:/gm)].map((match) => match[1]!));
    expect([...themes]).toEqual(expect.arrayContaining(["http", "path", "sql", "json", "code", "cache", "shell", "job", "host", "status", "level", "log"]));
    const inks = new RegExp(`--(?:k-read|${[...themes].join("|")})-`);
    expect(app.filter(({ file, text }) => !/^kit\/(?:tokens\.css|reading\.)/.test(file) && inks.test(text)).map(({ file }) => file)).toEqual([]);
    expect(app.filter(({ file, text }) => !file.startsWith("kit/") && text.includes("data-ink")).map(({ file }) => file)).toEqual([]);
  });

  test("every variable used exists", () => {
    const own = new Set(app.flatMap(({ text }) => [...text.matchAll(/["'\s{;](--[a-z][\w-]*)["']?\]?\s*:/g)].map((match) => match[1]!)));
    const used = sheets.concat(code).flatMap(({ file, text }) => [...text.matchAll(/var\((--[a-z][\w-]*)(\s*,)?/g)].filter(([, name, fallback]) => !fallback && !defined.has(name!) && !own.has(name!) && !name!.endsWith("-") && !/^--(anchor|available|transform)-/.test(name!)).map(([, name]) => `${name} in ${file}`));
    expect(used).toEqual([]);
  });

  // Those of charts are named by their number, and the steps by their kind.
  // SOON goes with the pieces that draw them: the charts, the tags, the headers.
  const SOON = new Set(["--k-ok-ink", "--k-ok-tag", "--k-warn", "--k-warn-ink", "--k-warn-tag", "--k-bad-dim", "--k-blue-dots", "--k-bad-soft", "--k-bad-dots", "--k-bad-press", "--k-compare", "--k-text-caption", "--k-lead-caption"]);
  test("every other token is used", () => {
    const text = app.map((one) => one.text).join("\n");
    expect([...defined].filter((name) => !SOON.has(name) && !/^--k-(data|step|kept)-/.test(name) && !new RegExp(`var\\(${name}[,)]|"${name}"|transition:[^;]*${name} `).test(text))).toEqual([]);
  });

  test("six sizes of type, and 11 in a key", () => {
    const sizes = new Set([...TOKENS.matchAll(/--k-text-[\w-]+:\s*([\d.]+)px/g)].map(([, size]) => Number(size)));
    expect([...sizes].toSorted((a, b) => a - b)).toEqual([11, 12, 13, 14, 16, 22, 26]);
  });

  // Two states are said as such, and the series of a chart are told apart. Nothing else has a hue of its own, and the inks of code are named apart.
  const HUED = /^--k-(?:(?:ok|warn)(?:-ink|-tag)?|data-[2-7])$/;
  test("one blue, one coral, and greys", () => {
    const others = plain(TOKENS).split(";").flatMap((rule) => {
      const [, name, value] = /(--k-[\w-]+)\s*:([\s\S]+)/.exec(rule) ?? [];
      if (!name || HUED.test(name)) return [];
      return [...value!.matchAll(/#([0-9a-f]{6})\b/gi)].filter(([, hex]) => !isOurs(hex!)).map(([hex]) => `${name}: ${hex}`);
    });
    expect(others).toEqual([]);
  });
});

function isOurs(hex: string) {
  const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  if (high - low < 0.05) return true;
  const turn = high === r ? ((g - b) / (high - low) + 6) % 6 : high === g ? (b - r) / (high - low) + 2 : (r - g) / (high - low) + 4;
  const hue = turn * 60;
  // Slate: a grey with a little blue in it.
  return (hue >= 200 && hue <= 222) || hue >= 335 || hue <= 5 || (hue <= 240 && hue > 222 && high - low < 0.08);
}

// A pixel that follows its curve is moved by the code, and the curve by the sheet.
test("the times of an arrival are the same in both", () => {
  expect(TOKENS).toContain(`--k-arrive: ${ARRIVE}ms;`);
  expect(TOKENS).toContain(`--k-draw: ${DRAW};`);
});
