/** Four lines of a definition, each on or off, beside the list of runs they change. */
import { one, say, still, whenSeen } from '../lib/dom.ts'
import { icon } from '../lib/draw.ts'
import { linesOf } from '../lib/code.ts'
import { read } from '../lib/read.ts'

type Line = 'label' | 'owner' | 'within' | 'title'
const LINES: readonly { name: Line; code: string }[] = [
  { name: 'label', code: "  label: 'Invoices'," },
  { name: 'owner', code: "  owner: 'Billing'," },
  { name: 'within', code: "  within: '30s'," },
  { name: 'title', code: '  title: ({ payload }) => `Invoice of ${payload.orderId}`,' },
]
const HEAD = ['import { vigie } from \'@vigiejs/sdk\'', 'import SendInvoice from \'#jobs/send_invoice\'', '', 'vigie.job(SendInvoice, {']

type Run = { id: string; order: number; customer: string; ended: string; seconds: number }
const RUNS: readonly Run[] = [
  { id: 'run_8f21c0', order: 7794, customer: 'Boulangerie Saint-Éloi', ended: '14:42:58', seconds: 2.1 },
  { id: 'run_8f1e77', order: 7793, customer: 'Imani Okafor', ended: '14:39:12', seconds: 1.8 },
  { id: 'run_8f1b05', order: 7792, customer: 'Studio Plume', ended: '14:36:40', seconds: 41 },
  { id: 'run_8f17d2', order: 7791, customer: 'Maison Lenoir & Filles', ended: '14:33:09', seconds: 2.6 },
  { id: 'run_8f12aa', order: 7790, customer: 'Garage Morvan', ended: '14:29:31', seconds: 3.4 },
  { id: 'run_8f0fe4', order: 7789, customer: 'Jonas Weber', ended: '14:26:55', seconds: 2.2 },
  { id: 'run_8f0c19', order: 7788, customer: 'Librairie du Quai', ended: '14:22:27', seconds: 1.9 },
]

const runs = (on: ReadonlySet<Line>) => RUNS.map(({ id, order, customer, ended, seconds }) => `<li>${on.has('title') ? `<b>Invoice of ${order}</b>` : `<code>${id}</code>`}<span>${customer}</span><em${on.has('within') && seconds > 30 ? ' class="bad"' : ''}>${read(`${seconds.toFixed(1)} s`)}</em><time>${ended}</time></li>`).join('')
const named = (on: ReadonlySet<Line>) => (on.has('label') ? '<b>Invoices</b>' : '<code>SendInvoice</code>')
const everything = new Set<Line>(LINES.map(({ name }) => name))

/** The file with every line on, then with every line off. Each is read as a whole: a line alone would mean something else. */
const file = (on: boolean) => linesOf([...HEAD, ...LINES.map(({ code }) => (on ? code : code.replace('  ', '  // '))), '})'].join('\n'))
export const code = async () => {
  const [on, off] = await Promise.all([file(true), file(false)]), at = HEAD.length
  return `
<div class="blk c6" id="code"><header>${icon('file')}<b>${read('vigie.ts')}</b></header>
  <div class="code lines">${on.slice(0, at).map((line) => `<span class="line">${line || ' '}</span>`).join('')}${LINES.map(({ name }, i) => `<button type="button" class="line" data-line="${name}" aria-pressed="true"><span>${on[at + i]}</span><span>${off[at + i]}</span></button>`).join('')}<span class="line">${on.at(-1)}</span></div></div>
<div class="blk c6" id="runs"><header>${icon('queue')}<span data-named>${named(everything)}</span><span class="tag calm" data-owner>Billing</span></header>
  <div class="heads"><span>Run</span><span>Customer</span><span>Took</span><span>Ended</span></div><ol class="runs">${runs(everything)}</ol></div>`
}

export function startCode() {
  const lines = one('#code .lines'), screen = one('#runs'), on = new Set<Line>(everything)
  let touched = false
  function show(changed?: Line) {
    for (const line of LINES) {
      const button = one<HTMLButtonElement>(`[data-line="${line.name}"]`, lines)
      button.setAttribute('aria-pressed', String(on.has(line.name)))
      button.classList.toggle('changed', line.name === changed)
    }
    one('.runs', screen).innerHTML = runs(on)
    one('[data-named]', screen).innerHTML = named(on)
    one('[data-owner]', screen).hidden = !on.has('owner')
  }
  const turn = (name: Line, to: boolean) => {
    if (to) on.add(name)
    else on.delete(name)
    show(name)
  }
  lines.addEventListener('click', (event) => {
    const name = (event.target as Element).closest<HTMLElement>('[data-line]')?.dataset.line as Line | undefined
    if (!name) return
    touched = true
    turn(name, !on.has(name))
    say(`${name} ${on.has(name) ? 'on' : 'off'}`)
  })
  // It writes itself once, so that each line is seen changing the screen.
  if (still.matches) return
  on.clear()
  show()
  whenSeen(lines, () => LINES.forEach(({ name }, i) => setTimeout(() => touched || turn(name, true), 700 + i * 900)), 0.8)
}
