// What `vigie.run`, `vigie.call` and the options of a start take, and give back.
import { vigie, type VigieOptions } from "@vigiejs/sdk";
import { defineAdapter } from "@vigiejs/sdk/adapter";
import { relay, relayReleases } from "@vigiejs/sdk/relay";

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const is = <_ extends true>() => {};
type Label = { url: string; error?: string };
declare const makeLabel: () => Promise<Label>;

// Each gives back what the work gives, promise or not.
const now = vigie.run("a", () => 7);
const later = vigie.run("parcels.ship", { queue: "shipping", id: "p_1", attempt: 2, last: false, about: "order:7781", from: undefined }, (run) => {
  run.skip("PICKED_UP");
  run.retry("CLOSED", { at: new Date() });
  run.deny("ACCOUNT_MISMATCH");
  return makeLabel();
});
const nothing = vigie.run("reports.nightly", { is: "cron" }, async () => {});
const asked = vigie.call("Parcelo", { operation: "labels.create", host: "api.parcelo.example", outcome: ({ error }) => (error ? { failed: error } : "ok") }, makeLabel);
const over = vigie.call("Parcelo", { operation: "labels.create", status: 200, durationMs: 12 });
is<Same<typeof now, number>>();
is<Same<typeof later, Promise<Label>>>();
is<Same<typeof nothing, Promise<void>>>();
is<Same<typeof asked, Promise<Label>>>();
is<Same<typeof over, void>>();

// @ts-expect-error a cron has no queue and no tries
vigie.run("a", { is: "cron", attempt: 2 }, () => {});
// @ts-expect-error nor has a command an id
vigie.run("a", { is: "command", id: "7" }, () => {});
// @ts-expect-error it is a job, a cron or a command
vigie.run("a", { is: "request" }, () => {});
// @ts-expect-error a number is counted from 1, and is no text
vigie.run("a", { attempt: "2" }, () => {});
// @ts-expect-error nothing to run
vigie.run("a", { is: "cron" });
// @ts-expect-error a call that goes on has its operation
void vigie.call("Mail", {}, makeLabel);
// @ts-expect-error one that is over has the time it took
void vigie.call("Mail", { operation: "send", status: 200 });
// @ts-expect-error a refusal has a word
void vigie.call("Mail", { operation: "send", outcome: () => "failed" }, makeLabel);
// @ts-expect-error what the answer holds is known
void vigie.call("Mail", { operation: "send", outcome: ({ refused }) => (refused ? { failed: "NO" } : "ok") }, makeLabel);

export const options: VigieOptions = {
  service: "shop",
  follow: { redis: class {}, pg: {}, http: {}, https: {} },
  providers: { "api.paynest.example": "Paynest", "api.parcelo.example": { name: "Parcelo", operations: { "POST /labels": "labels.create", "GET /labels/:id": { name: "labels.read", expected: [404] } } } },
  own: ["*.shop.example"],
  secrets: { paths: ["webhooks"], query: ["code"] },
  ignore: { paths: ["/health"], commands: ["queue:*"], mail: true },
};
vigie.start({ service: "shop", url: "/vigie", user: () => undefined, secretPaths: ["webhooks"], ignorePaths: ["/health"] });
vigie.start({ service: "shop", follow: { logs: false } });
vigie.start({ service: "shop", follow: { console: true, winston: {}, bunyan: {}, pino: () => {} } });
// @ts-expect-error a line leaves or stays: which ones is said by the level of the logger
vigie.start({ service: "shop", follow: { logs: "warn" } });
// @ts-expect-error a library that Vigie does not follow
export const wrong: VigieOptions = { service: "shop", follow: { mongo: {} } };
// @ts-expect-error the service has to be named
export const nameless: VigieOptions = { url: "https://vigie.example" };

relay({ url: undefined });
relay({ url: "https://vigie.example", key: "vb_a", origins: ["https://shop.example"], services: ["shop-web"] });
// @ts-expect-error a relay that adds the key says whose pages may use it
relay({ url: "https://vigie.example", key: "vb_a" });
// @ts-expect-error a release brings its own key
relayReleases({ url: "https://vigie.example", key: "vd_a" });

const host = defineAdapter({ name: "shop-queue", version: 1 });
const run = host.run({ name: "parcels.ship", readyAt: new Date() });
is<Same<ReturnType<typeof run.within<number>>, number>>();
run.failed(new Error("no"), { last: true });
// @ts-expect-error why is said
run.skipped();
// @ts-expect-error since when it waits is a date
host.queued({ name: "parcels.ship", id: "p_1", askedAt: 12 });
