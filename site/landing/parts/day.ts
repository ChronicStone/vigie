/** Noon on the quay, and what every tool counts at that hour: nothing failed, and still one crate is not there. */
import { LIGHT } from '../../../scripts/readme/things.ts'
import { one, still, whenSeen } from '../lib/dom.ts'
import { quay } from '../world/quay.ts'
import { startLight } from '../world/light.ts'

/** The minutes after 14:00 between which the quay is watched, and the one at which the label was due. */
const FIRST = 2, DUE = 17, LAST = 45
const WIDE = 2016
const drawn = () => quay({ came: ['7779', '7780'], awaited: ['7781', '7782', '7783', '7784', '7785'], wide: WIDE, from: [340, 858], theme: { ...LIGHT, sea: '#ffffff', ink: '#ffffff' }, quiet: (x, y) => x < 760 && y < 660 })

/** A picture of its own, asked for when the reader comes near. */
export const quayFiles = () => ({ 'quay.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDE} 900" width="${WIDE}" height="900">${drawn().svg}</svg>` })

const SAYS = ['Shipped at 13:58', 'Shipped at 14:06', '<b>Label due at 14:17</b><br><span class="late">27 min late</span>', 'Next in queue']
const COUNTS = [['Errors logged', '0'], ['Failed requests', '0'], ['Failed jobs', '0']] as const
const part = (value: number, of: number) => `${((value / of) * 100).toFixed(2)}%`

export const day = () => {
  const { berths } = drawn(), empty = berths.flatMap((it) => it.empty ?? []), [x, y] = empty[0]!.floor
  return `<section class="scene" id="day"><div class="world"><img class="fit" style="width:${part(WIDE, 1440)}" src="/landing/quay.svg" alt="" width="${WIDE}" height="900" loading="lazy">
<i class="lamp" style="left:${part(x + 170, 1440)};top:-8%"></i><i class="gap" style="left:${part(x, 1440)};top:${part(y, 900)}"></i>
<svg class="fit awaited" viewBox="0 0 1440 900" role="img" aria-label="Orders 7779 and 7780 shipped. Order 7781 missed its label deadline at 14:17, delaying the orders behind it.">${empty.map(({ line, sign }, i) => `<g class="${i ? 'behind' : 'due'}"><path d="${line}"/>${sign}</g>`).join('')}</svg>
${berths.slice(0, SAYS.length).map(({ under: [left, top] }, i) => `<p class="tag${i === 2 ? ' of-due' : i > 2 ? ' of-behind' : ''}" style="left:${part(left, 1440)};top:${part(top, 900)}">${SAYS[i]}</p>`).join('')}</div><canvas aria-hidden="true"></canvas>
<div class="wrap"><div class="words"><h2 data-dark>One late order,<br>zero errors</h2><p data-dark>The worker reported no error. Vigie flags order 7781 because the label job missed its 15-minute deadline.</p>
<dl class="counts" data-dark><div><dt>Order 7781 at <time>14:${LAST}</time></dt></div>${COUNTS.map(([name, many]) => `<div><dt>${name}</dt><dd>${many}</dd></div>`).join('')}<div class="missed"><dt>Late orders</dt><dd>1</dd></div></dl></div></div></section>`
}

export const startDay = () => {
  const scene = one('#day'), clock = one('time', scene), missed = one('.missed dd', scene)
  startLight(scene, { lamp: one('.lamp', scene), goals: [{ element: one('.gap', scene), half: 120, x: 0, y: 0 }], reach: 0.94 })
  const at = (minute: number) => {
    const late = minute >= DUE
    clock.textContent = `14:${String(minute).padStart(2, '0')}`
    scene.classList.toggle('early', !late)
    missed.textContent = late ? '1' : '0'
  }
  // The 43 minutes go by once, in front of the reader: nothing moves on the other counts.
  if (!still.matches) whenSeen(one('.counts', scene), () => {
    const from = performance.now()
    const step = (now: number) => {
      const done = Math.min(1, Math.max(0, now - from) / 1100)
      at(Math.round(FIRST + (LAST - FIRST) * done))
      if (done < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }, 0.6)
}
