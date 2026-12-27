import { ownNames } from "./own-names.ts";
import { config } from "../config.ts";
import listed from "./model-prices.json" with { type: "json" };

/** US dollars for a million tokens. A null is a cached token that costs what any other does. The last item: the same, for prompts longer than this. */
type Rates = readonly [input: number, output: number, cacheRead: number | null, cacheWrite: number | null];
type Row = readonly [...Rates, (readonly [over: number, ...Rates])[]?];
const PRICES = listed as unknown as Readonly<Record<string, Readonly<Record<string, Row>>>>;

export type Tokens = { /** Those of the cache included. */ read: number; wrote: number; cacheRead: number; cacheWrite: number };

/** What instrumentations call a provider, where it is not its name in the list. */
const SPOKEN: Readonly<Record<string, string>> = ownNames({
  "aws.bedrock": "amazon-bedrock", bedrock: "amazon-bedrock",
  "azure.ai.openai": "azure", "azure.ai.inference": "azure", "az.ai.openai": "azure", "az.ai.inference": "azure",
  gemini: "google", "gcp.gemini": "google", "gcp.gen_ai": "google", google_genai: "google",
  vertex: "google-vertex", vertex_ai: "google-vertex", "gcp.vertex_ai": "google-vertex",
  mistral_ai: "mistral", mistralai: "mistral", x_ai: "xai", moonshot: "moonshotai", moonshot_ai: "moonshotai", together: "togetherai", together_ai: "togetherai",
});
/** Whoever runs the model itself pays for a machine, not for tokens. */
const OWN_MACHINE = /ollama|vllm|lm_?studio|llama_?cpp|transformers/;
/** Who makes models, for a call through a gateway the list does not know. */
const MAKERS = ["openai", "anthropic", "google", "mistral", "deepseek", "xai", "cohere", "moonshotai", "perplexity", "alibaba"];

const nameOf = (provider: string) => SPOKEN[provider] ?? provider;
const rowOf = (provider: string, model: string): Row | undefined => (Object.hasOwn(PRICES, provider) && Object.hasOwn(PRICES[provider]!, model) ? PRICES[provider]![model] : undefined);
/** As it was sent, then without the maker in front, then without a date or a version at the end. */
function spellings(model: string) {
  const short = model.split("/").at(-1)!;
  return [...new Set([model, short, ...[model, short].map((name) => name.replace(/[-@](\d{4}-\d{2}-\d{2}|\d{8})$/, "").replace(/-latest$/, ""))])];
}

function ratesOf(provider: string, model: string): Row | undefined {
  const own = config.modelPrices.find(({ name }) => name === model || name === model.split("/").at(-1));
  if (own) return own.rates;
  if (OWN_MACHINE.test(provider)) return undefined;
  const sold = nameOf(provider);
  const [maker] = model.split("/");
  // A provider that is in the list and does not list this model has a price for it that nobody here knows.
  const sellers = Object.hasOwn(PRICES, sold) ? [sold] : [nameOf(maker!), ...MAKERS];
  for (const seller of sellers) for (const name of spellings(model)) {
    const row = rowOf(seller, name) ?? (seller === "google-vertex" ? rowOf(seller, `${name}@default`) : undefined);
    if (row) return row;
  }
  return undefined;
}

/** What a call cost, in US dollars. Null for a model without a known price: that is not a call that cost nothing. */
export function priceOf(provider: string, model: string, { read, wrote, cacheRead, cacheWrite }: Tokens): number | null {
  const row = ratesOf(provider.toLowerCase(), model.toLowerCase());
  if (!row) return null;
  const longer = row[4]?.filter(([over]) => read > over).toSorted(([a], [b]) => b - a)[0];
  const [input, output, fromCache, toCache] = longer ? longer.slice(1) as unknown as Rates : row;
  return ((read - cacheRead - cacheWrite) * input + cacheRead * (fromCache ?? input) + cacheWrite * (toCache ?? input) + wrote * output) / 1_000_000;
}
