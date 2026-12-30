import { defineTask } from "nitro/task";

export default defineTask({
  meta: { description: "Asks the carrier to come for the parcels" },
  async run() {
    const answer = await fetch(`${process.env.PARCELO_URL}/pickups`, { method: "POST" });
    if (!answer.ok) throw new Error(`Parcelo answered ${answer.status}`);
    return { result: "asked" };
  },
});
