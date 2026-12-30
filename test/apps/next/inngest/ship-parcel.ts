import { inngest } from "./client";

export const shipParcel = inngest.createFunction(
  { id: "ship-parcel", triggers: [{ event: "shop/order.paid" }], retries: 2 },
  async ({ event }) => {
    const { order } = event.data;
    const answer = await fetch(`${process.env.PARCELO_URL}/labels`, { method: "POST", body: JSON.stringify({ order }) });
    if (!answer.ok) throw new Error(`Parcelo answered ${answer.status}`);
  },
);
