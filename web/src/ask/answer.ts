import { pathOf } from "../../../server/lib/path-of.ts";

/** What a model writes, cut in parts to draw. It writes markdown: only what an answer needs of it is read, the rest stays as it was written. */
export type Said = { kind: "text" | "strong" | "code"; text: string } | { kind: "link"; text: string; to: string };
export type Part = { kind: "text"; said: Said[] } | { kind: "title"; said: Said[] } | { kind: "list"; ordered: boolean; items: Said[][] } | { kind: "table"; heads: string[]; rows: Said[][][] } | { kind: "code"; lang: string; text: string };

/** The path of a page of this Vigie. Null for any other address: words from telemetry can steer a model, so its links lead nowhere else. */
export function pageOf(address: string, origin: string) {
  if (!URL.canParse(address, origin)) return null;
  const url = new URL(address, origin);
  url.hash = "";
  const path = pathOf(url);
  return url.origin === new URL(origin).origin && !/^\/(api|mcp|otlp)\b/.test(path) ? path : null;
}

const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
function saidIn(line: string, origin: string): Said[] {
  const said: Said[] = [];
  let at = 0;
  for (const match of line.matchAll(INLINE)) {
    if (match.index > at) said.push({ kind: "text", text: line.slice(at, match.index) });
    at = match.index + match[0].length;
    const [, code, strong, name, address] = match;
    if (code !== undefined) said.push({ kind: "code", text: code });
    else if (strong !== undefined) said.push({ kind: "strong", text: strong });
    else {
      const to = pageOf(address!, origin);
      said.push(to ? { kind: "link", text: name!, to } : { kind: "text", text: `${name} (${address})` });
    }
  }
  if (at < line.length) said.push({ kind: "text", text: line.slice(at) });
  return said;
}

/** A bar that is written in a cell comes as `\|`. */
const cellsIn = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));

/** A line of a list, of a table, a title, a fence, or a line of text. An answer is read again at each word that comes, so a part may be unfinished. */
export function partsOf(answer: string, origin: string): Part[] {
  const parts: Part[] = [];
  let code: { lang: string; lines: string[] } | null = null;
  let open: string[] = [];
  const close = () => {
    if (open.length) parts.push({ kind: "text", said: saidIn(open.join(" "), origin) });
    open = [];
  };
  const fenced = () => { if (code) parts.push({ kind: "code", lang: code.lang, text: code.lines.join("\n") }); code = null; };
  for (const line of answer.split("\n")) {
    const fence = /^\s*```(\w*)/.exec(line);
    if (code) {
      if (fence) fenced();
      else (code as { lines: string[] }).lines.push(line);
      continue;
    }
    if (fence) { close(); code = { lang: fence[1]!, lines: [] }; continue; }
    const item = /^\s*(?:[-*]|(\d+)[.)])\s+(.*)/.exec(line);
    if (item) {
      close();
      const [ordered, said] = [item[1] !== undefined, saidIn(item[2]!, origin)];
      const last = parts.at(-1);
      if (last?.kind === "list" && last.ordered === ordered) last.items.push(said);
      else parts.push({ kind: "list", ordered, items: [said] });
      continue;
    }
    const title = /^#{1,6}\s+(.*)/.exec(line);
    if (title) { close(); parts.push({ kind: "title", said: saidIn(title[1]!, origin) }); continue; }
    if (/^\s*\|/.test(line)) {
      close();
      const last = parts.at(-1);
      // The line of dashes under its heads.
      if (last?.kind === "table" && /^[\s|:-]+$/.test(line)) continue;
      const cells = cellsIn(line).map((cell) => saidIn(cell, origin));
      if (last?.kind === "table") last.rows.push(last.heads.map((_, i) => cells[i] ?? []));
      else parts.push({ kind: "table", heads: cells.map((cell) => cell.map(({ text }) => text).join("")), rows: [] });
      continue;
    }
    if (line.trim()) open.push(line.trim());
    else close();
  }
  close();
  fenced();
  return parts;
}

/** What a tool was asked, in a few words: the first thing it was given. */
export function askedOf(input: string) {
  try {
    const [first] = Object.values(JSON.parse(input) as Record<string, unknown>).filter((value) => typeof value === "string" || typeof value === "number");
    return first === undefined ? "" : String(first);
  } catch {
    return "";
  }
}
