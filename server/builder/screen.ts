import { type Block, type Page } from "./block.ts";
import { eventContext, type EventContext, requestContext, type RequestContext, runContext, type RunContext } from "./context.ts";
import { type BlockOf, type ScreenName } from "../../sdk/json/index.ts";
import { made } from "./made.ts";
import { refs, type Refs } from "../../sdk/ref.ts";

type ItOf<S extends ScreenName> =
  S extends "run" ? RunContext
  : S extends "request" ? RequestContext
  : S extends "issue" | "log" | "step" ? EventContext
  : Refs<{}>;
const CONTEXTS: Partial<Record<ScreenName, () => unknown>> = { run: runContext, request: requestContext, issue: eventContext, log: eventContext, step: eventContext };

export interface ScreenDefinition {
  readonly vigie: "screen";
  readonly name: ScreenName;
  readonly show: (page: Page<string>, it: never) => readonly Block[];
  readonly context: () => never;
}
/** Decides what a built-in screen shows, for everybody. For one job, route, error or entity, use its own `show`. */
export const screen = <S extends Exclude<ScreenName, "entity">>(name: S, show: (page: Page<BlockOf[S]>, it: ItOf<S>) => readonly Block[]): ScreenDefinition => made({
  vigie: "screen",
  name,
  show: show as unknown as ScreenDefinition["show"],
  context: (CONTEXTS[name] ?? (() => refs())) as () => never,
});
