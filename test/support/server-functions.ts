import { Glob } from "bun";
import { createPlugin, fromCrossJSON, type SerovalNode, toJSONAsync } from "seroval";

/** The built app addresses its server functions by a key made at build time. This has the key of each name. */
export async function keys() {
  const found = new Map<string, string>();
  for await (const file of new Glob("dist/server/assets/*.js").scan())
    for (const [, id, name] of (await Bun.file(file).text()).matchAll(/createServerRpc\(\{\s*id: "([^"]+)",\s*name: "(\w+)"/g)) found.set(name!, id!);
  return found;
}
/** Errors travel with their message only. The router keeps its own reader for them to itself. */
const errors = createPlugin<Error, { message: SerovalNode }>({
  tag: "$TSR/Error",
  test: () => false,
  parse: {},
  serialize: () => "",
  deserialize: ({ message }, { deserialize }) => new Error(deserialize(message) as string),
});

let known: Promise<Map<string, string>> | undefined;

type Asked = { data?: unknown; method?: "GET" | "POST"; headers?: Record<string, string> };

/** Calls a server function as the browser does. Gives its answer, or the text of its refusal. */
export async function callServerFunction(base: string, name: string, { data, method = "GET", headers = {} }: Asked = {}): Promise<{ answer: unknown } | { refused: string }> {
  const id = (await (known ??= keys())).get(name);
  if (!id) throw new Error(`The built app has no function called ${name}. Build it again.`);
  const payload = data === undefined ? undefined : JSON.stringify(await toJSONAsync({ data }));
  const url = new URL(`/_serverFn/${id}`, base);
  if (payload && method === "GET") url.searchParams.set("payload", payload);
  const response = await fetch(url, {
    method,
    headers: { "x-tsr-serverfn": "true", accept: "application/x-tss-framed, application/x-ndjson, application/json", origin: new URL(base).origin, ...(method === "POST" && { "content-type": "application/json" }), ...headers },
    ...(method === "POST" && payload && { body: payload }),
  });
  const { result, error } = fromCrossJSON(await response.json(), { refs: new Map(), plugins: [errors] }) as { result?: unknown; error?: { message: string } };
  return error ? { refused: error.message } : { answer: result };
}
