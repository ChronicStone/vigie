import { Code } from "../kit/index.ts";

type Written = { line: number; lines: { n: number; text: string }[] };
const sourceOf = (source: Written, short: boolean): Written => ({ line: source.line, lines: source.lines.filter(({ n }) => Math.abs(n - source.line) <= (short ? 3 : 5)) });
const Source = ({ line, lines }: Written) => <Code lang="ts" from={lines[0]?.n} hit={line}>{lines.map(({ text }) => text).join("\n")}</Code>;
export const linesOf = (source: Written, short: boolean) => sourceOf(source, short).lines.length;
/** The lines around the one that matters. `short`: in a rail. */
export const Lines = ({ source, short }: { source: Written; short: boolean }) => <Source {...sourceOf(source, short)} />;
