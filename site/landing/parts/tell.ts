/** A line of code, and what Vigie counts because of it. Point at a step on one side, and the other side answers. */
import { all, one, pause, still, whenSeen } from '../lib/dom.ts'
import { linesOf } from '../lib/code.ts'
import { more } from '../lib/kit.ts'
import { read } from '../lib/read.ts'

const CODE = `export const fulfilment = vigie.flow("order-fulfilment", {
  label: "Order", follow: order, within: "4h",
  steps: {
    paid: { on: payments, within: "30m" },
    receipt: { on: job("receipts.render"), within: "10m", optional: true },
    email: { on: receipts, within: "1h", optional: true },
    label: { on: job("parcelo.ship"), within: "15m", optional: true },
  },
});`
/** `allowed` and `took` in minutes, on a bar of the 42 that have passed. */
const STEPS = [
  { name: 'Paid', took: '1.29', unit: 's', allowed: 30, says: '30 min allowed', result: 'Finished in 1.29 s' },
  { name: 'Receipt', took: '1.98', unit: 's', allowed: 10, says: '10 min allowed', result: 'Finished in 1.98 s' },
  { name: 'E-mail', took: '799', unit: 'ms', allowed: 60, says: '1 h allowed', result: 'Finished in 799 ms' },
  { name: 'Label', took: '42', unit: 'min', allowed: 15, says: '15 min allowed', result: '27 min late' },
] as const
const PASSED = 42, LAST = STEPS.length - 1
/** What a square of the bar says about this step after so many minutes. */
const squareOf = (step: number, minute: number, passed: number = PASSED) => {
  const { allowed } = STEPS[step]!
  if (step !== LAST) return minute === 0 ? 'on' : minute < allowed ? 'left' : ''
  return minute >= passed ? (minute < allowed ? 'left' : '') : minute < allowed ? 'on' : 'late'
}

export const tell = async () => {
  const lines = await linesOf(CODE)
  const line = (html: string, i: number) => (i >= 3 && i <= 6 ? `<button type="button" class="ln" data-step="${i - 3}">${html}</button>` : `<span class="ln">${html}</span>`)
  return `<section id="tell"><div class="wrap side">
<div class="text"><h2>Set a deadline for each step</h2><p class="lead">A flow defines the steps you expect for each order and how long each step can take. Write it in TypeScript and send the order ID with each job.</p><p class="lead">Only some orders need a label. Once the shop queues the job, it has 15 minutes to finish. Here it’s 27 minutes late.</p>${more('Define an order flow', '/docs/guides/flows')}</div>
<div class="both" data-at="${LAST}"><div class="blk"><header>${read('vigie/shop.ts')}</header><div class="code">${lines.map(line).join('')}</div></div>
<div class="wire" aria-hidden="true"><i></i></div>
<div class="blk"><header class="bad"><b>Order 7781</b><span>Blocked at Label</span></header>
<div class="steps">${STEPS.map(({ name, took, unit, says }, i) => `<button type="button" data-step="${i}"${i === LAST ? ' class="late"' : ''}><span>${name}</span><strong>${took}<small> ${unit}</small></strong><em>${says}</em></button>`).join('')}</div>
<div class="time"><p><span>${STEPS[LAST]!.says}</span><span class="result">${STEPS[LAST]!.result}</span></p><div class="bar" aria-hidden="true">${Array.from({ length: PASSED }, (_, i) => `<i class="${squareOf(LAST, i)}"></i>`).join('')}</div></div></div></div>
</div></section>`
}

export function startTell() {
  const box = one('#tell .both'), bar = all('.bar i', box), [allowed, result] = all('.time p span', box)
  let run = 0
  const show = (step: number, passed: number = PASSED) => {
    box.dataset.at = String(step)
    for (const it of all('[data-step]', box)) {
      it.toggleAttribute('data-on', it.dataset.step === String(step))
      it.ariaPressed = String(it.dataset.step === String(step))
    }
    bar.forEach((square, i) => (square.className = squareOf(step, i, passed)))
    const it = STEPS[step]!, late = passed - it.allowed
    allowed!.textContent = it.says
    result!.textContent = step !== LAST || passed === PASSED ? it.result : late > 0 ? `${late} min late` : `${passed} min`
    result!.classList.toggle('late', step === LAST && late > 0)
  }
  /** The minutes of the label go by. */
  async function count() {
    const mine = ++run
    if (!still.matches) for (let minute = 0; minute < PASSED; minute++) {
      show(LAST, minute)
      await pause(minute < 15 ? 24 : 14)
      if (mine !== run) return
    }
    show(LAST)
  }
  for (const it of all('[data-step]', box)) {
    const step = Number(it.dataset.step), choose = () => { run++; show(step) }
    it.addEventListener('pointerenter', (event) => event.pointerType === 'mouse' && choose())
    it.addEventListener('focus', choose)
    it.addEventListener('click', () => (step === LAST ? void count() : choose()))
  }
  box.addEventListener('pointerleave', () => { run++; show(LAST) })
  show(LAST)
  whenSeen(box, async () => {
    if (still.matches) return
    const mine = ++run
    for (const step of [0, 1, 2]) {
      show(step)
      await pause(320)
      if (mine !== run) return
    }
    void count()
  }, 0.5)
}
