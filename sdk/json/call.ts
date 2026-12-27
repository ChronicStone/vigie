/** What Vigie asks your app to do: read one entity, or press one button. It is signed, and good for a minute, once. */
export type CallJson = {
  project: string;
  /** The app refuses what was meant for another one of its environments. */
  environment: string;
  /** When it was signed, in milliseconds. */
  at: number;
  /** Never the same twice. */
  nonce: string;
  /** The name of one of your exported functions: "entities/order/load" or "actions/send-again/run". */
  does: string;
  input: Readonly<Record<string, unknown>>;
  /** Of what it reads, the only fields that leave your app. */
  fields?: readonly string[];
  asker: { id: string; name: string; through: "app" | "api" | "mcp" };
};
export type CallAnswer = { ok: true; value?: unknown } | { ok: false; says: string };
