// From Loglane (MIT), see THIRD_PARTY_NOTICES.md. Which errors are the same bug: where the app's own code broke, and
// only when that says nothing, what the message says without its ids, names and numbers.

const FRAMES = 3;
const SCANNED = 60;
/** Of one line of a stack. The message is in it too, with whatever a visitor wrote, and the patterns below read a line more than once. */
const MOST_LINE = 1000;
const MOST_TEXT = 1000;
const STEM = 200;

type Frame = { fn: string; file: string; library: boolean };

const LIBRARY =
  /(^|[\s("@/\\])(node_modules|site-packages|dist-packages|gems|pkg[\\/]mod|vendor|bower_components)[\\/]|^node:|^bun:|^cloudflare:|^internal[\\/]|^native$|<anonymous>|<internal:|[\\/]usr[\\/](local[\\/])?(go[\\/]src|lib[\\/](python|ruby))|[\\/]rustc[\\/]|\.cargo[\\/]registry|webpack[\\/](bootstrap|runtime)|[\\/]lib[\\/]python\d[\d.]*[\\/]/;
const LIBRARY_FN = /^(java|javax|jdk|sun|kotlin|kotlinx|scala|System|Microsoft|runtime)\.|^Promise$|^Promise[. ]|^Generator\.|^processTicksAndRejections$/;

const isHash = (part: string) => {
  if (/\d/.test(part)) return true;
  // Without a figure in it, a hash is eight letters whose case goes up and down.
  let turns = 0;
  for (let i = 1; i < part.length; i++) if (/[a-z]/i.test(part[i]!) && /[a-z]/i.test(part[i - 1]!) && /[a-z]/.test(part[i]!) !== /[a-z]/.test(part[i - 1]!)) turns++;
  return part.length === 8 && turns >= 2;
};

/** The file as it is called on every machine and in every build. A bundler writes `orders-a1b2c3d4.js`, another name each time. */
export function stableFile(file: string) {
  return file
    .replace(/^(?:async )?(?:webpack-internal|webpack|file|app|capacitor):\/\/+/, "/")
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/\s)]+/i, "")
    .replace(/[?#].*$/, "")
    .replace(/:line \d+$|(?::\d+){1,2}$|\(\d+\)$/, "")
    .replace(/(^|[/\\])chunk-[A-Za-z0-9_-]{6,}(?=\.)/, "$1chunk-*")
    .replace(/([-._])([A-Za-z0-9_]{8,}|[A-Za-z0-9_-]{8})(?=(?:\.[a-z]+)?\.[cm]?[jt]sx?$)/, (whole, before: string, part: string) => (isHash(part) ? `${before}*` : whole))
    .replace(/([/\\])[0-9a-f]{8,}(?=[/\\.])/gi, "$1*")
    .replace(/([-@/\\])v?\d+\.\d+(?:\.\d+)*(?:-[\w.]+)?(?=[/\\])/g, "$1*");
}

const plainName = (fn: string) =>
  fn
    // Firefox writes what began it, `async*open`, and names a function that has no name after the one around it: `pay/<`.
    .replace(/^[\w ]+\*/, "")
    .replace(/^.*\/<$/, "")
    .replace(/^(?:async |new )+/, "")
    .replace(/ \[as [^\]]+\]$/, "")
    .replace(/^(?:Object|Module|exports|Function|Array)\.(?=.)/, "")
    .replace(/<anonymous>|\(anonymous\)|\{closure\}|<lambda>|<module>|<computed>|\$\d+/g, "")
    .replace(/0x[0-9a-f]+/gi, "")
    .replace(/^[.\s]+|[.\s]+$/g, "");

/** One line of a stack: JavaScript, Python, Java, .NET, Ruby, PHP, Go or Rust. */
function frameOf(line: string, above: string): Omit<Frame, "library"> | null {
  const text = line.trim();
  let found: RegExpExecArray | null;
  if (text.startsWith("at ")) {
    if ((found = /^at (.+?)(?:\([^()]*\))? in (.+:line \d+)$/.exec(text))) return { fn: found[1]!, file: found[2]! };
    if ((found = /^at (?:async )?(.+?) \((.*)\)$/.exec(text))) return { fn: found[1]!, file: found[2]! };
    // Java writes the class of the method, and only the last part of the file.
    if ((found = /^at ([\w$.<>/]+)\(([^()]*)\)$/.exec(text))) return { fn: found[1]!, file: found[2]! };
    return { fn: "", file: text.slice(3).replace(/^async /, "") };
  }
  if ((found = /^File "([^"]+)", line (\d+)(?:, in (.+))?$/.exec(text))) return { fn: found[3] ?? "", file: `${found[1]!}:${found[2]!}` };
  if ((found = /^#\d+ (.+?\(\d+\)|\[internal function\]): (.+?)\(/.exec(text))) return { fn: found[2]!, file: found[1]! };
  if ((found = /^(?:from )?(\S+\.rb):\d+:in ['`](?:.*? in )?(.+)'$/.exec(text))) return { fn: found[2]!, file: found[1]! };
  if ((found = /^(\S+\.(?:go|rs):\d+)(?::\d+)?(?: \+0x[0-9a-f]+)?$/.exec(text.replace(/^at /, "")))) return { fn: above.trim().replace(/^\d+: /, "").replace(/\([^()]*\)$/, ""), file: found[1]! };
  // Each star ends what came before it, and the words of the language come last: written so, there is one way to read a line.
  if ((found = /^((?:[\w ]+\*)*(?:(?:async|get|set|static) )*[^\s@{"[]*)@(\S+:\d+)$/.exec(text))) return { fn: found[1]!, file: found[2]! };
  return null;
}

/** The frames nearest to the error, the nearest first. */
function* framesIn(stack: string): Generator<Frame> {
  let lines = stack.slice(0, 16_000).split("\n");
  // Python writes the newest call last.
  if (lines.some((line) => line.startsWith("Traceback ("))) lines = lines.toReversed();
  for (let i = 0, seen = 0; i < lines.length && seen < SCANNED; i++) {
    const frame = frameOf(lines[i]!.slice(0, MOST_LINE), (lines[i - 1] ?? "").slice(0, MOST_LINE));
    if (!frame) continue;
    seen++;
    yield { ...frame, library: LIBRARY.test(frame.file) || LIBRARY_FN.test(frame.fn) };
  }
}

/** The app's own frames nearest to the error. */
export function ownFrames(stack: string | undefined): Omit<Frame, "library">[] {
  const own: Omit<Frame, "library">[] = [];
  for (const frame of framesIn(stack ?? "")) {
    if (frame.library) continue;
    const file = stableFile(frame.file);
    const fn = plainName(frame.fn);
    // A minifier gives functions other names at each build.
    own.push({ fn: file.includes("*") && fn.split(/[. ]/).at(-1)!.length <= 3 ? "" : fn, file });
    if (own.length === FRAMES) break;
  }
  return own;
}

/** All of them, to be read: what ran, in which file and at which line, and whether it is the app's own code. */
export const framesOf = (stack: string | undefined) =>
  [...framesIn(stack ?? "")].map(({ fn, file, library }) => {
    const [, path = file, ...at] = /^(.+?)(?::line (\d+)|:(\d+)(?::\d+)?|\((\d+)\))$/.exec(file) ?? [];
    return { fn: plainName(fn), file: path.replace(/^(?:async )?[a-z][a-z0-9+.-]*:\/\/+[^/\s)]*(?=\/)/i, ""), line: Number(at.find(Boolean) ?? 0), own: !library };
  });

/** The message without what changes from one time to the next. */
export function stem(message: string) {
  return (message.slice(0, MOST_TEXT).trimStart().split("\n", 1)[0] ?? "")
    // What an app hid before it sent this, `***.***.***.12:443`, is what another of its lines has in full.
    .replace(/(?<![^\s"'`(),])[^\s"'`(),]*\*{3}[^\s"'`(),]*/g, "?")
    .replace(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g, "?")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`)]+/gi, "?")
    .replace(/"[^"]*"|`[^`]*`|(?<![A-Za-z0-9])'[^']*'(?![A-Za-z0-9])/g, "?")
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b|\b0x[0-9a-f]+\b|\b[0-9a-f]{8,}\b/gi, "?")
    // order_7781, cus_Nf3kPq, tmp-4f9a
    .replace(/\b[A-Za-z]+[_-](?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]+/g, "?")
    .replace(/\b(?=[A-Za-z_]*\d)[A-Za-z0-9_]{10,}\b/g, "?")
    .replace(/\d+(?:[.,:]\d+)*/g, "?")
    .replace(/\?(?:\s*,\s*\?)+/g, "?")
    .replace(/\s+/g, " ")
    .trimEnd()
    .slice(0, STEM);
}

/** Two errors with the same words here are one bug. */
export function signatureOf(name: string, message: string, stack: string | undefined) {
  const own = ownFrames(stack);
  const says = stem(message.startsWith(`${name}: `) ? message.slice(name.length + 2) : message);
  if (!own.length) return says;
  if (own.some(({ fn }) => fn)) return own.map(({ fn, file }) => `${fn} ${file}`).join("\n");
  // These say in which file, and not where in it.
  return `${[...new Set(own.map(({ file }) => file))].join("\n")}\n${says}`;
}
