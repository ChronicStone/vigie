/** Every page of Vigie by its name in the menu: what it answers, and what it looks like. */
import { all, one, still } from '../lib/dom.ts'
import { type Icon, icon } from '../lib/draw.ts'

type Place = [name: string, kind: Icon, picture: string, says: string, to: string]
const GROUPS: [string, Place[]][] = [
  ['Triage', [
    ['Issues', 'issue', 'issues', 'See which customers encountered the same error.', 'guides/issues'],
    ['Alerts', 'bell', 'alerts', 'Check when an alert would have fired over the past 30 days.', 'guides/alerts'],
    ['Automations', 'agent', 'automations', 'Notify a channel or start an agent when an issue or alert matches a trigger.', 'agents/triggers'],
  ]],
  ['Investigate', [
    ['Logs', 'logs', 'logs', 'Filter live logs by field and open the trace linked to an event.', 'guides/logs'],
    ['Traces', 'traces', 'traces', 'Find slow calls and repeated queries in a request.', 'guides/traces'],
    ['Explore', 'chart', 'explore', 'Chart a metric by route and inspect the SQL behind it.', 'guides/explore'],
    ['Dashboards', 'boards', 'dashboards', 'Group charts on a dashboard and share a snapshot.', 'guides/dashboards'],
  ]],
  ['System', [
    ['Services', 'service', 'services', 'See which services call each other and where requests fail.', 'guides/services'],
    ['Jobs', 'queue', 'jobs', 'Find the worker holding a job and inspect each try.', 'guides/jobs'],
    ['Releases', 'release', 'releases', 'Compare request times and failures before and after a deploy.', 'guides/releases'],
  ]],
  ['Product', [
    ['Web', 'browser', 'web', 'Trace a click to a failed request without cookies.', 'guides/web'],
    ['Flows', 'steps', 'flows', 'Find overdue orders or see where visitors leave checkout.', 'guides/flows'],
    ['Customers', 'person', 'customers', 'Look up an account to see its requests and jobs.', 'guides/customers'],
    ['Status page', 'antenna', 'status', 'Publish service availability and incident updates.', 'guides/status-page'],
  ]],
]
const FIRST = 'services'
const picture = (name: string, title: string, lazy = true) => `<img src="/shots/${name}.webp" width="2020" height="1400"${lazy ? ' loading="lazy"' : ''} alt="${title} in Vigie’s demo shop">`

export const places = () => `<section id="sees"><div class="wrap"><h2>Explore Vigie’s monitoring tools</h2>
<p class="lead">Select a page to see the demo shop’s data. Start with Services to find a failing request, or open Customers to investigate a specific order.</p></div>
<div class="index"><div class="names">${GROUPS.map(([group, list]) => `<h3>${group}</h3><ul>${list.map(([name, kind, shot, says, to]) => `<li${shot === FIRST ? ' class="on"' : ''} data-shot="${shot}" data-title="${name}"><button type="button" aria-expanded="${shot === FIRST}">${icon(kind, 18)}<span>${name}</span></button><div class="open"><p>${says} <a href="/docs/${to}">${name} guide</a></p></div></li>`).join('')}</ul>`).join('')}</div>
<div class="stage">${picture(FIRST, 'Services')}</div></div></section>`

export function startPlaces() {
  const section = one('#sees'), stage = one('.stage', section), list = all('li', section), kept = new Map([[FIRST, one<HTMLImageElement>('img', stage)]])
  let touched = false, at = list.findIndex((it) => it.dataset.shot === FIRST), turn = 0
  function show(next: number) {
    at = next
    const it = list[at]!, name = it.dataset.shot!
    list.forEach((each, i) => {
      each.classList.toggle('on', i === at)
      one('button', each).ariaExpanded = String(i === at)
    })
    let image = kept.get(name)
    if (!image) {
      image = Object.assign(new Image(2020, 1400), { src: `/shots/${name}.webp`, alt: `${it.dataset.title} in Vigie’s demo shop`, className: 'wait' })
      kept.set(name, image)
      stage.append(image)
    }
    const mine = image
    // The one before stays until the next can be drawn.
    void mine.decode().catch(() => {}).then(() => { if (list[at]!.dataset.shot === name) for (const each of kept.values()) each.classList.toggle('wait', each !== mine) })
  }
  list.forEach((it, i) => {
    const button = one('button', it), choose = () => { touched = true; if (i !== at) show(i) }
    button.addEventListener('click', choose)
    button.addEventListener('focus', () => button.matches(':focus-visible') && choose())
    button.addEventListener('pointerenter', (event) => event.pointerType === 'mouse' && choose())
  })
  for (const name of ['pointerenter', 'focusin'] as const) one('.index', section).addEventListener(name, () => (touched = true), { once: true })
  // Until somebody chooses or comes near, it goes through them by itself.
  new IntersectionObserver(([entry]) => {
    clearInterval(turn)
    if (entry!.isIntersecting && !still.matches && matchMedia('(min-width: 961px)').matches) turn = window.setInterval(() => (touched || document.hidden ? undefined : show((at + 1) % list.length)), 3200)
  }, { threshold: 0.4 }).observe(stage)
}
