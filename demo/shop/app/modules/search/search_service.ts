// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
export class SearchService {







































  /** Every product whose text matches, the best first. */
  async find(words: string) {
    const { rows } = await this.db.query(
      `SELECT "id", "name", "rank"
       FROM "product_index"
       WHERE "document" @@ websearch_to_tsquery($1)
       ORDER BY "rank" DESC LIMIT 48`,
      [words],
    )
    return this.ranking.byStock(rows)
  }
}
