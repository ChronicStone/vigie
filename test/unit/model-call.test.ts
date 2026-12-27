import { describe, expect, test } from "bun:test";
import { maskingOf } from "../../server/lib/redact.ts";
import { kindOf, nameOf } from "../../server/answers/trace-steps.ts";
import { readModelCall } from "../../server/ingest/model-call.ts";
import { priceOf } from "../../server/lib/model-price.ts";
import { lastSaid, toolAsked } from "../../server/lib/said.ts";

/** What Vigie wrote about a span, without the "vigie.ai." in front. */
function read(attributes: Record<string, string>, name = "chat") {
  const row = { SpanName: name, SpanAttributes: { ...attributes }, AiKind: "" };
  readModelCall(row, maskingOf());
  const own = Object.fromEntries(Object.entries(row.SpanAttributes).flatMap(([key, value]) => (key.startsWith("vigie.ai.") ? [[key.slice(9), value]] : [])));
  return { ...own, column: row.AiKind, attributes: row.SpanAttributes } as Record<string, string> & { column: string; attributes: Record<string, string> };
}
const step = (attributes: Record<string, string>) => { const span = { name: "chat", attrs: read(attributes).attributes, statement: "", peer: "api.openai.com", httpStatus: 0, kind: "Client" }; return [kindOf(span), nameOf(span)]; };

describe("a call to a model", () => {
  test("OpenTelemetry's names: what it read, wrote, and cost at the maker's price", () => {
    const call = read({ "gen_ai.operation.name": "chat", "gen_ai.provider.name": "openai", "gen_ai.request.model": "gpt-4.1", "gen_ai.response.model": "gpt-4.1-2025-04-14", "gen_ai.usage.input_tokens": "2000", "gen_ai.usage.output_tokens": "500", "gen_ai.response.finish_reasons": '["stop"]', "gen_ai.conversation.id": "conv_1", "gen_ai.response.time_to_first_chunk": "0.41" });
    expect(call).toMatchObject({ column: "model", kind: "model", provider: "openai", model: "gpt-4.1-2025-04-14", read: "2000", wrote: "500", stop: "done", conversation: "conv_1", first: "410", cost: "0.008" });
  });
  test("the AI SDK: the run is an agent, and only the calls inside it cost something", () => {
    const run = read({ "ai.operationId": "ai.generateText", "ai.model.id": "gpt-4.1", "ai.model.provider": "openai.chat", "ai.telemetry.functionId": "help-desk", "ai.usage.promptTokens": "2000", "ai.usage.completionTokens": "500" });
    expect([run.column, run.agent, run.cost, run.read]).toEqual(["agent", "help-desk", undefined, undefined]);
    const call = read({ "ai.operationId": "ai.generateText.doGenerate", "ai.model.id": "gpt-4.1", "ai.model.provider": "openai.chat", "ai.usage.promptTokens": "2000", "ai.usage.completionTokens": "500", "ai.response.finishReason": "tool-calls", "ai.response.toolCalls": '[{"toolCallId":"1","toolName":"find_order","input":{"order":7781}}]', "ai.response.text": "", "ai.telemetry.metadata.userId": "usr_1" });
    expect(call).toMatchObject({ column: "model", provider: "openai", stop: "tool", calls: "find_order", cost: "0.008" });
    expect(call.attributes["user.id"]).toBe("usr_1");
    expect(read({ "ai.operationId": "ai.toolCall", "ai.toolCall.name": "find_order", "ai.toolCall.args": "{}" })).toMatchObject({ column: "tool", tool: "find_order" });
  });
  test("older names: one attribute for each message, a kind of its own", () => {
    const call = read({ "gen_ai.system": "openai", "llm.request.type": "chat", "gen_ai.request.model": "gpt-4.1", "gen_ai.prompt.1.content": "Where is my order?", "gen_ai.prompt.1.role": "user", "gen_ai.prompt.0.content": "Be brief.", "gen_ai.prompt.0.role": "system", "gen_ai.completion.0.content": "It left today.", "gen_ai.completion.0.finish_reason": "stop" });
    expect(lastSaid(call.attributes["gen_ai.input.messages"])).toBe("Where is my order?");
    expect(lastSaid(call.attributes["gen_ai.output.messages"])).toBe("It left today.");
    expect(Object.keys(call.attributes).some((name) => name.startsWith("gen_ai.prompt."))).toBe(false);
    expect(read({ "openinference.span.kind": "LLM", "llm.model_name": "claude-sonnet-4-6", "llm.provider": "anthropic", "llm.token_count.prompt": "1000", "llm.token_count.completion": "100", "input.value": "Hi" })).toMatchObject({ column: "model", cost: "0.0045" });
    expect(read({ "traceloop.span.kind": "workflow", "traceloop.entity.name": "answer" })).toMatchObject({ column: "agent", agent: "answer" });
  });
  test("MCP: running a tool is one, listing them is nothing", () => {
    expect(read({ "mcp.method.name": "tools/call" }, "tools/call find_order")).toMatchObject({ column: "tool", tool: "find_order" });
    expect(read({ "mcp.method.name": "tools/list" }).column).toBe("");
  });
  test("a span about something else is left as it is", () => {
    const sent = { "http.request.method": "GET", "input.value": "7", "session.id": "s" };
    expect(read(sent).attributes).toEqual(sent);
  });
  test("a long conversation keeps its end", () => {
    const said = JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ role: "user", content: `${i} ${"word ".repeat(100)}` })));
    const kept = read({ "gen_ai.operation.name": "chat", "gen_ai.request.model": "gpt-4.1", "gen_ai.input.messages": said }).attributes["gen_ai.input.messages"]!;
    expect(kept.length).toBeLessThanOrEqual(32_000);
    expect(lastSaid(kept)).toStartWith("199 ");
  });
});

