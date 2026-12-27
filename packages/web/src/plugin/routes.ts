import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

type Folders = { root: string; /** Of a file, the part of the address it adds. None when it is no page. */ page: (name: string) => string | undefined; hidden: RegExp };
const NEXT_APP: Omit<Folders, "root"> = { page: (name) => (/^page\.([jt]sx?|mdx?)$/.test(name) ? "" : undefined), hidden: /^_|^\(\.+\)/ };
const NEXT_PAGES: Omit<Folders, "root"> = { page: (name) => { const [, plain] = /^([^_].*)\.([jt]sx?|mdx?)$/.exec(name) ?? []; return plain && (plain === "index" ? "" : `/${plain}`); }, hidden: /^api$/ };
const SVELTE: Omit<Folders, "root"> = { page: (name) => (/^\+page(@.*)?\.svelte$/.test(name) ? "" : undefined), hidden: /^$/ };

function walk({ root, page, hidden }: Folders): string[] {
  const found: string[] = [];
  const into = (folder: string, route: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const added = entry.isDirectory() ? undefined : page(entry.name);
      if (added !== undefined) found.push(`${route}${added}` || "/");
      // A group and a slot are folders that are not in the address.
      if (entry.isDirectory() && !hidden.test(entry.name)) into(join(folder, entry.name), /^\(.*\)$|^@/.test(entry.name) ? route : `${route}/${entry.name}`);
    }
  };
  if (existsSync(root)) into(root, "");
  return found;
}

const partsOf = (route: string) => route.split("/").filter(Boolean);
/** How much of the address each part names, from left to right. */
const weight = (route: string) => partsOf(route).map((part) => (part.startsWith("[[") ? "3" : part.startsWith("[...") ? "4" : part.startsWith("[") ? "2" : "1")).join("");
/** Those that name most come first, as the frameworks choose them. */
const sorted = (routes: string[]) => [...new Set(routes)].toSorted((a, b) => weight(a).padEnd(20, "2").localeCompare(weight(b).padEnd(20, "2")) || a.localeCompare(b));

export const nextRoutes = (root: string) => sorted([...["app", "src/app"].flatMap((folder) => walk({ root: join(root, folder), ...NEXT_APP })), ...["pages", "src/pages"].flatMap((folder) => walk({ root: join(root, folder), ...NEXT_PAGES }))]);
export const svelteRoutes = (root: string) => sorted(walk({ root: join(root, "src/routes"), ...SVELTE }));
