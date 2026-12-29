export const one = <T extends Element = HTMLElement>(query: string, within: ParentNode = document) => within.querySelector<T>(query)!
export const all = <T extends Element = HTMLElement>(query: string, within: ParentNode = document) => [...within.querySelectorAll<T>(query)]
const reduced = '(prefers-reduced-motion: reduce)'
/** The page is also written at build time, where there is no window. */
export const still = 'matchMedia' in globalThis ? matchMedia(reduced) : ({ matches: true } as MediaQueryList)
export const pause = (ms: number) => new Promise<void>((go) => setTimeout(go, still.matches ? 0 : ms))

/** Runs once, when enough of the element is on the screen, or when it fills a good part of a short one. */
export function whenSeen(element: Element, run: () => void, part = 0.4) {
  const watch = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting && (entry.intersectionRatio >= part || entry.intersectionRect.height > innerHeight * 0.45))) return
    watch.disconnect()
    run()
  }, { threshold: [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8].concat(part) })
  watch.observe(element)
}
/** What just changed, for someone who listens to the page. */
export const say = (text: string) => { one('#said').textContent = text }
