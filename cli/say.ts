const isOurs = (folder: string) => folder.includes("node_modules");
const onPath = () => (process.env.PATH ?? "").split(":").some((folder) => folder && !isOurs(folder) && Bun.which("vigie", { PATH: folder }));
/** What to type to start this again: `bunx` and `npx` run it from a folder of their own, and leave no `vigie` behind. */
export const VIGIE = isOurs(import.meta.dir) && !onPath() ? "npx @vigiejs/cli" : "vigie";

/** What the commands print. Colours only where someone reads them: not in a file, not in a pipe, not with NO_COLOR. */
const inked = (code: number) => (said: string) => (Bun.enableANSIColors ? `\x1b[${code}m${said}\x1b[0m` : said);
export const [bold, dim, red, green] = [inked(1), inked(2), inked(31), inked(32)] as const;
export const ok = (said: string) => console.log(`${green("✓")} ${said}`);
export const bad = (said: string) => console.log(`${red("✗")} ${said}`);

/**
 * What a Vigie answers, as a terminal may show it. Names in it were chosen by whoever sent telemetry, and a control
 * character in one of them could move the cursor, rewrite a line above or name the window.
 */
export const plain = (text: string) => text.replace(/\r(?!\n)|(?![\t\r\n])\p{Cc}/gu, "");
export const plainly = <T>(text: string) => JSON.parse(text, (_, value: unknown) => (typeof value === "string" ? plain(value) : value)) as T;
