// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.

















































export class PriceList {
  constructor(private readonly db: Database, private readonly listId: string) {}

  /** The price of one product today. */
  byProduct(line: CartLine) {
    return this.db.one('price', { product_id: line.productId, list_id: this.listId })
  }
  async total(cart: Cart) {
    let total = 0
    for (const line of cart.lines)
      total += (await this.byProduct(line)).amount * line.quantity
    return total
  }
}
