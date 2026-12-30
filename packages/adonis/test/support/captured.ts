/** What an app says while a test runs, as it would be sent: masked, merged and whole. */
export type Said = Record<string, any>;
export type Captured = {
  /** Each event since the start, in the order they were sent. */
  readonly all: Said[];
  readonly requests: Said[];
  /** One for each try of a job. */
  readonly jobs: Said[];
  readonly commands: Said[];
  clear(): void;
  stop(): void;
  [Symbol.dispose](): void;
};

/** `listen` gives each event to who asks, until they have heard enough. */
export function capturing(listen: (take: (event: object) => void) => () => void): Captured {
  const all: Said[] = [];
  // As it is written for Vigie. The app may go on with what it put in it.
  const stop = listen((event) => void all.push(JSON.parse(JSON.stringify(event)) as Said));
  return {
    all,
    get requests() {
      return all.filter(({ method, path, status }) => method && path && status !== undefined);
    },
    get jobs() {
      // The word that a job began is no try of it.
      return all.filter(({ task, action }) => task?.kind && action !== "task.started");
    },
    get commands() {
      return all.filter(({ command }) => command?.name);
    },
    clear: () => void (all.length = 0),
    stop,
    [Symbol.dispose]: stop,
  };
}
