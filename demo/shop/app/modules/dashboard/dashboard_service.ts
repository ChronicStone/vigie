// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
















export class DashboardService {
  /** What was sold since a day. */
  async overview(accountId: string, since: Date) {
    const [totals] = await this.db
      .query(
        `SELECT COUNT(*), SUM("total") FROM "order"
         WHERE "account_id" = $1 AND "created_at" > $2`,
        [accountId, since],
      )
    return totals
  }

  /** One figure a day, for the curve. */
  async byDay(accountId: string) {
    return this.db
      .query(
        `SELECT DATE_TRUNC('day', "created_at") AS "day", SUM("total")
         FROM "order"
         WHERE "account_id" = $1 GROUP BY 1`,
        [accountId],
      )
  }
}
