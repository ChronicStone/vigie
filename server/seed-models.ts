import { type Customer } from "../definitions/people/customers.ts";

/** The shop's four uses of AI models, as the spans that OpenTelemetry's conventions ask for. */
export type Made = { id: string; parent: string; name: string; kind: 1 | 2 | 3; at: number; took: number; attributes: Record<string, unknown>; error?: string };
export type ModelWork = { spans: Made[]; route: string; status: number; took: number; failure: string };

const rand = (max = 1) => Math.random() * max;
const between = (least: number, most: number) => Math.round(least + rand(most - least));
const pick = <T>(list: readonly T[]) => list[Math.floor(rand(list.length))]!;
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
const code = (at: string, name: string) => ({ "code.file.path": at.split(":")[0], "code.line.number": Number(at.split(":")[1]), "code.function.name": name });
const said = (role: string, ...parts: object[]) => ({ role, parts });
const text = (content: string) => ({ type: "text", content });

type Call = { agent: string; provider: string; model: string; at: string; by: string; read: number; wrote: number; cached?: number; stop?: string; asked?: object[]; answer?: object; conversation?: string; operation?: string };
const BUSY = "529 overloaded";

const HELP = [
  { ask: (order: number) => `Where is my order ${order}? I paid this afternoon.`, answer: (order: number) => `Your order ${order} is paid. Its parcel label is not printed yet, so it has not left our workshop. I will write to you as soon as it does.`, found: (order: number) => ({ order, state: "paid", parcel: null }) },
  { ask: (order: number) => `Can I still change the address of order ${order}?`, answer: (order: number) => `Yes. Order ${order} leaves tomorrow morning, so you can change its address until tonight, on the page of the order.`, found: (order: number) => ({ order, state: "preparing", leaves: "tomorrow 08:00" }) },
  { ask: (order: number) => `The lamp in order ${order} came broken. What do I do?`, answer: () => "I am sorry about that. Send us one picture of the lamp and of its box: we send a new one the same day, and you keep the broken one.", found: (order: number) => ({ order, state: "delivered", lines: [{ product: "Oslo lamp", quantity: 1 }] }) },
];

