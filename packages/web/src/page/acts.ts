import { later, now } from "./clock.ts";
import { hex } from "./left.ts";
import { round, shapeOf, when } from "./look.ts";
import { type Fields } from "./send.ts";

/**
 * What someone waits for: a load, a navigation, or what a click asked for. The calls made meanwhile are its own, so that
 * a trace goes from the button to the query of the server behind it.
 */
export type Act = { name: string; trace: string; span: string; parent?: string; start: number; /** When something of it last happened. */ last: number; open: number; calls: number; failed: number; slowest: number; slow: string; /** Of a page that stays out: nothing of it is said. */ apart?: boolean; over?: () => void };
export type Call = { done(status: number, why?: string): void; trace: string; span: string };

/** Nobody answered. */
export const LOST = "no answer";
/** Nothing more happened for this long: it is over. */
const QUIET = 1_000;
/** A connection that is held open is no wait. */
const LONGEST = 30_000;

export function openActs(send: (fields: Fields) => void, note: (crumb: Fields) => void) {
  let act: Act | undefined;
  /** Over for the person, and still waiting. */
  const left = new Set<Act>();
  let wait = () => {};
  /** The trace that has left already with what is read now, and the one of the last act. */
  let [sent, last]: [string | undefined, string | undefined] = [undefined, undefined];
  /** Since it was last asked, those that the server answered with an error of its own. */
  let broken = 0;
  /** The last thing someone pressed. */
  let click: { says: string; at: number; act?: Act } | undefined;
  /** Files that nobody asked for, by their address: they are there, and are no call. */
  const files = new Set<string>();
  /** Of a press that only asked for such files, there is nothing to say. */
  const isSaid = (one: Act) => !one.apart && (one.calls > 0 || !one.name.startsWith("click "));

  /** Something else begins. What it still waits for is its own, so its span is said when that is there. */
  function end(one = act) {
    if (!one || one !== act) return;
    wait();
    act = undefined;
    one.over?.();
    if (one.open) left.add(one);
    else say(one);
  }
  function say(one: Act) {
    left.delete(one);
    if (!isSaid(one)) return;
    send({ span: one.name, trace_id: one.trace, span_id: one.span, parent_id: one.parent, time: when(one.start), durationMs: round(one.last - one.start), calls: one.calls || undefined });
  }
  function touch(one: Act) {
    one.last = now();
    if (one !== act) return;
    wait();
    wait = later(end, one.open ? Math.max(0, LONGEST - one.last + one.start) : QUIET);
  }
  function begin(name: string, start = now(), { trace = sent && sent !== last ? sent : hex(16), parent, over }: { trace?: string; parent?: string; over?: () => void } = {}): Act {
    end();
    last = trace;
    act = { name, trace, parent, over, span: hex(8), start, last: now(), open: 0, calls: 0, failed: 0, slowest: 0, slow: "" };
    touch(act);
    return act;
  }
  /** Something of it goes on until this is called. */
  function hold(one: Act) {
    one.open++;
    touch(one);
    return () => {
      one.open--;
      touch(one);
      if (!one.open && left.has(one)) say(one);
    };
  }
  /** What the call that starts now is for. */
  function ownerOf(at: number) {
    if (click && at - click.at < QUIET && (!act || act.start < click.at)) click.act = begin(`click ${click.says}`, click.at);
    return act;
  }

  return {
    begin,
    end,
    files,
    isSaid,
    /** They leave: nobody will be there when it answers. */
    leave() {
      end();
      left.forEach(say);
    },
    hold,
    /** Said before this file was there. */
    left: (trace?: string) => void (sent = trace),
    pressed(says: string) {
      click = { says, at: now() };
      return click;
    },
    /** What a press asked for, when it is still going on: some routers load a page before they go to it. */
    begun: () => (act && click?.act === act ? act : undefined),
    broken: () => { const were = broken; broken = 0; return were; },
    /** Somebody waits for an answer. */
    waits: () => Boolean(act?.open),
    /** When what goes on now was asked for. */
    asked: (at = now()) => (click && at - click.at < QUIET ? click.at : at),
    /** `quiet`: it is said when it fails, and it is a file of the page when it does not. */
    call(method: string, url: URL, quiet = false, known?: { trace: string; span: string }): Call {
      const start = now();
      const one = ownerOf(start);
      const mine = url.origin === location.origin;
      const { trace, span } = known ?? { trace: one?.trace ?? hex(16), span: hex(8) };
      const release = one && hold(one);
      if (one && !quiet) one.calls++;
      return {
        trace,
        span,
        done(status, why) {
          const took = round(now() - start);
          if (one?.apart) return release!();
          if (quiet) {
            // Given up is no failure: the framework does so when they go somewhere else.
            if (why === "aborted" || (status > 199 && status < 400)) {
              if (!why) files.add(url.href.replace(/#.*/, ""));
              return release?.();
            }
            if (one) one.calls++;
          }
          // Now, since the words of the app are known once its files have run.
          const path = shapeOf(url.pathname);
          const failed = why === LOST || status > 499;
          // Who is asked is said of others alone: the site itself is no provider of its own page.
          const name = `${method} ${mine ? "" : url.host}${path}`;
          send({ span: name, kind: "client", trace_id: trace, span_id: span, parent_id: one?.trace === trace ? one.span : undefined, time: when(start), durationMs: took, failed: failed || undefined, "http.request.method": method, "http.response.status_code": status || undefined, "url.template": path, "server.address": mine ? undefined : url.host, "error.type": why });
          note({ category: "fetch", method, url: name.slice(method.length + 1), status: status || undefined, says: why });
          if (status > 499) broken++;
          if (!one) return;
          if (failed) one.failed++;
          if (took > one.slowest) [one.slowest, one.slow] = [took, name];
          release!();
        },
      };
    },
  };
}
export type Acts = ReturnType<typeof openActs>;
