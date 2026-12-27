// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.
import { CardDeclined } from '#checkout/errors'
import type { Paynest } from '#paynest/client'





































export class Payment {
  constructor(private readonly paynest: Paynest) {}

  /** Takes the money for one order. */
  async charge(cart: Cart, card: Card) {
    const charge = await this.paynest.charges.create({
      amount: cart.total,
      source: card.token,
    })
    if (charge.status === 'declined')
      throw new CardDeclined(charge)
    return charge
  }
}
