// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.


import { useLazy } from '../lib/use_lazy'

/** What people say of a product, loaded once someone scrolls to it. */
export function Reviews({ product }: { product: string }) {
  const { part, error } = useLazy(() => import('./review_list'))
  if (error) throw error
  return part && <part.ReviewList product={product} />
}
