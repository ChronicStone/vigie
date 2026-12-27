/** A button that a team defined in its own code: shown on a run, asked about, pressed, and run in their app. Needs what places.e2e.ts needs. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Page } from "playwright-core";
import { answering, SIGNATURE } from "../../sdk/app.ts";
import { complaintsOf, createOwner, ENVIRONMENT, type Running, start } from "./running.ts";

setDefaultTimeout(60_000);
/** Inside the project, where `@vigiejs/sdk` is found. */
const folder = join(import.meta.dir, `.own-buttons-${process.pid}`);
const file = join(folder, "till.ts");
const code = (address: string) => `
  import { field, text, vigie } from "@vigiejs/sdk";
  vigie.project("default", { app: { production: "${address}" } });
  const again = vigie.action("receipt-again", {
    label: "Send the receipt again",
    permission: "tasks:act",
    input: { order: text(), to: field(text(), { label: "Send it to" }) },
    confirm: "The customer gets the e-mail a second time.",
    handler: async ({ input: { order, to } }) => { if (to === "nobody") throw new Error("Nobody lives there"); return \`The receipt of \${order} is on its way to \${to}.\`; },
  });
  const ping = vigie.action("ping-the-till", { label: "Ping the till", permission: "tasks:act", input: { order: text() }, handler: ({ input }) => \`Heard about \${input.order}.\` });
  vigie.job("paynest.payment.ingest", { fields: { "order.id": text() }, actions: (run) => [again.button({ order: run["order.id"] }), ping.button({ order: run["order.id"] })] });
`;

let vigie: Running;
let page: Page;
let app: ReturnType<typeof Bun.serve>;
let answer: ReturnType<typeof answering> | undefined;

beforeAll(async () => {
  app = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { status, body } = await answer!(await request.text(), request.headers.get(SIGNATURE));
      return Response.json(body, { status });
    },
  });
  mkdirSync(folder);
  writeFileSync(file, code(`http://127.0.0.1:${app.port}`));
  vigie = await start({ hours: 1 });
  page = await vigie.open();
  await createOwner(page, vigie.setupCode);
  const token = /va_\w+/.exec(await vigie.run(["token", "--kind", "api", "--name", "CI", "--scope", "apply"]))![0];
  const key = /vp_[\w-]+/.exec(await vigie.run(["apply", folder], { VIGIE_TOKEN: token }))![0];
  answer = answering({ key, environment: "production", definitions: () => import(file) });
  const id = await vigie.sql(`SELECT any(LogAttributes['task.id']) FROM logs WHERE LogAttributes['task.kind'] = 'paynest.payment.ingest' AND LogAttributes['order.id'] != ''`);
  await page.goto(`/jobs/runs/${id}?${new URLSearchParams({ env: ENVIRONMENT })}`);
}, 240_000);
afterAll(async () => {
  await vigie?.stop();
  await app?.stop(true);
  rmSync(folder, { recursive: true, force: true });
});

test("one that asks nothing runs at once, and says what came of it", async () => {
  await page.getByRole("button", { name: "Ping the till" }).click();
  await page.getByRole("status").filter({ hasText: /^Heard about \S+\.$/ }).waitFor();
  expect(complaintsOf(page)).toEqual([]);
});

test("one that asks something takes the answer to the app, and a refusal is read where it was asked", async () => {
  await page.getByRole("button", { name: "Send the receipt again" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("The customer gets the e-mail a second time.").waitFor();
  await dialog.getByLabel("Send it to").fill("nobody");
  await dialog.getByRole("button", { name: "Send the receipt again" }).click();
  await dialog.getByRole("alert").waitFor();
  // The browser itself writes that an answer was a refusal.
  complaintsOf(page);
  await dialog.getByLabel("Send it to").fill("ines@example.com");
  await dialog.getByRole("button", { name: "Send the receipt again" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: /is on its way to ines@example\.com\.$/ }).waitFor();
  expect(complaintsOf(page)).toEqual([]);
});
