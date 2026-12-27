/** The page of a flow, as web/src/flows draws it: fourteen paid orders wait for one worker. One button moves them on, as in the app. */
import { all, one, pause, say, SHIPPED } from '../lib/dom.ts'
import { icon, step, wave } from '../lib/draw.ts'
import { amount } from '../lib/read.ts'
import { HELD, type Order } from '../lib/shop.ts'

const PAID = 41, SHIPPED_BEFORE = 2, ALLOWED = 15, ROWS = 8
const isLate = ({ waited }: Order) => Number.parseInt(waited) > ALLOWED
const RISES = Array.from({ length: 44 }, (_, i) => HELD.filter((_, n) => i > 6 + n * 2.6).length)

const figure = (label: string, value: string | number, note: string, curve: string, bad = false) => `<div class="fig${bad ? ' bad' : ''}"><span>${label}</span><b>${amount(String(value))}</b><em>${note}</em>${curve}</div>`
const row = (order: Order) => `<li><code>${order.id}</code><span>${order.customer}</span><em>${order.paid}</em><i>${isLate(order) ? 'Late' : ''}</i><b>${amount(order.waited)}</b></li>`
const part = (n: number) => `${(n / PAID) * 100}%`

/** Each part that says how many are left, by the place it goes to. */
function parts(left: readonly Order[]) {
  const held = left.length, late = left.filter(isLate).length, through = SHIPPED_BEFORE + HELD.length - held
  const steps = [['Paid', PAID, 0], ['Receipt', PAID, 0], ['E-mail', PAID, 0], ['Label', through, held], ['Tax', 9, 0]] as const
  const curve = (values: number[]) => step(held ? values : values.map(() => 0), 26, HELD.length)
  return {
    figs: figure('Stuck', held ? `${held} orders` : 0, held ? 'since 14:02' : '', curve(RISES), held > 0) + figure('Late', late, '', curve(RISES.map((many) => Math.max(0, many - 5))), late > 0) + figure('Finished', PAID - held, '3 s each', step(wave(3, 44), 26, 1.2)),
    river: steps.map(([name, reached, there]) => `<li style="--came:${part(reached)};--there:${part(there)}"><span>${name}</span><b>${reached}</b><em>${there ? `${there} waiting` : ''}</em><div><i></i><i class="there"></i></div></li>`).join(''),
    orders: held ? left.slice(0, ROWS).map(row).join('') : '<li class="none">Nobody waits</li>',
    jam: held ? `<i></i><span>${'<i></i>'.repeat(held)}</span><b>${icon('worker')}worker-2<small>no answer</small></b>` : `<i></i><span></span><b>${icon('worker')}worker-1</b>`,
    counted: `<b>${held}</b>waiting${held ? `<i>oldest ${left[0]!.waited}</i>` : ''}`,
    facts: `<dt>Late</dt><dd>${held ? `${late} of ${held}` : 0}</dd><dt>Went through</dt><dd>${through}</dd><dt>Allowed</dt><dd>${amount(`${ALLOWED} min`)}</dd>`,
  }
}

export const stuck = () => {
  const { figs, river, orders, jam, counted, facts } = parts(HELD)
  return `
<div class="board bad" id="flow" data-light>
  <header class="object">${icon('steps', 18)}<h3>Order</h3><span class="tag">Stuck at Label</span></header>
  <div class="figs" data-part="figs">${figs}</div>
  <ol class="river" data-part="river">${river}</ol>
  <div class="stands">
    <div class="who"><div class="heads"><span>Order</span><span>Customer</span><span>Total</span><span>State</span><span>For</span></div><ol data-part="orders">${orders}</ol></div>
    <div class="blk bad" id="label"><header>${icon('queue')}<b>Label</b><span class="tag">Stuck 41 min</span></header>
      <div class="jam" data-part="jam">${jam}</div>
      <p class="figure" data-part="counted">${counted}</p>
      <dl data-part="facts">${facts}</dl>
      <div class="acts"><button class="b first" type="button">Hand over</button></div></div>
  </div>
</div>`
}

export function startStuck() {
  const board = one('#flow'), rail = one('#label', board), button = one<HTMLButtonElement>('.b', rail)
  let run = 0
  const draw = (left: readonly Order[]) => { for (const [name, html] of Object.entries(parts(left))) one(`[data-part=${name}]`, board).innerHTML = html }
  function state(held: boolean) {
    for (const each of [board, rail]) each.classList.toggle('bad', held)
    for (const tag of all('.tag', board)) tag.hidden = !held
    button.textContent = held ? 'Hand over' : 'Stop worker-2 again'
    button.classList.toggle('first', held)
    dispatchEvent(new CustomEvent(SHIPPED, { detail: !held }))
  }
  button.addEventListener('click', async () => {
    const mine = ++run
    if (!board.classList.contains('bad')) {
      state(true)
      draw(HELD)
      return say('worker-2 stopped. 14 orders wait.')
    }
    state(false)
    for (let n = 1; n <= HELD.length; n++) {
      draw(HELD.slice(n))
      await pause(110)
      if (mine !== run) return
    }
    say('worker-1 took them. Nobody waits.')
  })
}
