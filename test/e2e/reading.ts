/**
 * The lock on the reading colours, read in the page itself: a visible word of code is in the ink of its kind, exactly that colour, and in mono.
 * It knows what a route, a statement, a job and a host look like by itself, and asks nothing of the kit: a page that forgets the kit is found too. What is let through is a line of ALLOWED, with its reason.
 */
import type { Page } from "playwright-core";

/** What looks like code and is none, or is code that cannot wear an ink. Each with its reason, and nothing else is let through. */
export const ALLOWED: { is: string; said: RegExp; where?: RegExp; why: string }[] = [
  { is: "unit of a duration", said: /^\d+ (?:min|h|d)$/, where: /_option_/, why: "The choices of a control, 1 h, 6 h, 24 h: each is one word to press, and no figure." },
  { is: "unit of a duration", said: /./, where: /< svg|< div\._dots_/, why: "The scale of a chart steps back whole, its numbers too." },
  { is: "unit of a duration", said: /./, where: / b < dd < div < dl/, why: "Board Logs, the drawer: the facts under what happened are words in white, 18 ms, 4 of 8, and what is grey is what they are read against, usually 16 ms." },
  { is: "status", said: /^[1-5]\d\d$/, where: / span < b < button < dd/, why: "The same facts: 404 has its colour, in the face of the words beside it, 404 Not found." },
  { is: "name in snake case", said: /./, where: / p < div\._happened_/, why: "Board Logs, the drawer of an error: its message is a title, white and in words, refused the sign-in: invalid_client." },
  { is: "any", said: /./, where: / < button < div\._heading_/, why: "Board Logs, the drawer: a folded group says in one line what matters of it, in words. Only the method and how it went have a colour." },
  { is: "unit of a duration", said: /./, where: / span < button < span\._value_/, why: "Board Logs, the drawer: the value of a field is one white word with its unit, 52 ms, as €84.50 is." },
  { is: "level", said: /^error$/, where: / p\._measure_/, why: "The word after a figure, 1 error: how many, and not how grave." },
];

