import type { Locator, Page } from "playwright-core";

export interface Shot {
  /** Of the file: `/screens/<name>.webp`. */
  name: string;
  /** Its address, or the way to it when the demo gives it another one every time. */
  page: string | ((page: Page) => Promise<string>);
  /** What a person does on the page before the picture. */
  first?: (page: Page) => Promise<unknown>;
  /** What the docs talk about, from the first block to the last. Without it, the page from its top. */
  shows?: (page: Page) => Locator[];
  /** At most so high, when a list goes on. */
  tall?: number;
  phone?: number;
  /** The room around blocks that stand on the page without a frame. */
  around?: number;
  /** Wider than the column of the docs, for two things side by side. */
  wide?: number;
  /** The height of the window, for a drawing that fills it. */
  window?: number;
}

const block = (...names: (string | RegExp)[]) => (page: Page) => names.map((name) => page.getByRole("region", { name, exact: typeof name === "string" }));
/** The page of the first row of a list that says this: a row that is chosen puts its id in the address. */
const rowOf = (list: string, says: string, its: string) => async (page: Page) => {
  await page.goto(list);
  await page.getByRole("row").filter({ hasText: says }).first().click();
  const idOf = (url: URL) => url.searchParams.get("trace") ?? url.searchParams.get("at") ?? /^\/settings\/people\/(.+)/.exec(url.pathname)?.[1];
  await page.waitForURL((url) => Boolean(idOf(url)));
  return its + idOf(new URL(page.url()));
};
const rule = (of: object) => `/alerts/new?rule=${encodeURIComponent(JSON.stringify(of))}`;

export const SHOTS: Shot[] = [
  { name: "home", page: "/", shows: block("Requests", "parcelo.ship", /^Requeue/), tall: 620, phone: 840 },
  { name: "logs", page: "/logs", shows: (page) => [page.getByRole("region", { name: "Lines" }), page.getByRole("grid", { name: "Lines" })], tall: 460 },
  { name: "events", page: "/logs?kind=request", tall: 480 },
  { name: "compare", page: "/logs/compare", shows: block("Took", "What they share"), tall: 560 },
  { name: "trace", page: rowOf("/traces?q=route:/v1/cart&sort=slow", "/v1/cart", "/traces/"), tall: 580, wide: 900 },
  { name: "map", page: "/map", tall: 720, wide: 900, window: 800 },
  { name: "jobs", page: "/jobs", shows: block("parcelo.ship", "receipts.email") },
  { name: "run", page: rowOf("/jobs/runs?kind=receipts.email", "3 of 5", "/jobs/runs/"), tall: 480 },
  { name: "schedules", page: "/jobs/schedules", tall: 460 },
  { name: "process", page: "/flows/order-fulfilment", tall: 520, wide: 900 },
  { name: "visits", page: "/flows/buying", tall: 520 },
  { name: "order", page: "/entities/order/order_7781", tall: 520, wide: 900 },
  { name: "issue", page: rowOf("/issues", "Maximum sending rate exceeded", "/issues/"), tall: 520, wide: 900 },
  { name: "runtime", page: "/dashboards/runtime", tall: 580 },
  { name: "releases", page: "/services/releases", tall: 480, wide: 900 },
  { name: "explore", page: "/explore", tall: 530 },
  { name: "dashboard", page: "/dashboards/warehouse-morning", tall: 660 },
  { name: "alert-new", page: rule({ when: { source: "question", ask: { from: "route:POST /v1/orders/:id/checkout", measure: { share: { status: { above: 499 } } } }, atLeast: 2 }, above: 5, unit: "%", window: "600s" }), tall: 580, wide: 900 },
  { name: "incident", page: rowOf("/alerts/incidents", "Labels wait too long", "/alerts/incidents/"), tall: 480, wide: 900 },
  { name: "status", page: "/status", shows: (page) => [page.locator("main header").first(), page.getByRole("region", { name: "Parts" })], tall: 480 },
  { name: "triggers", page: "/alerts/triggers", tall: 560, wide: 900 },
  { name: "trigger-new", page: "/alerts/triggers/new", tall: 660, phone: 620 },
  { name: "approval", page: "/approvals/requeue", tall: 520 },
  { name: "ask", page: "/jobs", first: askVigie, shows: (page) => [page.getByRole("region", { name: "parcelo.ship" }), page.getByRole("dialog", { name: "Ask Vigie" })], tall: 520, wide: 900 },
  { name: "person", page: rowOf("/settings/people", "Tom Vidal", "/settings/people/"), shows: block("Access"), tall: 480, around: 20 },
  { name: "privacy", page: "/settings/privacy", shows: block("Hidden", "Written like this"), tall: 720, around: 20 },
  { name: "web", page: "/web", tall: 514, phone: 680, wide: 900 },
  { name: "visit", page: "/web/visits?which=error", first: (page) => page.getByRole("row").filter({ hasText: "/checkout" }).first().click(), shows: (page) => [page.locator(page.viewportSize()!.width < 500 ? "[role=dialog]" : "main")], tall: 560, wide: 900 },
  { name: "page", page: "/web/pages/one?service=shop-web&page=%2Fcollections%2F%3Aslug", tall: 1000, wide: 900 },
];

async function askVigie(page: Page) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog").getByRole("combobox").or(page.getByRole("dialog").getByRole("textbox")).first().fill("Why do these orders wait?");
  await page.getByText("Ask Vigie").first().click();
  await page.getByRole("dialog", { name: "Ask Vigie" }).getByText("Why do these orders wait?", { exact: true }).waitFor();
  await page.getByText("Hand the label over").waitFor();
}
