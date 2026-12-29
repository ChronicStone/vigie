import { hashKey, QueryClient, useMutation, useQuery, useQueryClient, type QueryKey, type UseQueryOptions } from "@tanstack/react-query";
import { useScope } from "./scope.ts";
import { clock } from "./clock.ts";

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 10_000, gcTime: 10 * 60_000, retry: (count, error) => count < 1 && errorStatus(error) >= 500, refetchOnWindowFocus: false } },
});

/** Server errors carry their status in front of the message: "404|This trace has no spans left." */
export const errorStatus = (error: unknown) => Number((error instanceof Error ? error.message : "").match(/^(\d{3})\|/)?.[1] ?? 500);
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^\d{3}\|/, "");

export type AnyFn = (options: any) => Promise<any>;
type Input<F extends AnyFn> = NonNullable<Parameters<F>[0]> extends { data: infer D } ? D : undefined;
type Output<F extends AnyFn> = Awaited<ReturnType<F>>;
type Scope = { env: string; from: number; to: number; services?: string };
/** What a question asks besides the period, the environment and the services. */
export type Extra<F extends AnyFn> = Omit<Input<F>, keyof Scope>;
type Options<F extends AnyFn> = Partial<Omit<UseQueryOptions<Output<F>, Error>, "queryKey" | "queryFn">> & { /** What else of the question may change while its last answer stays, because the page says of which it is. */ moves?: readonly string[] };

export const keyOf = (fn: AnyFn) => (fn as AnyFn & { url?: string }).url ?? fn.name;

/** The period, a word that is typed and how much is asked: they move in a question that is still about the same thing. */
const MOVES = ["from", "to", "q", "text", "find", "most", "limit"];
const aboutOf = (key: QueryKey, moves: readonly string[]) => hashKey(key.map((part) => (typeof part === "object" && part !== null && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).filter(([name]) => !moves.includes(name))) : part)));
/** The last answer, while the next one comes. Never that of another record, environment or tab: it would be read, and acted on, under the wrong name. */
export const lastOf = (key: QueryKey, moves: readonly string[] = []) => {
  const all = [...MOVES, ...moves];
  return <T>(last: T | undefined, asked: { queryKey: QueryKey } | undefined) => (asked && aboutOf(asked.queryKey, all) === aboutOf(key, all) ? last : undefined);
};

/** One question to the server: what it is about, and what stands in for its answer until it comes. */
export const questionOf = <F extends AnyFn>(fn: F, data: Input<F>, moves?: readonly string[]) => {
  const queryKey = [keyOf(fn), data];
  return { queryKey, queryFn: ({ signal }: { signal: AbortSignal }): Promise<Output<F>> => fn({ data, signal }), placeholderData: lastOf(queryKey, moves) };
};

/** The newest answer of the same question, a moment ago: the same length of time, or the same beginning. A period somebody chose since then has none. */
export function lastGood(client: QueryClient, key: QueryKey) {
  const timeOf = (one: QueryKey) => (one[1] ?? {}) as { from?: number; to?: number };
  const about = aboutOf(key, ["from", "to"]);
  const { from = 0, to = 0 } = timeOf(key);
  const same = (one: QueryKey) => { const at = timeOf(one); return aboutOf(one, ["from", "to"]) === about && (at.from === from || (at.to ?? 0) - (at.from ?? 0) === to - from); };
  return client.getQueryCache().findAll({ queryKey: key.slice(0, 1), predicate: ({ state, queryKey }) => state.data !== undefined && same(queryKey) }).toSorted((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]?.state;
}

/** Alerts are checked twice a minute. Every page that says how one stands asks again as often, or two of them would say two figures. */
export const CHECKED = 30_000;

/** Calls a server function. The answer stays on screen while the period moves, and when the next one does not come, so the page never blinks. */
export function useFn<F extends AnyFn>(fn: F, data: Input<F>, { moves, ...options }: Options<F> = {}) {
  const { live, custom } = useScope();
  const client = useQueryClient();
  const question = questionOf(fn, data, moves);
  const asked = useQuery<Output<F>, Error>({ ...question, refetchInterval: live ? 5000 : false, ...options });
  if (custom || !asked.isError || asked.data !== undefined) return asked;
  const last = lastGood(client, question.queryKey);
  return last ? ({ ...asked, data: last.data, dataUpdatedAt: last.dataUpdatedAt } as unknown as typeof asked) : asked;
}

/** The same, under the global time, environment and service scope. */
export function useScoped<F extends AnyFn>(fn: F, extra: Extra<F>, options: Options<F> = {}) {
  const scope = useScope();
  return useFn(fn, { ...scope.params, ...extra } as Input<F>, options);
}

/**
 * Everything on screen is asked again. The library keeps a first answer that is still on its way, and it was read before the change: that one is dropped.
 * Only what is on screen: a page that is being opened waits for its own answer, and would fail without it.
 */
export async function askAgain(client: QueryClient) {
  await client.cancelQueries({ predicate: (one) => one.state.data === undefined && one.isActive() });
  await client.invalidateQueries();
}

/** The last ask of each function that has no answer yet. */
const onItsWay = new Map<string, { ask: string; sent: Promise<unknown> }>();
/** Asked again before its answer, by a key that is held or pressed twice, it is the same ask: one is sent, and both have its answer. With another one between them it is not: off, on and off again ends on off. */
export function askOnce<F extends AnyFn>(fn: F, data: Input<F>): Promise<Output<F>> {
  const name = keyOf(fn);
  const ask = hashKey([data]);
  const last = onItsWay.get(name);
  if (last?.ask === ask) return last.sent as Promise<Output<F>>;
  const sent = fn({ data }).finally(() => { if (onItsWay.get(name)?.sent === sent) onItsWay.delete(name); });
  onItsWay.set(name, { ask, sent });
  return sent as Promise<Output<F>>;
}

/** What was asked of the app is known here once its own events come, a few seconds later, and then how it went. */
export const ONCE_TOLD = [7_000, 20_000];
export function useAct<F extends AnyFn>(fn: F, /** When to look again after it was done, in ms. */ later: readonly number[] = []) {
  const client = useQueryClient();
  const look = () => {
    clock.acted();
    void askAgain(client);
  };
  return useMutation<Output<F>, Error, Input<F>>({
    mutationFn: (data) => askOnce(fn, data),
    onSuccess: () => {
      look();
      for (const after of later) setTimeout(look, after);
    },
  });
}
