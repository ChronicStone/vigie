/** Its message starts with the status, so the status survives the trip through a server function. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`${status}|${message}`, options);
  }
  get text() {
    return this.message.slice(4);
  }
}
