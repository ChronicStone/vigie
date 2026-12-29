/** What is wrong with how a page is laid out, read in the page itself. */
import { type Page } from "playwright-core";

export interface Looks {
  /** Pixels the page can be slid to the side. */
  sideways: number;
  /** Names that end in "…": of places, of tabs, of buttons, of titles, of columns, and of the thing a row is about. */
  cut: string[];
  /** Text that runs out of the window, and that nothing lets you slide to. */
  outside: string[];
  /** On a phone, what the header of a thing does badly: a second More menu, its name said twice, more room over it than under it. */
  header: string[];
  /** Two words that touch, "40min": in a row of boxes the space at the end of a box is not drawn. */
  glued: string[];
}

export const looksOf = (page: Page): Promise<Looks> =>
  page.evaluate(() => {
    const NAMES = "nav *, h1, h1 *, h2, h2 *, h3, h3 *, button, button *, [role=tab], [role=columnheader] *, [role=gridcell]:first-child, [role=gridcell]:first-child *";
    // Words for screen readers only are one pixel wide.
    const isSeen = (element: Element) => { const { width, height } = element.getBoundingClientRect(); return width > 1 && height > 1 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }); };
    const textOf = (element: HTMLElement) => (element.innerText ?? element.textContent).trim().replace(/\s+/g, " ").slice(0, 60);
    const writes = (element: Element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
    const slides = (element: Element) => { for (let up: Element | null = element; up; up = up.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(up).overflowX)) return true; return false; };
    /** A statement or a sentence is not a name: a list shows how it starts, and its page shows it whole. */
    const isName = (text: string) => text.split(" ").length <= 3 && !/^(select|insert|update|delete|with|create|alter|drop) /i.test(text);
    /** The kit cuts a long name before its last part, which tells it from its neighbours (kit/ident.tsx): some of its start is left, the last part is whole, and all of it is said on hover. */
    const keepsItsEnd = (element: Element) => {
      const name = element.parentElement?.closest<HTMLElement>("[data-cut]");
      const end = name?.lastElementChild;
      return Boolean(end) && element === name!.firstElementChild && element.clientWidth > 24 && end!.clientWidth > 0 && end!.scrollWidth <= end!.clientWidth + 1 && name!.title === name!.textContent;
    };
    const seen = [...document.querySelectorAll<HTMLElement>("body *")].filter(isSeen);
    const isCut = (element: Element) => getComputedStyle(element).textOverflow === "ellipsis" && element.scrollWidth > element.clientWidth + 1;
    // The bar of a phone shortens the title that the page writes whole under it, a rail the name of the row it opens.
    const whole = new Set(seen.filter((element) => writes(element) && !isCut(element)).map(textOf));
    const top = [...document.querySelectorAll<HTMLElement>("main [data-piece=object]")].find((one) => isSeen(one) && !one.closest("aside, [role=dialog], [inert]"));
    /** What is said wrong of it. A line of text has room of its own over and under its letters, a button has none. */
    const headerOf = (object: HTMLElement) => {
      // Its neighbours may stand in a row of their own over it.
      const row = object.querySelector("h2")!.closest("[data-piece=object] > *")!;
      const [box, called, actions] = [row, row.querySelector("h2")!.parentElement!, row.lastElementChild!].map((one) => one.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect];
      const LETTERS = 5;
      const has = actions.height > 0;
      const rooms = [called.top + LETTERS - box.top, ...(has ? [actions.top - called.bottom + LETTERS] : []), box.bottom - (has ? actions.bottom : called.bottom - LETTERS)].map(Math.round);
      const menus = [...document.querySelectorAll("header button[aria-label=More]")].filter((one) => isSeen(one) && !one.closest("aside, [role=dialog]")).length;
      const said = [...document.querySelectorAll<HTMLElement>("h1")].filter(isSeen).map(textOf);
      return [
        ...(menus > 1 || object.querySelector("button[aria-label=More]") ? [`${menus} More menus, or one that is not in the bar`] : []),
        ...(said.includes(textOf(object.querySelector("h2")!)) ? ["its name twice"] : []),
        ...(Math.max(...rooms) - Math.min(...rooms) > 3 ? [`uneven room: ${rooms.join(", ")}`] : []),
      ];
    };
    /** A space that is written, at an edge between two boxes of a row that keeps none between them. */
    const isGlued = (element: Element) => {
      const { display, columnGap, whiteSpace } = getComputedStyle(element);
      if (!/flex|grid/.test(display) || parseFloat(columnGap) > 0 || /pre/.test(whiteSpace)) return false;
      const parts = [...element.childNodes].filter((node) => node.textContent);
      // One under the other, they never touch: the frames of a stack start with their own spaces, under its title.
      const boxOf = (node: Node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
      const beside = (a: Node, b: Node) => { const [one, other] = [boxOf(a), boxOf(b)]; return one.top < other.bottom && other.top < one.bottom; };
      return parts.some((node, i) => i > 0 && beside(parts[i - 1]!, node) && (parts[i - 1]!.textContent!.endsWith(" ") || node.textContent!.startsWith(" ")) && parts[i - 1]!.textContent!.trim() && node.textContent!.trim());
    };
    return {
      glued: [...new Set(seen.filter(isGlued).map((element) => textOf(element)))],
      header: top && innerWidth <= 600 ? headerOf(top) : [],
      sideways: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      cut: [...new Set(seen.filter((element) => element.matches(NAMES) && isCut(element) && !keepsItsEnd(element)).map(textOf).filter((text) => isName(text) && !whole.has(text)))],
      outside: [...new Set(seen.filter((element) => writes(element) && element.getBoundingClientRect().right > innerWidth + 1 && !slides(element)).map(textOf))],
    };
  });
