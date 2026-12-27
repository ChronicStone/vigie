import { isRefused, type Left, openLeft } from "./left.ts";
import { type PageOptions } from "./options.ts";

export const tagOf = () => document.getElementById("vigie") as (HTMLElement & { left?: Left }) | null;

/** What the page says of itself is in its tag, and nowhere else: whoever changes it there, or takes it away, is heard. */
export function fromTag() {
  const tag = tagOf();
  const { options, src, route } = tag?.dataset ?? {};
  // While one writes the app, all of it is in the page already.
  if (!tag || !options || !src) return;
  const said = JSON.parse(options) as PageOptions;
  // Where the page allows its scripts one by one, this one is of a tag that is allowed.
  if (!isRefused(said)) tag.left = openLeft(said, (onerror) => document.head.append(Object.assign(document.createElement("script"), { src, onerror, nonce: tag.nonce, isVigie: true })), "apart" in tag.dataset ? null : route);
}
