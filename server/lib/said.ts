/** Reads what was said to a model and by it. Libraries write a message in four ways, and one that is none of them is shown as it came. */
type Part = { type?: string; text?: unknown; content?: unknown; name?: string; toolName?: string; arguments?: unknown; input?: unknown; args?: unknown; function?: { name?: string; arguments?: unknown }; response?: unknown; result?: unknown; output?: unknown };
type Message = Part & { role?: string; parts?: unknown; tool_calls?: unknown; message?: unknown };
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const plain = (value: unknown): string => (value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value));

/** The messages in a recorded text. The AI SDK wraps them: `{ system, messages }`. */
export function messagesIn(said: string): unknown[] | null {
  if (!/^\s*[[{]/.test(said)) return null;
  try {
    const read: unknown = JSON.parse(said);
    if (Array.isArray(read)) return read;
    return isObject(read) && Array.isArray(read.messages) ? read.messages : isObject(read) && typeof read.prompt === "string" ? [read.prompt] : [read];
  } catch {
    return null;
  }
}

const callOf = (part: Part) => {
  const name = part.toolName ?? part.function?.name ?? (/tool|function/.test(part.type ?? "") ? part.name : undefined);
  return name && !/result|response|output/.test(part.type ?? "") ? { name, given: plain(part.arguments ?? part.input ?? part.args ?? part.function?.arguments) } : null;
};
function wordsOf(value: unknown): string {
  if (Array.isArray(value)) return value.map(wordsOf).filter(Boolean).join("\n");
  if (!isObject(value)) return plain(value);
  const message = value as Message;
  if (message.message) return wordsOf(message.message);
  const call = callOf(message);
  if (call) return `${call.name}(${call.given})`;
  if (message.type === "reasoning" || message.type === "thinking") return "";
  const inside = [message.parts ?? message.content ?? message.text ?? message.response ?? message.result ?? message.output, message.tool_calls].filter((each) => each !== undefined && each !== null);
  return inside.length ? inside.map((each) => (isObject(each) ? plain(each.value ?? each) : wordsOf(each))).filter(Boolean).join("\n") : plain(value);
}

/** The last thing that was said. What came before it is in the calls before. */
export function lastSaid(said: string | undefined): string {
  if (!said) return "";
  const all = messagesIn(said);
  if (!all) return said;
  // A list of the pieces of one message has no role in it.
  return wordsOf(all.some((each) => isObject(each) && (each.role || each.message)) ? all.at(-1) : all);
}

/** The tool a model asked for, by its name. */
export function toolAsked(said: string | undefined): string {
  const seen = (value: unknown): string => {
    if (Array.isArray(value)) return value.map(seen).find(Boolean) ?? "";
    if (!isObject(value)) return "";
    const message = value as Message;
    return callOf(message)?.name ?? ([message.message, message.parts, message.content, message.tool_calls].map(seen).find(Boolean) || "");
  };
  return seen(messagesIn(said ?? ""));
}
