import { isKnown, pageAt, shapeOf as shape } from "../known.ts";

/** Words for what is on a page. Never a value, a typed text or an address as it is. */

/** When it was, from the clock of the page to that of the world. */
export const when = (at: number) => Date.now() - performance.now() + at;
export const round = (ms: number) => Math.round(ms * 10) / 10;

/** The values in the address of the page one is on, by the name its router gives them. */
let known: Record<string, unknown> = {};
export const knowParams = (params: Record<string, unknown> = {}) => void (known = params);

/** The address of a page, a link or a call. A value that the router knows is said by its name: `/shops/:slug`. */
export const shapeOf = (path: string) => shape(path, (part) => Object.keys(known).find((key) => encodeURIComponent(String(known[key])) === part || known[key] === part));
/** A file that is always the same: code, a style, a font. */
const OF_APP = /\.(m?js|css|woff2?)$/;
/** A file of a build without the part that changes with each build. Nuxt gives its files no other name. A picture that the code does not name may be of someone: `/uploads/*.jpg`. */
export function fileOf(url: string) {
  const { pathname } = new URL(url, location.href);
  // No file is called so. What follows would read it again from each of its parts.
  if (pathname.length > 1e3) return shapeOf(pathname);
  const path = pathname.replace(/[-.](?=[\w-]*[\dA-Z])[\w-]{8,}(?=\.\w+$)/, "").replace(/\/(?=[\w-]*(\d|[a-z][A-Z]|[A-Z]{2}))[\w-]{8}(?=\.\w+$)/, "/*");
  if (OF_APP.test(path)) return path;
  const at = path.lastIndexOf("/") + 1;
  const name = path.slice(at);
  return shapeOf(path.slice(0, at)) + (isKnown(name) ? name : name.replace(/^.*?(\.\w{2,5})?$/, "*$1"));
}

let readsTexts = true;
/** From here on, only `data-vigie` gives a name. */
export const hideTexts = () => void (readsTexts = false);
/** What a person reads on a control, which the app wrote. Without numbers and e-mails. */
const textOf = (element: Element) => (!readsTexts ? "" : element.getAttribute("aria-label") || (element as HTMLElement).innerText || element.getAttribute("title") || "").trim().replace(/\s+/g, " ").replace(/\S+/g, (word) => word.replace(/^.+@.+|\d+/g, "#")).slice(0, 60);
const PRESSED = "button,a,summary,[data-vigie],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=switch],[role=checkbox]";
/** What it shows is what the app holds, a person or an order, or what someone chooses. Its text is never read. The button of a list shows what was chosen in it. */
const OF_DATA = "a,td,[role=combobox],[aria-haspopup=listbox],[role=listbox],[role=checkbox],[role=switch],[role=radio],[role=menuitemcheckbox],[role=menuitemradio],[role=link],[role=option],[role=row],[role=cell],[role=gridcell],[role=treeitem]";
const FILLED = "input,select,textarea,label,[contenteditable]";

let find: ((path: string) => string | undefined) | undefined;
/** From a router that can be asked which route an address leads to. */
export const findPages = (by: typeof find) => void (find = by);
/** Of a public site, the page that a link leads to is said as that page says itself. */
function pageOf(path: string) {
  try {
    const route = find?.(path);
    return route && pageAt(route, path);
  } catch {
    return undefined;
  }
}

/** Where a link goes: a route here, the name of another site, or `mailto`. In a drawing its address is no text. */
function linkOf(element: Element) {
  try {
    const { origin, pathname, host, protocol } = new URL(element.getAttribute("href")!, document.baseURI);
    return `link to ${origin === location.origin ? (pageOf(pathname) ?? shapeOf(pathname)) : host || protocol.slice(0, -1)}`;
  } catch {
    return "link";
  }
}

/** `around`: what it stood in when it was pressed. One that is gone since cannot say it any more, and is taken for data. */
const isOfData = (element: Element, around?: EventTarget[]) => (around ? around.some((one) => one instanceof Element && one.matches(OF_DATA)) : !element.isConnected || Boolean(element.closest(OF_DATA)));

/** What someone pressed, by the name they know it by: `button "Pay"`. `data-vigie="Open customer"` gives it another, and `data-vigie=""` none: then it is only a place. */
export function pressed(target: Element, around?: EventTarget[]): { element: Element; says: string; fills?: boolean; /** It is a control with a name, and not only a place on the page. */ named?: boolean } {
  const field = target.closest(FILLED);
  if (field) return { element: field, says: field.localName, fills: true };
  const element = target.closest(PRESSED) ?? target;
  const kind = element.getAttribute("role") ?? element.localName;
  const own = element.getAttribute("data-vigie");
  const isLink = element.localName === "a" && element.hasAttribute("href");
  const text = own ?? (element.matches(PRESSED) && !isOfData(element, around) ? textOf(element) : "");
  return { element, says: text ? `${kind} "${text}"` : isLink ? linkOf(element) : placeOf(element), named: Boolean(text) || isLink };
}

/** Where it is on the page: `main > section#cart > img`. */
export function placeOf(node: Node | null | undefined): string {
  const parts: string[] = [];
  for (let element = (node && node.nodeType !== 1 ? node.parentElement : node) as Element | null | undefined; element && element !== document.body && parts.length < 4; element = element.parentElement) {
    const id = element.id && isKnown(element.id) ? `#${element.id}` : "";
    const [name] = element.classList;
    parts.unshift(element.localName + (id || (name ? `.${name}` : "")));
    if (id) break;
  }
  return parts.join(" > ");
}
