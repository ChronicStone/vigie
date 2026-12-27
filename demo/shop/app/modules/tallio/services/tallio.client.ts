// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
export class TallioClient {


















































































  /** One call to Tallio, with its answer or the reason it gave. */
  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.url}${path}`, { method, body: JSON.stringify(body), headers: this.headers })
    if (response.ok) return response.json()

    const { code, message } = await response.json()
    if (code === 'UNKNOWN_VAT')
      throw new TallioUnknownVatError(message, { path })
    throw new ProviderRefused(code, message)
  }
}
