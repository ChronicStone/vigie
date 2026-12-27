// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.




























export default class CheckoutController {
  constructor(
    private readonly carts: CartService,
    private readonly payment: Payment,
    private readonly orders: CheckoutService,
  ) {}

  async store({ params, request }: HttpContext) {
    const { card } = await request.validateUsing(checkoutRules)
    const cart = await this.carts.current()
    cart.total = await this.prices.total(cart)
    cart.tax = await this.taxes.quote(cart)

    // The money first: an order without a payment is never shipped.
    const charge = await this.payment.charge(cart, card)
    return this.orders.paid(params.id, charge)
  }
}
