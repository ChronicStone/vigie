import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { Misused } from "../ending.ts";
import { bad, ok, told, VIGIE } from "../say.ts";
import { changeTag, type PageTag } from "./tag.ts";

export type Pages = { url?: string; key?: string; env?: string; version?: string; origins?: string; off?: boolean };

function pagesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : pagesIn(path);
    return entry.isFile() && entry.name.endsWith(".html") ? [path] : [];
  });
}

/** A server gives the small one of a page that has one: it has to say the same. */
const SMALL: Record<string, (text: Buffer) => Uint8Array> = {
  ".gz": (text) => gzipSync(text, { level: 9 }),
  ".br": (text) => brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT, [constants.BROTLI_PARAM_SIZE_HINT]: text.length } }),
};

/** A page in another writing would come back with its accents broken. */
function textOf(file: string) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(file));
  } catch {
    throw new Error(`${file} is not written in UTF-8, so nothing was changed.`);
  }
}

function wantedOf({ url, key, env, version, origins }: Pages): PageTag {
  if (url !== undefined && !/^https?:$/.test(URL.canParse(url) ? new URL(url).protocol : "")) throw new Misused(`--url is the address of your Vigie, such as https://vigie.example.com. "${url}" is not one.`);
  // It is written in a page that everyone can read.
  if (key !== undefined && !key.startsWith("vb_")) throw new Misused("--key takes a browser key, which begins with vb_. Everyone can read it in the page, so no other key may be there.");
  const wanted: PageTag = { url: url?.replace(/\/$/, ""), key, environment: env, release: version, origins: origins?.split(",").map((each) => each.trim()).filter(Boolean) };
  return Object.fromEntries(Object.entries(wanted).filter(([, value]) => value !== undefined));
}

/** One build, in two places: what its pages say of themselves is written anew, and their files stay as they are. */
export function changePages(folder: string, asked: Pages): { changed: number; without: number } {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Misused(`${folder} is not a folder.`);
  const wanted = wantedOf(asked);
  if (asked.off && Object.keys(wanted).length) throw new Misused("--off takes the tag away, so there is nothing else to write in it.");
  if (!asked.off && !Object.keys(wanted).length) throw new Misused(`Say what to change: ${VIGIE} pages dist --env production --version 1.4.2. "${VIGIE} pages --help" lists the others.`);
  const pages = pagesIn(folder).map((file) => {
    let tags = 0;
    const html = textOf(file);
    const next = changeTag(html, (options) => {
      tags++;
      return asked.off ? undefined : { ...options, ...wanted };
    });
    return { file, next, tags, isNew: next !== html };
  });
  const changed = pages.filter(({ tags }) => tags).length;
  // Taken away already is what was asked for.
  if (!changed && !asked.off) throw new Error(`No page in ${folder} has the tag of Vigie. It is there when the build knew VIGIE_URL and VIGIE_BROWSER_KEY.`);
  // Read before any is written: a page that cannot be read leaves all of them as they were.
  for (const { file, next, isNew } of pages) {
    if (!isNew) continue;
    writeFileSync(file, next);
    for (const [ending, made] of Object.entries(SMALL)) if (existsSync(file + ending)) writeFileSync(file + ending, made(Buffer.from(next)));
  }
  return { changed, without: pages.length - changed };
}

/** Nitro wrote down how long each file is, and cuts a page that became longer. */
const isServedByNitro = (folder: string) => basename(folder) === "public" && existsSync(join(dirname(folder), "server/index.mjs"));

export function pages(folder: string | undefined, asked: Pages): number {
  if (!folder) throw new Misused(`Say where the pages are: ${VIGIE} pages dist --env production`);
  const { changed, without } = changePages(resolve(folder), asked);
  told({ changed, without });
  ok(`${asked.off ? "Took Vigie out of" : "Changed"} ${changed} page${changed === 1 ? "" : "s"}${without ? `. ${without} ${without === 1 ? "has" : "have"} no tag` : ""}`);
  if (changed && isServedByNitro(resolve(folder))) bad("Beside this folder is a Nitro server, which knows how long each file was when it was built. If it is what serves these pages, set VIGIE_PAGE_URL, VIGIE_BROWSER_KEY and VIGIE_ENVIRONMENT where it runs instead.");
  return 0;
}
