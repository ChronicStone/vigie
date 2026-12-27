// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.


































export class CartService {
  async current() {
    const { sessionId } = this.context.auth
    const lines = await this.db
      .many('cart_line', { session_id: sessionId })
    return new Cart(lines)
  }
}
