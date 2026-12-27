import { ownNames } from "../lib/own-names.ts";
import { priceOf, type Tokens } from "../lib/model-price.ts";
import { maskAdded, type Masking } from "../lib/redact.ts";
import { messagesIn, toolAsked } from "../lib/said.ts";

/**
 * What a span says about a call to an AI model, an agent, or a tool it used. OpenTelemetry has names for it, which most
 * libraries follow, and some older ones have their own. All of them are read here, once, and written as `vigie.ai.*`:
 * pages, dashboards, alerts and agents know only those. What a call cost is worked out here too, at the price of the day.
 */
type Attributes = Record<string, string>;
export const AI_KINDS = ["model", "agent", "tool"] as const;
type Kind = (typeof AI_KINDS)[number];
type Row = { SpanName: string; SpanAttributes: Attributes; AiKind?: string };

/** A span that has none of these is about something else. Asked of every span, so it stays short. */
const SIGNS = ["gen_ai.operation.name", "gen_ai.request.model", "gen_ai.response.model", "gen_ai.tool.name", "gen_ai.agent.name", "ai.operationId", "openinference.span.kind", "traceloop.span.kind", "llm.request.type", "mcp.method.name"];

const first = (attributes: Attributes, names: readonly string[]) => names.map((name) => attributes[name]?.trim()).find(Boolean) ?? "";
const count = (attributes: Attributes, names: readonly string[]) => names.map((name) => attributes[name]).filter((held) => held !== undefined && held.trim() !== "").map(Number).find((n) => Number.isFinite(n) && n >= 0);

const OPERATIONS: Readonly<Record<string, Kind>> = ownNames({ execute_tool: "tool", retrieval: "tool", invoke_agent: "agent", create_agent: "agent", invoke_workflow: "agent", plan: "agent" });
const OPENINFERENCE: Readonly<Record<string, Kind>> = ownNames({ LLM: "model", EMBEDDING: "model", RERANKER: "model", TOOL: "tool", RETRIEVER: "tool", AGENT: "agent", CHAIN: "agent", GUARDRAIL: "agent", EVALUATOR: "agent" });
const TRACELOOP: Readonly<Record<string, Kind>> = ownNames({ tool: "tool", agent: "agent", workflow: "agent", task: "agent" });

function kindOf(attributes: Attributes, model: string, tokens: Tokens | null): Kind | null {
  // `ai.generateText` is the whole run, and repeats the tokens of each `ai.generateText.doGenerate` inside it.
  const sdk = attributes["ai.operationId"];
  if (sdk) return sdk.endsWith(".toolCall") ? "tool" : /\.do[A-Z]\w*$/.test(sdk) ? "model" : "agent";
  const method = attributes["mcp.method.name"];
  if (method) return method === "tools/call" ? "tool" : null;
  const operation = OPERATIONS[(attributes["gen_ai.operation.name"] ?? "").toLowerCase()];
  if (operation) return operation;
  const inference = OPENINFERENCE[(attributes["openinference.span.kind"] ?? "").toUpperCase()];
  if (inference) return inference;
  const traceloop = TRACELOOP[attributes["traceloop.span.kind"] ?? ""];
  if (traceloop) return traceloop;
  if (attributes["gen_ai.tool.name"]) return "tool";
  return model && (attributes["gen_ai.operation.name"] || attributes["llm.request.type"] || tokens || first(attributes, PROVIDER)) ? "model" : null;
}

const PROVIDER = ["gen_ai.provider.name", "gen_ai.system", "llm.provider", "llm.system"];