describe("what it cost", () => {
  const tokens = { read: 1_000_000, wrote: 0, cacheRead: 0, cacheWrite: 0 };
  test("what the sender paid comes first, and a 0 it did not know is no price", () => {
    const sent = { "gen_ai.operation.name": "chat", "gen_ai.request.model": "gpt-4.1", "gen_ai.provider.name": "openai", "gen_ai.usage.input_tokens": "1000" };
    expect(read({ ...sent, "gen_ai.usage.cost": "0.5" }).cost).toBe("0.5");
    expect(read({ ...sent, "gen_ai.usage.cost": "0" }).cost).toBe("0.002");
    expect(read({ ...sent, "gen_ai.request.model": "our-own", "gen_ai.usage.cost": "0" }).cost).toBeUndefined();
  });
  test("finds a model by a dated name, through a gateway, and on a cloud", () => {
    expect(priceOf("openai", "gpt-4.1-2025-04-14", tokens)).toBe(2);
    expect(priceOf("openrouter-like", "anthropic/claude-sonnet-4-6", tokens)).toBe(3);
    expect(priceOf("gcp.gemini", "gpt-4.1", tokens)).toBeNull();
    expect(priceOf("ollama", "gpt-4.1", tokens)).toBeNull();
    expect(priceOf("constructor", "toString", tokens)).toBeNull();
  });
  test("cached tokens have their own price, and a maker that leaves them out of its count is corrected", () => {
    expect(priceOf("anthropic", "claude-sonnet-4-6", { read: 1_000_000, wrote: 0, cacheRead: 900_000, cacheWrite: 0 })).toBeCloseTo(0.57);
    expect(read({ "gen_ai.operation.name": "chat", "gen_ai.request.model": "claude-sonnet-4-6", "gen_ai.usage.input_tokens": "10", "gen_ai.usage.cache_read.input_tokens": "9000" }).read).toBe("9010");
  });
  test("a long prompt has the price of long prompts", () => {
    expect(priceOf("openai", "gpt-5.5", { ...tokens, read: 100_000 })).toBeCloseTo(0.5);
    expect(priceOf("openai", "gpt-5.5", { ...tokens, read: 300_000 })).toBeCloseTo(3);
  });
});

describe("as a step", () => {
  const sent = { "gen_ai.operation.name": "chat", "gen_ai.request.model": "gpt-4.1" };
  test("says what the model did", () => {
    expect(step({ ...sent, "gen_ai.response.finish_reasons": '["stop"]' })).toEqual(["model", "gpt-4.1 answers"]);
    expect(step({ ...sent, "gen_ai.response.finish_reasons": '["tool_calls"]', "gen_ai.output.messages": '[{"role":"assistant","parts":[{"type":"tool_call","id":"1","name":"find_order","arguments":{"order":7781}}]}]' })).toEqual(["model", "gpt-4.1 asks for find_order"]);
    expect(step({ ...sent, "gen_ai.response.finish_reasons": '["max_tokens"]' })).toEqual(["model", "gpt-4.1 is cut short"]);
    expect(step(sent)).toEqual(["model", "gpt-4.1"]);
    expect(step({ "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": "find_order" })).toEqual(["code", "find_order"]);
    expect(step({ "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": "help-desk", "gen_ai.request.model": "gpt-4.1" })).toEqual(["code", "help-desk"]);
  });
});

describe("what was said", () => {
  test("is read in the four ways libraries write it", () => {
    expect(lastSaid('[{"role":"user","parts":[{"type":"text","content":"Hello"}]}]')).toBe("Hello");
    expect(lastSaid('{"system":"Be brief.","messages":[{"role":"user","content":[{"type":"text","text":"Hello"}]}]}')).toBe("Hello");
    expect(lastSaid('[{"role":"assistant","content":null,"tool_calls":[{"id":"1","type":"function","function":{"name":"find","arguments":"{\\"a\\":1}"}}]}]')).toBe('find({"a":1})');
    expect(lastSaid('[{"type":"text","text":"One"},{"type":"tool_use","name":"find","input":{"a":1}}]')).toBe('One\nfind({"a":1})');
    expect(lastSaid("Hello")).toBe("Hello");
    expect(lastSaid('{"role": broken')).toBe('{"role": broken');
  });
  test("a tool that is only spoken about was not asked for", () => {
    expect(toolAsked('[{"role":"assistant","content":"The name is \\"toolName\\": \\"x\\""}]')).toBe("");
  });
});
