/**
 * Writes `server/lib/model-prices.json`, what each maker asks for a million tokens, from the open list of models.dev.
 * Vigie never asks for it while it runs: run this before a release, and read the change.
 */
type Listed = { cost?: Cost; modalities?: { output?: string[] } };
type Cost = { input?: number; output?: number; cache_read?: number; cache_write?: number; tiers?: (Cost & { tier?: { type?: string; size?: number } })[] };

/** Makers, and the clouds that sell their models at their own price. */
const PROVIDERS = ["openai", "anthropic", "google", "mistral", "deepseek", "xai", "cohere", "moonshotai", "perplexity", "alibaba", "amazon-bedrock", "azure", "google-vertex", "groq", "togetherai"];

const all = (await (await fetch("https://models.dev/api.json")).json()) as Record<string, { models: Record<string, Listed> }>;
const rates = ({ input, output, cache_read, cache_write }: Cost) => [input ?? 0, output ?? 0, cache_read ?? null, cache_write ?? null];
const row = (cost: Cost) => {
  const longer = (cost.tiers ?? []).filter(({ tier }) => tier?.type === "context" && tier.size).map((each) => [each.tier!.size, ...rates(each)]);
  return longer.length ? [...rates(cost), longer] : rates(cost);
};
const lines = PROVIDERS.map((provider) => {
  const models = Object.entries(all[provider]?.models ?? {}).filter(([, { cost }]) => cost && (cost.input || cost.output)).toSorted(([a], [b]) => (a < b ? -1 : 1));
  if (!models.length) throw new Error(`${provider} lists no price: is it called something else now?`);
  return `  ${JSON.stringify(provider)}: {\n${models.map(([name, { cost }]) => `    ${JSON.stringify(name.toLowerCase())}: ${JSON.stringify(row(cost!))}`).join(",\n")}\n  }`;
});
await Bun.write(new URL("../server/lib/model-prices.json", import.meta.url), `{\n${lines.join(",\n")}\n}\n`);
console.log(`${lines.length} providers`);
