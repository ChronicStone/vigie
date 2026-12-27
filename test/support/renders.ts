/** Pages rendered by a shop, each told as one event. Those of the new engine served from Marseille ask a far stock three times, and are slow. Always the same ones. */
type Fields = Record<string, unknown>;
export type Rendered = { t: number; name: string; says: string; bad?: boolean; version: string; fields: Fields };

type Any = { stringValue: string } | { intValue: string } | { doubleValue: number } | { boolValue: boolean } | { arrayValue: { values: Any[] } } | { kvlistValue: { values: { key: string; value: Any }[] } } | Record<never, never>;
/** A value as OTLP writes it. */
export const any = (value: unknown): Any => {
  if (value === null) return {};
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(any) } };
  return { kvlistValue: { values: Object.entries(value as object).map(([key, held]) => ({ key, value: any(held) })) } };
};
export const otlp = (events: readonly Rendered[], service = "storefront") => ({
  resourceLogs: events.map(({ t, name, says, bad, version, fields }) => ({
    resource: { attributes: [{ key: "service.name", value: { stringValue: service } }, { key: "service.version", value: { stringValue: version } }] },
    scopeLogs: [{ logRecords: [{ timeUnixNano: `${t}000000`, severityNumber: bad ? 17 : 9, eventName: name, body: { stringValue: says }, attributes: Object.entries(fields).map(([key, value]) => ({ key, value: any(value) })) }] }],
  })),
});

const PAGES = ["/", "/products/[slug]", "/collections/[slug]", "/cart"];
const POPS = ["CDG", "CDG", "FRA", "MRS", "LHR"];
export const SLOW = 300;

/** `many` of them over the hour before `now`; the new release comes at the middle. */
export function renders(now: number, many = 1000): Rendered[] {
  let seed = 7;
  const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  return Array.from({ length: many }, (_, i) => {
    const t = now - 3_600_000 + Math.floor((i / many) * 3_599_000);
    const [page, pop] = [pick(PAGES), pick(POPS)];
    const version = i < many / 2 ? "2.3.6" : "2.4.0";
    const engine = version === "2.4.0" && random() < 0.6 ? "new" : "old";
    const far = engine === "new" && pop === "MRS";
    const asked = far ? 900 + Math.round(random() * 300) : 25 + Math.round(random() * 40);
    const stages = { route: 2 + Math.round(random() * 5), data: asked + 5, shell: (engine === "new" ? 25 : 70) + Math.round(random() * 15), stream: 20 + Math.round(random() * 10) };
    const firstByte = stages.route + stages.data + stages.shell;
    return {
      t, name: "ssr.render", version, says: `${page}, ${engine} engine`,
      fields: {
        page, engine, firstByte, cache: pick(["miss", "miss", "hit"]), coupon: null, streamed: engine === "new", stages,
        took: firstByte + stages.stream,
        cdn: { pop }, request: { id: `req_${i}_${Math.round(random() * 1e9)}` }, visitor: { id: `v_${i % 200}` },
        stock: { region: far ? "eu-central" : "eu-west", tries: far ? 3 : 1, took: asked },
        data: { loaders: [{ name: "stock.forProduct", took: asked, tries: far ? 3 : 1 }, { name: "reviews.latest", took: 18, tries: 1 }] },
      },
    };
  });
}
