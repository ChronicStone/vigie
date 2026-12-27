/** The app, as @adonisjs/queue writes its jobs. Nothing of Vigie in it. */
class Job<P> { constructor(readonly payload: P) {} }
export class SendInvoice extends Job<{ orderId: string; amount: number }> { async execute() {} }
export class ShipParcel extends Job<{ orderId: string; carrier: "parcelo" | "norpost" }> { async execute() {} }
