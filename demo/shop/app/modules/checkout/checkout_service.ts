// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
export class CheckoutService {























































  /** The order is paid: it can leave. */
  async paid(orderId: string, charge: Charge) {
    const paidAt = new Date()

    await this.db
      .update('order', { paid_at: paidAt, payment_id: charge.id })
      .where('id', orderId)
    return { orderId, paidAt }
  }
}
