// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
















export class TaxQuote {
  /** Asked again for every checkout: the rates change with the address. */
  async quote(cart: Cart) {
    const { data } = await this.http.get('https://api.taxbox.example/v1/quotes', {
      params: { country: cart.address.country, amount: cart.total },
    })
    return data.tax
  }
}
