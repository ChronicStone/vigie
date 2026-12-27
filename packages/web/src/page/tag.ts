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
  // Read now: beside a relative address, a router that has moved on would make another one of it.
  const { href } = new URL(src, document.baseURI);
  const load = (failed: () => void) => {
    // Where the page allows its scripts one by one, this one is of a tag that is allowed.
    const script = Object.assign(document.createElement("script"), { src: href, nonce: tag.nonce, isVigie: true, onerror: () => (script.remove(), failed()) });
    document.head.append(script);
  };
  if (!isRefused(said)) tag.left = openLeft(said, load, "apart" in tag.dataset ? null : route);
}
