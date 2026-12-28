import type { Kind } from "../kit/index.ts";
import type { Layouts } from "@web/lib/definitions.ts";
import { toOf } from "@web/lib/subject.ts";
import { orderOf, spoken, type Placed } from "./order.ts";

/** Something of the project in the sidebar: the list of one entity, a dashboard, a way out. */
export type MenuLink = { label: string; to: string; kind: Kind; out?: true };
/** One group of the sidebar. Vigie's own places are given back as they came. */
export type MenuPart<Place> = { title?: string; items: ({ place: Place } | { link: MenuLink })[] };

/** "Status page" is `statusPage` in the definitions. */
const ownName = (label: string) => label.toLowerCase().replace(/ (\w)/g, (_, letter: string) => letter.toUpperCase());

/**
 * The sidebar, in the order the definitions give: `screen("sidebar", (menu) => [menu.home, { Shop: [order, sales] }, ...menu])`.
 * Places that stood together stay together under their title, and what was put between them stands apart. A title is said once.
 */
export function menuOf<Place extends { label: string }>(groups: readonly { title?: string; places: readonly Place[] }[], layouts: Layouts): MenuPart<Place>[] {
  const layout = layouts.screens.sidebar;
  if (!layout) return groups.map(({ title, places }) => ({ title, items: places.map((place) => ({ place })) }));
  const placed = groups.flatMap(({ places }, group) => places.map((place) => ({ name: ownName(place.label), group, place })));
  const parts: (MenuPart<Place> & { from: number })[] = [];
  const add = (item: MenuPart<Place>["items"][number], from: number, title = groups[from]?.title) => {
    const last = parts.at(-1);
    if (last?.from === from) last.items.push(item);
    else parts.push({ from, title: parts.some((part) => part.from === from) ? undefined : title, items: [item] });
  };
  const visit = (item: Placed, title?: string, group = -1): void => {
    if (!("at" in item)) {
      const found = placed.find(({ name }) => name === item.built);
      return found && add({ place: found.place }, title ? group : found.group, title);
    }
    const { at, block } = item;
    if ("group" in block) return block.items.forEach((inner, i) => visit("built" in inner ? { built: inner.built } : { at: [...at, "items", i], block: inner }, block.group, -2 - Number(at.at(-1))));
    if ("row" in block) return block.row.forEach((inner, i) => visit("built" in inner ? { built: inner.built } : { at: [...at, "row", i], block: inner }, title, group));
    const link = linkOf(block, layouts);
    if (link) add({ link }, group, title);
  };
  for (const item of orderOf(placed.map(({ name }) => name), { at: ["screens", "sidebar"], blocks: layout })) visit(item);
  return parts.map(({ title, items }) => ({ title, items }));
}

function linkOf(block: Extract<Placed, { at: unknown }>["block"], { entities, dashboards }: Layouts): MenuLink | undefined {
  if ("entity" in block) return { label: entities[block.entity]?.title ?? spoken(block.entity), to: `/entities/${encodeURIComponent(block.entity)}`, kind: "file" };
  if ("dashboard" in block) return { label: dashboards[block.dashboard]?.title ?? spoken(block.dashboard), to: toOf({ is: "dashboard", id: block.dashboard }).to, kind: "boards" };
  // Nothing on screen fills a gap in the sidebar: only an address written in full leads somewhere.
  if ("link" in block && block.to.every((part) => typeof part === "string")) {
    const to = block.to.join("");
    if (/^(?:https?:\/\/|\/(?!\/)|mailto:)/i.test(to)) return { label: block.link, to, kind: "browser", out: true };
  }
  return undefined;
}