/** What is off, one line each: FIELD is the name or the value of a recorded field in another look than its own, PLAIN has no ink, INK has that of another kind, COLOUR is not its token, or on a bar not that of the bar, SANS is not in mono, CAPITALS is a statement that is not in small letters. */
export const readingOf = async (page: Page, tokens: readonly string[]): Promise<string[]> => (await inPage(page, tokens, [undefined]))[0]!.filter(isOff);
/** The same in the dark, then in the light, of one page that stands still between the two. */
export const readingInBoth = async (page: Page, tokens: readonly string[]): Promise<{ theme: "dark" | "light"; line: string }[]> => {
  const [dark, light] = await inPage(page, tokens, ["dark", "light"]);
  return [...dark!.map((line) => ({ theme: "dark" as const, line })), ...light!.map((line) => ({ theme: "light" as const, line }))].filter(({ line }) => isOff(line));
};
const isOff = (line: string) => !ALLOWED.some(({ is, said, where }) => (is === "any" || kindOf(line) === is) && said.test(/"(.*?)"(?: in |$)/s.exec(line)?.[1] ?? "") && (!where || where.test(line)));
/** `PLAIN method "GET" in …`: the kind, for a count. */
export const kindOf = (line: string) => /^[A-Z]+ (?:\S+ for an? )?([^"]*?) ?"/.exec(line)?.[1] ?? line;

const inPage = (page: Page, tokens: readonly string[], themes: readonly (string | undefined)[]): Promise<string[][]> =>
  page.evaluate(({ tokens, themes }) => {
    const root = document.documentElement;
    const was = root.dataset.theme;
    // A colour that slides to its next one is neither of the two.
    const still = document.head.appendChild(document.createElement("style"));
    still.textContent = "*, ::before, ::after { transition: none !important }";
    const both = themes.map((theme) => { if (theme) root.dataset.theme = theme; return read(tokens); });
    if (was) root.dataset.theme = was;
    still.remove();
    return both;

    function read(tokens: readonly string[]): string[] {
      const out = new Set<string>();
      const place = document.querySelector("main") ?? document.body;
      const probe = place.appendChild(document.createElement("i"));
      const colours = new Map(tokens.map((name) => { probe.style.color = `var(--${name})`; return [name, getComputedStyle(probe).color] as const; }));
      probe.style.color = "var(--k-bad-ink)";
      colours.set("error", getComputedStyle(probe).color);
      /** A recorded field, wherever it is said (board Logs, the drawer): its name in grey, its value in white, what went wrong in coral, why it was refused in amber. */
      const FIELD = Object.fromEntries(Object.entries({ grey: "--k-text-2", quiet: "--k-muted", white: "--k-lit", coral: "--k-bad-ink", amber: "--k-warn-ink" }).map(([name, token]) => { probe.style.color = `var(${token})`; return [name, getComputedStyle(probe).color]; }));
      probe.remove();

      /** The pieces it stands in: what to open to mend it. */
      const where = (element: Element | null) => { const up: string[] = []; for (let at = element; at && up.length < 5; at = at.parentElement) up.push(`${at.localName}${at.classList[0] ? `.${at.classList[0]}` : ""}`); return up.join(" < "); };

      type Letter = { ink: string; mono: boolean; colour: string };
      /** The words that are read together, and what each letter wears. */
      const places = new Map<Element, { text: string; letters: Letter[]; block?: Element | null }>();
      /** Two texts of one place that stand in two blocks are two texts. */
      const blockOf = (element: Element | null) => { let at = element; while (at && getComputedStyle(at).display === "inline") at = at.parentElement; return at; };
      const isUnseen = (element: Element | null): boolean => { for (let at = element; at && at !== document.body; at = at.parentElement) if (at.clientHeight === 1 && at.clientWidth <= 1) return true; return false; };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const element = node.parentElement!;
        const text = node.textContent!;
        if (!text || element.closest("script, style, kbd, textarea, title, desc") || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const { width, height } = range.getBoundingClientRect();
        // Words for screen readers only stand in a box of one pixel. What a narrow block leaves out has no width either.
        if (width < 2 || height < 2 || isUnseen(element)) continue;
        const inked = element.closest<HTMLElement>("[data-ink]");
        const ink = inked?.dataset.ink ?? "";
        const style = getComputedStyle(element);
        const mono = /mono/i.test(style.fontFamily.split(",")[0]!);
        const bar = element.closest("[data-piece=time-lanes] [data-look]");
        const named = element.closest("[data-field]");
        if (named) {
          // Over a column, that of the one it is sorted by is white.
          const wears = named.closest("[role=columnheader]") ? [FIELD.quiet, FIELD.white] : [FIELD.grey];
          if (!mono || !wears.includes(style.color)) out.add(`FIELD name "${text}" in ${style.color}${mono ? "" : ", not in mono"}, ${where(element)}`);
          continue;
        }
        const held = element.closest("[data-piece=field] [data-press]");
        if (held && !ink) {
          const wears = element.closest("[data-wrong]") ? FIELD.coral : element.closest("[data-reason]") ? FIELD.amber : FIELD.white;
          if (!mono || style.color !== wears) out.add(`FIELD value "${text}" in ${style.color}${mono ? "" : ", not in mono"}, ${where(element)}`);
        }
        if (ink && !colours.has(ink)) out.add(`INK ${ink} is no kind "${text}"`);
        // On a bar in the colour of its lane there is one ink for all its words, that of the bar.
        else if (ink && style.color !== (bar ? getComputedStyle(bar).color : colours.get(ink))) out.add(`COLOUR ${style.color} for ${ink} "${text}"`);
        if (ink && !mono) out.add(`SANS ${ink.split("-")[0]} "${text}" in "${text}", ${where(element)}`);
        if (ink === "sql-keyword" && /[A-Z]/.test(text)) out.add(`CAPITALS "${text}"`);
        const whole = element.closest("[data-cut]") ?? element.closest("pre, [data-read], [data-name], [data-says]") ?? element;
        const kept = places.get(whole) ?? { text: "", letters: [] };
        const block = whole.hasAttribute("data-cut") ? whole : blockOf(element);
        if (kept.block && kept.block !== block) { kept.text += "\n"; kept.letters.push({ ink: "", mono, colour: "" }); }
        kept.block = block;
        kept.text += text;
        for (let i = 0; i < text.length; i++) kept.letters.push({ ink, mono, colour: element.closest("svg") ? style.fill : style.color });
        places.set(whole, kept);
      }
      // What is written in a field is read too. Where it is drawn in its inks, the letters of the field itself are clear.
      for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([type=checkbox], [type=radio], [type=password], [type=range], [type=hidden]), textarea")) {
        const style = getComputedStyle(field);
        const colour = style.webkitTextFillColor;
        if (!field.value || !field.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || isUnseen(field) || /, 0\)$|^transparent$/.test(colour)) continue;
        const mono = /mono/i.test(style.fontFamily.split(",")[0]!);
        places.set(field, { text: field.value, letters: Array.from(field.value, () => ({ ink: field.closest<HTMLElement>("[data-ink]")?.dataset.ink ?? "", mono, colour })) });
      }

      /** What is said beside a value: the head of its column, or the word before it. */
      const labelOf = (element: Element): string => {
        const cell = element.closest("[role=gridcell], [role=cell], td");
        const row = cell?.closest("[role=row], tr");
        if (cell && row) return row.closest("[role=grid], [role=table], table")?.querySelector("[role=row], tr")?.children[[...row.children].indexOf(cell)]?.textContent ?? "";
        for (let at: Element | null = element, up = 0; at && up < 3; at = at.parentElement, up++) if (at.previousElementSibling?.textContent?.trim()) return at.previousElementSibling.textContent;
        return "";
      };
      const HOST = String.raw`(?:[a-z\d-]+\.)+(?:com|net|org|io|dev|fr|example|local)`;
      /** What it looks like, and which inks it may wear there. `at`: the group that is looked at. */
      const KINDS: { is: string; looks: RegExp; wears: RegExp; /** The word beside it that makes it one. */ beside?: RegExp }[] = [
        { is: "method", looks: /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)(?= +\/)|^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/g, wears: /^http-/ },
        // "7.2 /min" is a pace.
        { is: "path", looks: /(?<![\w.:/~"'=@<>#-])(?!\/min\s*$)\/(?:[a-z:[*{][\w:.*[\]{}-]*)(?:\/[\w:.*[\]{}-]*)*/gi, wears: /^(?:path|code)-/ },
        { is: "what varies in a path", looks: /(?<=\/)(?::\w+|\[\w+\])/g, wears: /^path-param$/ },
        { is: "statement", looks: /^\s*(?:select .+ from|select from|insert into|update \S+ set|delete from|create (?:unique )?(?:table|index)|alter table) |^(?:SELECT|INSERT|UPDATE|DELETE) [^\s/]+$/gi, wears: /^sql-/ },
        { is: "host", looks: new RegExp(String.raw`(?<![\w@./-])${HOST}(?![\w.@-])`, "gi"), wears: /^host-/ },
        { is: "dotted name", looks: new RegExp(String.raw`(?<![\w@./:$-])(?!${HOST}\b|v\d)[a-z][\w-]*[a-z\d](?:\.[a-z_][\w-]*)+(?![\w@/.+-])`, "g"), wears: /^(?:job|code|host|log)-/ },
        { is: "address", looks: /\bhttps?:\/\/[^\s"'<>]+/g, wears: /^host-/ },
        { is: "status code", looks: /^\s*[1-5]\d\d\s*$|(?<=(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \/\S* )[1-5]\d\d$/g, wears: /^status-/, beside: /^\s*(?:status|answer|answered|status code)\s*$/i },
        { is: "level", looks: /^\s*(?:fatal|error|warn|warning|info|debug|trace)\s*$/g, wears: /^(?:level-|log-field$|json-key$)/ },
        { is: "header", looks: /(?<![\w.@/-])(?:x-[a-z][a-z-]*[a-z]|content-type|content-length|user-agent|authorization|set-cookie|cache-control|accept-language|idempotency-key|traceparent)(?![\w-])/gi, wears: /^(?:log-field|json-key|job-.+)$/ },
        { is: "cron", looks: /^\s*(?:[\d*,/-]+ ){4}[\d*,/-]+\s*$/g, wears: /^log-(?:number|quiet)$/ },
        { is: "version", looks: /^\s*v?\d+\.\d+\.\d+(?:[-+]\S+)?\s*$/g, wears: /^release-/ },
        { is: "line of .env", looks: /^\s*(?:export )?[A-Z][A-Z\d]*(?:_[A-Z\d]+)+=/gm, wears: /^(?:shell|code|log)-/ },
        { is: "constant", looks: /(?<![\w./=-])[A-Z][A-Z\d]*(?:_[A-Z\d]+)+(?![\w=-])/g, wears: /./ },
        { is: "shell command", looks: /^\s*(?:\$ )?(?:npx|bunx|bun|npm|pnpm|yarn|curl|docker|git|vigie|export|kubectl) (?=[\w@./-]*[-./@:]|\w+ -|run |add |install)/gm, wears: /^(?:shell|code)-/ },
        { is: "JSON", looks: /[{[]\s*"[^"]*"\s*[:,\]]/g, wears: /^json-/ },
        { is: "frame of a stack", looks: /\bat \S+ \(?\S+:\d+:\d+\)?|(?<![\w/.-])[\w./-]+\.(?:[cm]?[jt]sx?|vue|py|rb|go|php):\d+/g, wears: /^code-/ },
        { is: "file", looks: /(?<![\w/.:@-])(?!(?:Node|Next|Vue|Nuxt|Express)\.js\b)(?:[\w.-]+\/)*[\w-]+\.(?:[cm]?[jt]sx?|vue|css|html|json|ya?ml|sql|webp|avif|png|svg|woff2)(?![\w.:-])/g, wears: /^code-/ },
        { is: "type of an error", looks: /(?<![\w.])[A-Z][A-Za-z]*(?:Error|Exception)(?=: |\s*$)/g, wears: /^(?:error|code-type)$/ },
        { is: "name in snake case", looks: /(?<![\w@./:=-])(?!(?:[a-z][a-z\d]{1,11}_(?=[a-z\d]*\d)|(?:usr|cus|acct|evt)_)[a-z\d]{4,}\b)[a-z][a-z\d]*(?:_[a-z\d]+)+(?![\w@/=.:-])/g, wears: /./ },
        { is: "name in camel case", looks: /(?<![\w@./:=-])(?!iPhone|iPad|iOS|macOS|eBay)[a-z]+(?:[A-Z][a-z\d]+)+(?![\w@/=.:-])/g, wears: /./ },
        { is: "command of a cache", looks: /^(?:get|set|del|mget|hgetall|incr|expire) [^\s/]+:\S+$/gi, wears: /^cache-/ },
      ];
      // What steps back as a whole has a grey unit already.
      const READ = new Set(["--k-text", "--k-lit"].map((name) => { const one = place.appendChild(document.createElement("i")); one.style.color = `var(${name})`; const { color } = getComputedStyle(one); one.remove(); return color; }));
      const LIT = (() => { const one = place.appendChild(document.createElement("i")); one.style.color = "var(--k-lit)"; const { color } = getComputedStyle(one); one.remove(); return color; })();
      const AMOUNT = /^\s*[<>~]?\d[\d.,]*[ \u00a0](?:ms|s|min|h|d)\s*$/;
      const ID = /^\s*(?:(?:[a-z][a-z\d]{1,11}_(?=[a-z\d]*\d)|(?:usr|cus|acct|evt)_)[a-z\d]{4,}|(?=.*\d)(?=.*[a-f])(?:[\da-f]{7,64}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}))\s*$/i;
      for (const [whole, { text, letters }] of places) {
        if (ID.test(text) && letters.some(({ mono }) => !mono)) out.add(`SANS id "${text.trim()}" in "${labelOf(whole).trim().slice(0, 40)}", ${where(whole)}`);
        // The number is read, its unit steps back.
        if (AMOUNT.test(text)) { const said = letters.filter((_, i) => /\S/.test(text[i]!)); if (said.some(({ ink, colour }) => !ink && READ.has(colour))) out.add(`PLAIN unit of a duration "${text.trim()}" in "${labelOf(whole).trim().slice(0, 40)}", ${where(whole)}`); }
        // A language is read by its grammar: a path between quotes is a string there.
        const isValue = whole.closest("[data-piece=field] [data-press]") !== null;
        const isLanguage = letters.some(({ ink }) => /^(?:sql|json|shell)-|^code-(?:keyword|string|variable)$/.test(ink));
        for (const { is, looks, wears, beside } of KINDS) {
          if (isLanguage && is !== "statement") continue;
          // Its look was asserted above. These are read at a glance there too.
          if (isValue && !/^(?:method|path|what varies in a path|statement|address|version|JSON)$/.test(is)) continue;
          if (beside && !(beside.test(labelOf(whole)) || /\//.test(text))) continue;
          for (const match of text.matchAll(looks)) {
            const at = match.index + match[0].search(/\S/);
            const { ink, mono } = letters[at]!;
            const said = `${match[0].trim().slice(0, 60)}`;
            const typed = whole.matches("input, textarea") ? "TYPED" : "PLAIN";
            // The name of the thing a page or a panel is about, in its own header, is white as every name there.
            if (!ink && mono && is === "version" && letters[at]!.colour === LIT && whole.closest("header[data-piece=object] h2")?.textContent === text) continue;
            if (!ink) out.add(`${typed} ${is} "${said}" in "${text.trim().replace(/\s+/g, " ").slice(0, 70)}", ${where(whole)}`);
            else if (!wears.test(ink) && ink !== "error") out.add(`INK ${ink} for a ${is} "${said}"`);
            else if (!mono) out.add(`SANS ${is} "${said}"`);
          }
        }
      }
      return [...out];
    }
  }, { tokens, themes });


/** The names of the tokens, from the file that holds them. */
export const TOKENS = [...(await Bun.file(`${import.meta.dir}/../../web/src/kit/tokens.css`).text()).matchAll(/^  --((?!k-)[a-z]+-[a-z]+): light-dark/gm)].map(([, name]) => name!);
