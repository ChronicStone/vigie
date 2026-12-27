// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
export class StockService {





























































  /** Holds what an order needs, so that two orders cannot sell the last one. */
  async reserve(lines: OrderLine[]) {
    const skus = lines.map((line) => line.sku)
    return this.db.transaction(async (trx) => {
      const rows = await trx
        .query('SELECT "sku", "quantity" FROM "stock" WHERE "sku" = ANY($1) FOR UPDATE', [skus])
      return this.take(rows, lines)
    })
  }
}