/** Reasoning is written too, and paid as such. */
function tokensOf(attributes: Attributes): Tokens | null {
  const read = count(attributes, ["gen_ai.usage.input_tokens", "gen_ai.usage.prompt_tokens", "llm.token_count.prompt", "ai.usage.inputTokens", "ai.usage.promptTokens", "ai.usage.tokens"]);
  const wrote = count(attributes, ["gen_ai.usage.output_tokens", "gen_ai.usage.completion_tokens", "llm.token_count.completion", "ai.usage.outputTokens", "ai.usage.completionTokens"]);
  if (read === undefined && wrote === undefined) return null;
  const cacheRead = count(attributes, ["gen_ai.usage.cache_read.input_tokens", "gen_ai.usage.cache_read_input_tokens", "llm.token_count.prompt_details.cache_read", "ai.usage.cachedInputTokens"]) ?? 0;
  const cacheWrite = count(attributes, ["gen_ai.usage.cache_creation.input_tokens", "gen_ai.usage.cache_creation_input_tokens", "llm.token_count.prompt_details.cache_write"]) ?? 0;
  // Cached tokens are part of what was read. Some libraries pass on the count of a maker that leaves them out.
  const all = read ?? 0;
  return { read: all < cacheRead + cacheWrite ? all + cacheRead + cacheWrite : all, wrote: wrote ?? 0, cacheRead, cacheWrite };
}

const STOPS: Readonly<Record<string, string>> = ownNames({ stop: "done", end_turn: "done", stop_sequence: "done", completed: "done", length: "cut short", max_tokens: "cut short", max_output_tokens: "cut short", tool_calls: "tool", "tool-calls": "tool", tool_use: "tool", tool_call: "tool", function_call: "tool", "content-filter": "refused", content_filter: "refused", refusal: "refused", safety: "refused" });
/** Why it stopped writing: it was done, it asks for a tool, it ran out of tokens, or it was refused. */
function stopOf(attributes: Attributes) {
  const sent = first(attributes, ["gen_ai.response.finish_reasons", "gen_ai.response.finish_reason", "ai.response.finishReason", "llm.finish_reason", "gen_ai.completion.0.finish_reason"]);
  const reason = /[\w-]+/.exec(sent)?.[0].toLowerCase() ?? "";
  return STOPS[reason] ?? reason;
}

/** OpenTelemetry says seconds here, and the AI SDK milliseconds. */
function firstWord(attributes: Attributes) {
  const seconds = count(attributes, ["gen_ai.response.time_to_first_chunk", "gen_ai.server.time_to_first_token"]);
  return seconds === undefined ? count(attributes, ["ai.response.msToFirstChunk"]) : seconds * 1000;
}

const SAID = { "gen_ai.input.messages": ["gen_ai.prompt", "ai.prompt.messages", "ai.prompt", "input.value"], "gen_ai.output.messages": ["gen_ai.completion", "ai.response.toolCalls", "ai.response.text", "ai.response.object", "output.value"], "gen_ai.tool.call.arguments": ["ai.toolCall.args"], "gen_ai.tool.call.result": ["ai.toolCall.result"] } as const;
/** Enough of a long conversation. Its end is what the call was about. */
const MOST_SAID = 32_000;
/** One attribute for each message: `gen_ai.prompt.0.content`, `llm.input_messages.0.message.content`. */
const NUMBERED = /^(?:gen_ai\.(prompt|completion)|llm\.(input|output)_messages)\.(\d+)\.(?:message\.)?(role|content)$/;

