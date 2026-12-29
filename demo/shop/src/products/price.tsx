// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.







import { useCurrency } from '../money/use_currency'

/** A price, in the money of whoever reads it. */
export function Price({ amount }: { amount: number }) {
  const currency = useCurrency()
  return <span>{new Intl.NumberFormat(navigator.language, { style: 'currency', currency }).format(amount)}</span>
}
