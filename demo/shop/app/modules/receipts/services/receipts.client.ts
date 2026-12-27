// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
export class ReceiptsClient {


















































































  /** One call to Postwing, with its answer or the reason it gave. */
  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.url}${path}`, { method, body: JSON.stringify(body), headers: this.headers })
    if (response.ok) return response.json()

    const { code, message } = await response.json()
    if (response.status === 429)
      throw new Throttling(message, { retryAfter: response.headers.get('retry-after') })
    throw new ProviderRefused(code, message)
  }
}
