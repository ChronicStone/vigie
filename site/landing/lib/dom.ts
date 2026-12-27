export const one = <T extends Element = HTMLElement>(query: string, within: ParentNode = document) => within.querySelector<T>(query)!
export const all = <T extends Element = HTMLElement>(query: string, within: ParentNode = document) => [...within.querySelectorAll<T>(query)]
const reduced = '(prefers-reduced-motion: reduce)'
/** The page is also written at build time, where there is no window. */
export const still = 'matchMedia' in globalThis ? matchMedia(reduced) : ({ matches: true } as MediaQueryList)
export const pause = (ms: number) => new Promise<void>((go) => setTimeout(go, still.matches ? 0 : ms))

/** Runs once, when enough of the element is on the screen. */
export function whenSeen(element: Element, run: () => void, part = 0.4) {
  const watch = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return
    watch.disconnect()
    run()
  }, { threshold: part })
  watch.observe(element)
}
/** What just changed, for someone who listens to the page. */
export const say = (text: string) => { one('#said').textContent = text }
export const SHIPPED = 'vigie:shipped'
