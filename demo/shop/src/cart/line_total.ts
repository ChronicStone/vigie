// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.






import type { Line } from './types'

/** What one line of the basket costs, with its discount. */
export function lineTotal(line: Line) {
  if (!line.price) throw new TypeError('The price of a line is missing')
  return line.quantity * (line.price.amount - (line.discount ?? 0))
}
