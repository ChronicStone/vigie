// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.









export class CustomerPresenter {
  /** A customer as the list shows it. */
  async present(customers: Customer[]) {
    const shown = []
    for (const customer of customers) {
      const account = await this.db
        .one('account', { id: customer.accountId })
      shown.push({ ...customer, account: account.name })
    }
    return shown
  }
}