/** What was said goes under one name each, so that one rule decides who may read it. */
function gather(attributes: Attributes) {
  for (const [name, others] of Object.entries(SAID)) for (const other of others) {
    const held = attributes[other];
    if (held === undefined || (other.endsWith(".value") && !attributes["openinference.span.kind"])) continue;
    delete attributes[other];
    attributes[name] ||= held;
  }
  const lists = { in: new Map<number, { role?: string; content?: string }>(), out: new Map<number, { role?: string; content?: string }>() };
  for (const name of Object.keys(attributes)) {
    const [, otel, open, index, part] = NUMBERED.exec(name) ?? [];
    if (!part) continue;
    const list = otel === "prompt" || open === "input" ? lists.in : lists.out;
    list.set(Number(index), { ...list.get(Number(index)), [part]: attributes[name] });
    delete attributes[name];
  }
  for (const [name, list] of [["gen_ai.input.messages", lists.in], ["gen_ai.output.messages", lists.out]] as const) if (list.size) attributes[name] ||= JSON.stringify([...list].toSorted(([a], [b]) => a - b).map(([, message]) => message));
  for (const name of Object.keys(SAID)) if ((attributes[name]?.length ?? 0) > MOST_SAID) attributes[name] = shortened(attributes[name]!);
}
function shortened(said: string) {
  let size = 2;
  const kept = (messagesIn(said) ?? []).toReversed().filter((message) => (size += JSON.stringify(message).length + 1) <= MOST_SAID).toReversed();
  return kept.length ? JSON.stringify(kept) : `…${said.slice(-MOST_SAID)}`;
}

/** `tools/call find_order`, as MCP names its spans. */
const mcpTool = (name: string) => /\btools\/call\s+(\S.*)$/.exec(name)?.[1] ?? "";

export function readModelCall(row: Row, masking: Masking) {
  if (SIGNS.some((name) => row.SpanAttributes[name])) maskAdded(row.SpanAttributes, masking, () => write(row));
}

function write(row: Row) {
  const attributes = row.SpanAttributes;
  const model = first(attributes, ["gen_ai.response.model", "ai.response.model", "gen_ai.request.model", "ai.model.id", "llm.model_name", "llm.request.model", "embedding.model_name"]);
  const tokens = tokensOf(attributes);
  const kind = kindOf(attributes, model, tokens);
  if (!kind) return;
  row.AiKind = kind;
  gather(attributes);
  const said: Record<string, string | number | undefined> = {
    kind,
    agent: first(attributes, ["gen_ai.agent.name", "agent.name", "ai.telemetry.functionId", ...(kind === "agent" ? ["traceloop.entity.name"] : [])]),
    conversation: first(attributes, ["gen_ai.conversation.id", "ai.telemetry.metadata.conversationId", "ai.telemetry.metadata.sessionId", "ai.telemetry.metadata.threadId", "ai.telemetry.metadata.chatId", "traceloop.association.properties.conversation_id", "session.id"]),
  };
  if (kind === "tool") said.tool = first(attributes, ["gen_ai.tool.name", "ai.toolCall.name", "tool.name", "traceloop.entity.name"]) || mcpTool(row.SpanName);
  if (kind === "model") {
    // The AI SDK says the provider and which of its APIs: "openai.chat".
    const provider = first(attributes, PROVIDER) || (attributes["ai.model.provider"]?.split(".")[0] ?? "");
    const stop = stopOf(attributes);
    Object.assign(said, { provider, model, stop, calls: stop === "tool" ? toolAsked(attributes["gen_ai.output.messages"]) : "", first: firstWord(attributes) });
    if (tokens) Object.assign(said, { read: tokens.read, wrote: tokens.wrote, cached: tokens.cacheRead || undefined, cost: costOf(attributes, provider, model, tokens) });
  }
  for (const [name, value] of Object.entries(said)) if (value !== undefined && value !== "") attributes[`vigie.ai.${name}`] = String(value).slice(0, 300);
  const user = first(attributes, ["enduser.id", "ai.telemetry.metadata.userId", "traceloop.association.properties.user_id"]);
  if (user) attributes["user.id"] ||= user;
}

/** What the sender says it paid comes first: a gateway knows. Several libraries write 0 for a price they do not have. */
function costOf(attributes: Attributes, provider: string, model: string, tokens: Tokens) {
  const told = count(attributes, ["gen_ai.usage.cost", "gen_ai.usage.total_cost", "llm.usage.total_cost", "ai.cost"]);
  const cost = told || priceOf(provider, model, tokens);
  // A short call to a small model costs a few millionths of a dollar.
  return cost === null ? undefined : Number(cost.toFixed(8));
}
