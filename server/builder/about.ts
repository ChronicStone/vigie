import { type Block, type FactValue, type Page } from "./block.ts";
import { errorContext, type ErrorContext, requestContext, type RequestContext, runContext, type RunContext } from "./context.ts";
import { type BlockOf, type ClockJson, type Duration } from "../../sdk/json/index.ts";
import { made } from "./made.ts";
import { type ErrorClass, type ErrorPointer, type Job, type ParamsOf, type PayloadOf, pointed, type RoutePointer, type Thing } from "./point.ts";
import { type Said } from "../../sdk/ref.ts";

/** What a page shows, in order. `...page` is all that Vigie shows there by itself. */
export type Showing<Screen extends keyof BlockOf, It> = (page: Page<BlockOf[Screen]>, it: It) => readonly Block[];

type Known<Screen extends keyof BlockOf, It> = {
  /** Who looks after it. Its issues and alerts say so. */
  owner?: string;
  /** Who is told when it is late or slow, and of an error the first time and when it comes back: names of channels. */
  notify?: string | readonly string[];
  /** False: it is expected, and never becomes an issue. `after`: only once it has failed this many times in a row. */
  problem?: false | { after: number };
  /** One line that says what this one was about, in every list. */
  says?: (it: It) => Said;
  /** Columns to add to the lists of these. */
  columns?: (it: It) => Readonly<Record<string, FactValue>>;
  show?: Showing<Screen, It>;
};
/** How long a normal one takes, at most. */
type Expected = { within?: Duration };
/** When it must run. `late`: how long to wait before telling somebody. One more turn, or ten minutes after the time. */
type OnTime = { every?: never; at?: never } | { every: Duration; at?: never; late?: Duration } | (Extract<ClockJson, { at: unknown }> & { every?: never; late?: Duration });

export type JobOptions<Payload> = Known<"run", RunContext<Payload>> & Expected & OnTime;
export type RouteOptions<Params> = Known<"request", RequestContext<Params>> & Expected;
export type ErrorOptions<E> = Omit<Known<"issue", ErrorContext<E>>, "says"> & {
  /** Why it happens, for a person who has never seen it. */
  why?: string | ((error: ErrorContext<E>) => Said);
  /** What to do about it. */
  fix?: string | ((error: ErrorContext<E>) => Said);
};

export interface About {
  readonly vigie: "about";
  readonly points: "job" | "route" | "error";
  readonly name: string;
  readonly options: JobOptions<unknown> & RouteOptions<unknown> & ErrorOptions<Error>;
  readonly context: () => never;
}

/** What Vigie should know about a kind of error: whether it is a problem, why it happens, what to do. */
export function about<E extends ErrorClass>(error: E, options: ErrorOptions<InstanceType<E>>): About;
export function about(error: ErrorPointer, options: ErrorOptions<Error>): About;
/** What Vigie should know about a route: who looks after it, how fast it should be, what its page shows. */
export function about<R extends RoutePointer>(route: R, options: RouteOptions<ParamsOf<R>>): About;
/** What Vigie should know about a job: who looks after it, when it runs, how long it takes, what a run shows. */
export function about<J extends Job>(job: J, options: JobOptions<PayloadOf<J>>): About;
export function about(thing: Thing, options: object): About {
  const { points, name } = pointed(thing);
  const context = { job: runContext, route: requestContext, error: errorContext }[points] as () => never;
  return made({ vigie: "about", points, name, options: options as About["options"], context });
}
