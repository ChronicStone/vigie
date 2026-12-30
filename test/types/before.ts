/** What 2.3 published, which goes on until 3.0: the nouns of `vigie`, and the names of an app said to everybody. */
import { type defineAlert, type defineJob, page, vigie } from "@vigiejs/sdk";

declare global {
  namespace Vigie {
    interface Pages { "/before/:id": { id: string } }
  }
}
export const same: [typeof defineAlert, typeof defineJob] = [vigie.alert, vigie.job];
export const mail = vigie.job("mail.send", { title: ({ id }) => `Mail ${id}`, show: (parts, { id }) => [vigie.link("Open", `/mails/${id}`), ...parts] });
vigie.alert("before-slow", { on: page("/before/:id"), p75: "lcp", above: "2s" });
// @ts-expect-error
page("/befor/:id");
