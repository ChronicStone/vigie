/** Every page of Vigie by its name in the menu: what it answers, and what it looks like. */
import { all, one, still } from '../lib/dom.ts'
import { type Icon, icon } from '../lib/draw.ts'

type Place = [name: string, kind: Icon, picture: string, says: string, to: string]
const GROUPS: [string, Place[]][] = [
  ['Triage', [
    ['Issues', 'issue', 'issues', 'Repeated errors in one group, with the customers they hit.', 'guides/issues'],
    ['Alerts', 'bell', 'alerts', 'Try a limit on 30 days of history before you turn it on.', 'guides/alerts'],
    ['Automations', 'agent', 'automations', 'Tell a channel, or start an agent, when an issue or an alert matches.', 'agents/triggers'],
  ]],
  ['Investigate', [
    ['Logs', 'logs', 'logs', 'Live lines, filtered by any field, each one step from its trace.', 'guides/logs'],
    ['Traces', 'traces', 'traces', 'The slow call or the repeated query inside a request.', 'guides/traces'],
    ['Explore', 'chart', 'explore', 'Split a metric by route, and read the SQL behind the chart.', 'guides/explore'],
    ['Dashboards', 'boards', 'dashboards', 'Charts kept together, and a snapshot of what you saw to share.', 'guides/dashboards'],
  ]],
  ['System', [
    ['Services', 'service', 'services', 'Who calls whom, down to the queue, the worker and the provider that refuses.', 'guides/services'],
    ['Jobs', 'queue', 'jobs', 'Which worker holds a queue, and what each try answered.', 'guides/jobs'],
    ['Releases', 'release', 'releases', 'Speed and failures before and after each deploy.', 'guides/releases'],
  ]],
  ['Product', [
    ['Web', 'browser', 'web', 'A visit from its first click to the call that failed. No cookie.', 'guides/web'],
    ['Flows', 'steps', 'flows', 'Orders that still wait, and the step where visitors leave.', 'guides/flows'],
    ['Customers', 'person', 'customers', 'The requests and the jobs of one account, read together.', 'guides/customers'],
    ['Status page', 'antenna', 'status', 'The state of each service, and your words during an incident.', 'guides/status-page'],
  ]],
]
const FIRST = 'services'
const picture = (name: string, title: string, lazy = true) => `<img src="/shots/${name}.webp" width="2020" height="1400"${lazy ? ' loading="lazy"' : ''} alt="The page ${title} of Vigie">`

export const places = () => `<section id="sees"><div class="wrap"><h2>One place for the rest of the day.</h2>
<p class="lead">Start from an error, a release, a slow page or a customer's name. Every page opens the next one, because it is all the same data.</p></div>
<div class="index"><div class="names">${GROUPS.map(([group, list]) => `<h3>${group}</h3><ul>${list.map(([name, kind, shot, says, to]) => `<li${shot === FIRST ? ' class="on"' : ''} data-shot="${shot}" data-title="${name}"><button type="button" aria-expanded="${shot === FIRST}">${icon(kind, 18)}<span>${name}</span></button><div class="open"><p>${says} <a href="/docs/${to}">Read more</a></p></div></li>`).join('')}</ul>`).join('')}</div>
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
      image = Object.assign(new Image(2020, 1400), { src: `/shots/${name}.webp`, alt: `The page ${it.dataset.title} of Vigie`, className: 'wait' })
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
