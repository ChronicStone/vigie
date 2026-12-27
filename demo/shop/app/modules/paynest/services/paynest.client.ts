// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
export class PaynestClient {


















































































  /** One call to Paynest, with its answer or the reason it gave. */
  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.url}${path}`, { method, body: JSON.stringify(body), headers: this.headers })
    if (response.ok) return response.json()

    const { code, message } = await response.json()
    if (code === 'AMOUNT_MISMATCH')
      throw new PaynestAmountMismatch(message, { path })
    throw new ProviderRefused(code, message)
  }
}
