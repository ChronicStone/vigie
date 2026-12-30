/** What `next start` does when it is told to stop: it answers the last request, closes, and ends its process. */
import { register } from "../../src/next/register.ts";
import { sender } from "../../src/server/send.ts";
import { vigie } from "../../../../sdk/index.ts";

register();
process.on("SIGTERM", async () => {
  await new Promise((done) => setTimeout(done, 30));
  sender()!.send({ message: "the last one" });
  await new Promise((done) => setTimeout(done, 30));
  console.log("asked");
  // The last request is a job, and nothing is waited for once it is answered.
  await vigie.run("ship-parcel", async () => void (await new Promise((done) => setTimeout(done, 20))));
  process.exit(143);
  console.log("after the exit");
});
setInterval(() => {}, 1_000);
process.kill(process.pid, "SIGTERM");
