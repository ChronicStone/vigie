/**
 * The database runs a few reads at a time and refuses the others, so they wait their turn here.
 *
 * - The same read asked twice at once runs once.
 * - A read that nobody waits for any more is stopped, or never starts.
 * - Whoever has the fewest running goes first: a page with thirty reads does not hold up one with a single read.
 * - Vigie's own work, such as checking alerts, has places that pages cannot take, and leaves the others to them.
 */
export type Asker = { id: string; own?: boolean; left?: AbortSignal };
type Places = { all: number; own: number; pages: number };
type Task = { key: string; asker: string; own: boolean; run: (stop: AbortSignal) => Promise<unknown>; stop: AbortController; waitedBy: number; answer: Promise<unknown>; settle: { resolve: (value: unknown) => void; reject: (reason: unknown) => void }; since: number };

/** The page that asked is gone, so nobody reads this. */
export class Left extends Error {
  constructor() {
    super("Nobody waits for this read any more.");
  }
}
export class QueueFull extends Error {}

export class ReadQueue {
  #running = new Set<Task>();
  #waiting: Task[] = [];
  #known = new Map<string, Task>();
  constructor(
    public places: Places,
    readonly longest: number,
    readonly patience: number,
  ) {}

  get state() {
    return { running: this.#running.size, waiting: this.#waiting.length };
  }

  run<T>(key: string, asker: Asker, run: (stop: AbortSignal) => Promise<T>): Promise<T> {
    if (asker.left?.aborted) return Promise.reject(new Left());
    // Shared between pages, never between a page and Vigie's own work: they do not wait in the same places.
    const name = `${asker.own ? "own" : "page"}|${key}`;
    const task = this.#known.get(name) ?? this.#add(name, asker, run);
    if (!task) return Promise.reject(new QueueFull());
    task.waitedBy++;
    const { left } = asker;
    if (!left) return task.answer as Promise<T>;
    return new Promise<T>((resolve, reject) => {
      const leave = () => {
        reject(new Left());
        if (--task.waitedBy === 0) this.#forget(task);
      };
      left.addEventListener("abort", leave, { once: true });
      const heard = () => left.removeEventListener("abort", leave);
      (task.answer as Promise<T>).then(resolve, reject).finally(heard);
    });
  }

  #add(key: string, asker: Asker, run: Task["run"]) {
    if (this.#waiting.length >= this.longest) return null;
    const { promise: answer, resolve, reject } = Promise.withResolvers<unknown>();
    // Everyone may have left by the time it fails.
    answer.catch(() => {});
    const task: Task = { key, asker: asker.id, own: Boolean(asker.own), run, stop: new AbortController(), waitedBy: 0, answer, settle: { resolve, reject }, since: performance.now() };
    this.#known.set(key, task);
    this.#waiting.push(task);
    this.#next();
    return task;
  }

  #forget(task: Task) {
    if (this.#known.get(task.key) === task) this.#known.delete(task.key);
    this.#waiting = this.#waiting.filter((one) => one !== task);
    task.stop.abort(new Left());
    task.settle.reject(new Left());
  }

  #next() {
    for (;;) {
      const count = (match: (task: Task) => boolean) => [...this.#running].filter(match).length;
      if (this.#running.size >= this.places.all) return;
      const own = count((task) => task.own);
      const pages = this.#running.size - own;
      const allowed = this.#waiting.filter((task) => (task.own ? own < this.places.own : pages < this.places.pages));
      const first = allowed.toSorted((a, b) => Number(b.own) - Number(a.own) || count((task) => task.asker === a.asker) - count((task) => task.asker === b.asker) || a.since - b.since)[0];
      if (!first) return;
      this.#waiting = this.#waiting.filter((task) => task !== first);
      if (performance.now() - first.since > this.patience) {
        this.#known.delete(first.key);
        first.settle.reject(new QueueFull());
        continue;
      }
      void this.#start(first);
    }
  }

  async #start(task: Task) {
    this.#running.add(task);
    try {
      task.settle.resolve(await task.run(task.stop.signal));
    } catch (error) {
      task.settle.reject(error);
    } finally {
      this.#running.delete(task);
      if (this.#known.get(task.key) === task) this.#known.delete(task.key);
      this.#next();
    }
  }
}
