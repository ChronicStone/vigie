/**
 * The screens Vigie draws, and the blocks each one is made of. A block keeps its name from version to version: a
 * definition that places it must go on working.
 */
export const SCREENS = {
  home: ["chart", "now", "routes", "issues", "jobs", "machines"],
  sidebar: ["home", "issues", "alerts", "automations", "logs", "traces", "explore", "dashboards", "services", "jobs", "releases", "web", "flows", "customers", "statusPage"],
  /** `source`, `error`, `same`, `rounds` and `asked` are beside the rest, `same` being what else is done for the same thing. `later`: each time it was put off, `rounds`: the other runs that have its id. */
  run: ["waits", "others", "tries", "later", "steps", "logs", "source", "error", "same", "rounds", "asked"],
  /** What is beside the drawing of a trace, for its request and for any other step of it. */
  request: ["summary", "cause", "statement", "tokens", "answer", "logs", "source", "host", "fields"],
  step: ["summary", "cause", "statement", "tokens", "answer", "logs", "source", "host", "fields"],
  /** `agent`: the fix of an agent, `asks`: what it asks, `session`: what it did. `errors`: how many in each hour or day. `session`, `errors`, `releases`, `common`, `customers` and `timeline` are beside the rest. */
  issue: ["agent", "asks", "proof", "cause", "place", "occurrence", "group", "session", "errors", "releases", "common", "customers", "timeline"],
  log: ["message", "cause", "stack", "trace", "fields", "drawn"],
  /** `step`, `ran`, `source` and `facts` are beside the rest: the step you are on, what ran behind it, and where it is written. */
  entity: ["steps", "logs", "story", "step", "ran", "source", "facts"],
} as const satisfies Record<string, readonly string[]>;
export type ScreenName = keyof typeof SCREENS;
/** The parts of each screen, by name. */
export type BlockOf = { [S in ScreenName]: (typeof SCREENS)[S][number] };
