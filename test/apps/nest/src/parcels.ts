import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Injectable } from "@nestjs/common";
import { OnOutboxMessage } from "@nestjs/outbox";
import type { Job } from "bullmq";
import { Queue } from "bullmq";

type Parcel = { order: string };

@Injectable()
export class Parcels {
  constructor(@InjectQueue("parcels") private readonly queue: Queue<Parcel>) {}

  @OnOutboxMessage("order.paid", { consumer: "parcels" })
  async queueParcel({ order }: Parcel) {
    await this.queue.add("ship", { order });
  }
}

@Processor("parcels")
export class ShipParcel extends WorkerHost {
  async process(job: Job<Parcel>) {
    const { order } = job.data;
    const answer = await fetch(`${process.env.PARCELO_URL}/labels`, { method: "POST", body: JSON.stringify({ order }) });
    if (!answer.ok) throw new Error(`Parcelo answered ${answer.status}`);
  }
}
