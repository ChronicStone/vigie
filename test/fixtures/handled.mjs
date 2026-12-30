/** How many errors of an app nobody handles, with Vigie around its work and without it. */
import { flag, span, vigie } from "@vigiejs/sdk";

const closed = async () => {
  throw new Error("closed");
};
/** A client that hears its own errors, and gives the promise back all the same. */
const heard = () => {
  const answer = closed();
  answer.catch(() => {});
  return answer;
};
const { paid } = vigie.events("checkout", { paid: span({ late: flag().optional() }) });
const send = { operation: "send" };
const around = {
  run: (work) => vigie.run("a", work),
  call: (work) => vigie.call("Mail", send, work),
  span: (work) => paid.run(work),
  step: (work) => paid.start().step("charge", work),
};

let unheard = 0;
process.on("unhandledRejection", () => unheard++);
const counted = async (begin) => {
  unheard = 0;
  begin();
  await new Promise((resolve) => setTimeout(resolve, 5));
  return unheard;
};
const all = {};
for (const [name, within] of Object.entries(around)) {
  all[name] = {
    // What the app had handled before, or handles by the promise it kept.
    handled: await counted(() => within(heard)),
    kept: await counted(() => {
      const answer = closed();
      within(() => answer);
      answer.catch(() => {});
    }),
    caught: await counted(() => within(closed).catch(() => {})),
    // An error that nobody handles stops the process, and has to.
    forgotten: await counted(() => void within(closed)),
  };
}
console.log(JSON.stringify(all));
