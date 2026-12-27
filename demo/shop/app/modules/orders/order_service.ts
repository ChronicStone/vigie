// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
export class OrderService {

















































































  /** Writes an order and its lines. */
  async create(order: NewOrder) {
    const { id } = await this.db

      .insert('order', { customer_id: order.customerId, total: order.total, currency: order.currency })
      .returning('id')

    // All the lines in one statement: an order can have hundreds.
    const lines = order.lines.map((line) => ({ order_id: id, ...line }))

    await this.db.insertMany('order_line', lines)
    return id
  }
}
