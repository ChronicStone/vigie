// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.


































export class ReceiptPdf {
  /** Draws the receipt of an order, on the server. */
  async render(receipt: Receipt) {
    const html = await this.templates.fill('receipt', receipt)

    const page = await this.browser.open(html)
    return page.pdf({ format: 'A4' })
  }
}
