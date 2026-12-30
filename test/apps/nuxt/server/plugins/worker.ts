import { Worker } from "bullmq";

export default defineNitroPlugin((nitro) => {
  const worker = observe(
    new Worker<{ order: string }>(
      "parcels",
      async ({ data: { order } }) => {
        const answer = await fetch(`${process.env.PARCELO_URL}/labels`, { method: "POST", body: JSON.stringify({ order }) });
        if (!answer.ok) throw new Error(`Parcelo answered ${answer.status}`);
      },
      { connection },
    ),
  );

  nitro.hooks.hook("close", async () => {
    await worker.close();
    await parcels.close();
  });
});