export function modelWork(start: number, customer: Customer, order: number): ModelWork {
  const spans: Made[] = [];
  const root = newId();
  let at = start + 3;
  const put = (span: Omit<Made, "id" | "at"> & { id?: string; at?: number }) => { const made = { id: newId(), at, ...span }; spans.push(made); if (span.at === undefined) at += span.took + 1; return made; };
  /** One call, and the ones before it that the provider refused. Says whether it got its answer. */
  const call = (parent: string, one: Call, tries = 3): boolean => {
    const busy = one.provider !== "ollama" && rand() < (one.agent === "help-desk" ? 0.07 : 0.03);
    const operation = one.operation ?? "chat";
    const attributes = { "gen_ai.operation.name": operation, "gen_ai.provider.name": one.provider, "gen_ai.request.model": one.model, "gen_ai.agent.name": one.agent, "gen_ai.conversation.id": one.conversation, "gen_ai.input.messages": one.asked && JSON.stringify(one.asked), "server.address": one.provider === "ollama" ? "models.internal" : `api.${one.provider}.com`, ...code(one.at, one.by) };
    if (busy) {
      put({ parent, name: `${operation} ${one.model}`, kind: 3, took: between(300, 1400), attributes: { ...attributes, "error.type": "529" }, error: BUSY });
      if (tries === 1) return false;
      at += 1000;
      return call(parent, one, tries - 1);
    }
    const wait = operation === "embeddings" ? undefined : between(260, 900);
    put({ parent, name: `${operation} ${one.model}`, kind: 3, took: (wait ?? 12) + one.wrote * (6 + rand(5)) + rand(20), attributes: { ...attributes, "gen_ai.response.model": one.model, "gen_ai.usage.input_tokens": one.read, "gen_ai.usage.output_tokens": operation === "embeddings" ? undefined : one.wrote, "gen_ai.usage.cache_read.input_tokens": one.cached, "gen_ai.response.finish_reasons": one.stop && JSON.stringify([one.stop]), "gen_ai.response.time_to_first_chunk": wait && wait / 1000, "gen_ai.output.messages": one.answer && JSON.stringify([one.answer]) } });
    return true;
  };
  const sql = (parent: string, statement: string, place: string, by: string) => put({ parent, name: `pg.query:SELECT ${/FROM "(\w+)"/.exec(statement)![1]}`, kind: 3, took: 2 + rand(9), attributes: { "db.system": "postgresql", "db.query.text": statement, "server.address": "postgres", ...code(place, by) } });

  let answered = true;
  let route = "";
  const use = rand();
  if (use < 0.4) {
    route = "/v1/help/ask";
    const { ask, answer, found } = pick(HELP);
    const conversation = `conv_${newId()}`;
    const [question, instructions] = [said("user", text(ask(order))), said("system", text("You answer the customers of Comptoir Lune. Look things up before you answer. Two or three sentences."))];
    sql(root, `SELECT "id", "text" FROM "message" WHERE "conversation_id" = $1 ORDER BY "created_at"`, "app/modules/help/ask.ts:24", "HelpController.ask");
    const agent = put({ parent: root, name: "invoke_agent help-desk", kind: 1, at, took: 0, attributes: { "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": "help-desk", "gen_ai.request.model": "gpt-5.5", "gen_ai.conversation.id": conversation, ...code("app/modules/help/ask.ts:38", "HelpDesk.answer") } });
    const asks = said("assistant", { type: "tool_call", id: "call_1", name: "find_order", arguments: { order } });
    const one = { agent: "help-desk", provider: "openai", model: "gpt-5.5", conversation, by: "HelpDesk.answer" };
    answered = call(agent.id, { ...one, at: "app/modules/help/ask.ts:41", read: between(1100, 1900), cached: 1024, wrote: between(40, 110), stop: "tool_calls", asked: [instructions, question], answer: asks });
    if (answered) {
      const tool = put({ parent: agent.id, name: "execute_tool find_order", kind: 1, at, took: 0, attributes: { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": "find_order", "gen_ai.tool.call.arguments": JSON.stringify({ order }), "gen_ai.tool.call.result": JSON.stringify(found(order)), ...code("app/modules/help/tools/order.ts:9", "findOrder") } });
      sql(tool.id, `SELECT "id", "state", "paid_at" FROM "order" WHERE "number" = $1`, "app/modules/orders/read.ts:12", "Order.byNumber");
      sql(tool.id, `SELECT "id", "state", "carrier" FROM "parcel" WHERE "order_id" = $1`, "app/modules/parcels/read.ts:20", "Parcel.ofOrder");
      tool.took = at - tool.at;
      answered = call(agent.id, { ...one, at: "app/modules/help/ask.ts:58", read: between(2100, 3400), cached: 1024, wrote: between(90, 420), stop: "stop", asked: [instructions, question, asks, said("tool", { type: "tool_call_response", id: "call_1", response: found(order) })], answer: said("assistant", text(answer(order))) });
    }
    agent.took = at - agent.at;
    if (!answered) agent.error = BUSY;
  } else if (use < 0.75) {
    route = "/v1/admin/products/:id/text";
    const cut = rand() < 0.03;
    answered = call(root, { agent: "product-texts", provider: "anthropic", model: "claude-sonnet-4-6", at: "app/modules/products/write_text.ts:33", by: "ProductText.write", read: between(700, 2600), wrote: cut ? 1024 : between(160, 620), stop: cut ? "max_tokens" : "end_turn", asked: [said("user", text("Write the text of the Oslo lamp for the shop, from its sheet: brass, 38 cm, warm light."))], answer: said("assistant", text("A brass lamp, 38 cm tall, with a warm light that suits a desk or a bedside table.")) });
  } else {
    route = "/v1/search";
    answered = call(root, { agent: "search", provider: "ollama", model: "bge-m3", operation: "embeddings", at: "app/modules/search/meaning.ts:14", by: "Meaning.of", read: between(4, 40), wrote: 0 });
    sql(root, `SELECT "id", "name" FROM "product" ORDER BY "meaning" <-> $1 LIMIT 24`, "app/modules/search/meaning.ts:22", "Meaning.near");
  }
  const method = route === "/v1/search" ? "GET" : "POST";
  const took = at + 2 - start;
  const status = answered ? 200 : 503;
  spans.unshift({ id: root, parent: "", name: `${method} ${route}`, kind: 2, at: start, took, attributes: { "http.request.method": method, "http.route": route, "http.response.status_code": status, "user.id": customer.person, "workspace.accountId": customer.account }, ...(answered ? {} : { error: "The model never answered" }) });
  return { spans, route: `${method} ${route}`, status, took, failure: answered ? "" : BUSY };
}
