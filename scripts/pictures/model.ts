/** Stands in for a model, for the one picture that asks it something: it reads what needs somebody, as a model would, then says it. Nothing leaves this machine. */
export function answers() {
  const part = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: "one", object: "chat.completion.chunk", created: 0, model: "small", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { messages } = (await request.json()) as { messages: { role: string }[] };
      const hasRead = messages.at(-1)?.role === "tool";
      const said = hasRead
        ? part({ role: "assistant", content: SAYS }) + part({}, "stop")
        : part({ role: "assistant", tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "now", arguments: "{}" } }] }) + part({}, "tool_calls");
      return new Response(`${said}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { url: `http://127.0.0.1:${server.port}/v1`, stop: () => void server.stop(true) };
}

const SAYS = `**worker-2 stopped answering**, and it holds the label that the others wait for.

- The oldest order has waited since then, and nothing else is in its way.
- worker-1 answers, and ships what is not behind it.

Hand the label over to worker-1 from [Jobs, Queues](/jobs).`;
