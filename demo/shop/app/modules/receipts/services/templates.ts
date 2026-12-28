// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
















export class Templates {
  /** The page of a receipt, in the language of who bought. */
  async fill(name: string, receipt: Receipt) {
    const locale = `${receipt.language}-${receipt.country}`
    const page = this.pages.get(`${name}/${locale}.html`)
    if (!page)
      throw new TemplateMissing(`Receipt template ${locale} is missing`)
    return page.with({ order: receipt.order, lines: receipt.lines })
  }
}
