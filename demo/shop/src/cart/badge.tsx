// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.









import { Badge } from '../design/badge'
import { useBasket } from './use_basket'

/** How many things are in the basket, beside its icon. */
export function CartBadge() {
  const basket = useBasket()
  if (!basket.isOpen) return null
  return <Badge>{basket.count.toString()}</Badge>
}
