import { type Early } from "./early.ts";
import { HERE } from "./here.ts";
import { type PageOptions } from "./options.ts";
import { odd } from "./odd.ts";
import { fitting, KEPT, listed } from "./parts.ts";

export type Fields = Record<string, unknown>;

/** In memory, until they leave. A page that says more than this has a loop in it. */
const MOST = 200;
const EVERY = 5_000;

/** As the page loads, before anything puts its own in its place. What is in the page from the start kept it. */
export const ask = (globalThis as { [HERE]?: Partial<Early> })[HERE]?.left?.ask ?? globalThis.fetch;

/** `sent` lets Vigie correct a clock that is wrong. Nothing but text is said, so that the browser asks no permission first. */
export function openSender({ url, key, service, release, environment }: PageOptions, mayLeave: () => boolean) {
  let waiting: Fields[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let refused = false;
  const later = () => { timer ??= setTimeout(flush, EVERY); };

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!waiting.length || closed || !mayLeave()) return;
    const all = waiting;
    waiting = [];
    for (let kept = 0; all.length; ) {
      const { many, size } = fitting(all);
      say(all.splice(0, many), (kept += size) < KEPT);
    }
  }
  /** `keepalive`: it still arrives when the page is gone. */
  function say(those: Fields[], keepalive: boolean) {
    const body = listed(those);
    if (!body) return;
    ask(`${url}/v1/events?${key ? `key=${encodeURIComponent(key)}&` : ""}sent=${Date.now()}`, { method: "POST", body, keepalive, credentials: "omit" }).then(
      (answer) => {
        const { status, headers } = answer;
        // Until it is read, a browser counts what was sent among what it still keeps.
        answer.text().then(heard).catch(() => {});
        // Refused for what it is. To send it again would change nothing.
        if (status === 401 || status === 403) closed = true;
        else if (status === 404 || status === 429 || status > 499) again(those, Number(headers.get("retry-after")) * 1_000);
      },
      () => again(those),
    );
  }
  function heard(text: string) {
    const { says } = JSON.parse(text) as { says?: string };
    if (says) odd(says);
  }
  /** Later, and only if they are still here: a browser that leaves says that a call failed, and it may have arrived. */
  function again(those: Fields[], wait = 0) {
    setTimeout(() => {
      waiting = [...those, ...waiting].slice(0, MOST);
      flush();
    }, Math.max(wait, 3 * EVERY));
  }

  return {
    flush,
    forget: () => void (waiting = []),
    send(fields: Fields) {
      if (closed || refused || waiting.length >= MOST) return;
      waiting.push({ service, release, environment, ...fields });
      later();
    },
    /** What they answered. After a no, nothing is even remembered. */
    answered(yes: boolean) {
      refused = !yes;
      if (yes) flush();
      else waiting = [];
    },
  };
}
export type Sender = ReturnType<typeof openSender>;
