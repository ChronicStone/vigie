/** Noon on the quay: one crate is not there. An error tracker has nothing to say, and Vigie knows that it is late. */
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

const SAYS = ['Label printed at 13:58', 'Label printed at 14:06', '<b>No label</b><br><span class="late">Due at 14:17</span>', 'Waiting behind 7781']
/** The job was taken at 14:02:10, so a minute late is over ten seconds after the minute. */
const late = (minute: number) => Math.max(0, minute - DUE - 1)
const part = (value: number, of: number) => `${((value / of) * 100).toFixed(2)}%`

export const day = () => {
  const { berths } = drawn(), empty = berths.flatMap((it) => it.empty ?? []), [x, y] = empty[0]!.floor
  return `<section class="scene" id="day"><div class="world"><img class="fit" style="width:${part(WIDE, 1440)}" src="/landing/quay.svg" alt="" width="${WIDE}" height="900" loading="lazy">
<i class="lamp" style="left:${part(x + 170, 1440)};top:-8%"></i><i class="gap" style="left:${part(x, 1440)};top:${part(y, 900)}"></i>
<svg class="fit awaited" viewBox="0 0 1440 900" role="img" aria-label="Orders 7779 and 7780 have printed labels, a red outline marks the missing label for order 7781, and order 7782 waits behind it.">${empty.map(({ line, sign }, i) => `<g class="${i ? 'behind' : 'due'}"><path d="${line}"/>${sign}</g>`).join('')}</svg>
${berths.slice(0, SAYS.length).map(({ under: [left, top] }, i) => `<p class="tag${i === 2 ? ' of-due' : i > 2 ? ' of-behind' : ''}" style="left:${part(left, 1440)};top:${part(top, 900)}">${SAYS[i]}</p>`).join('')}</div><canvas aria-hidden="true"></canvas>
<div class="wrap"><div class="words"><h2 data-dark>Vigie shows orders past their deadline</h2><p data-dark><span data-name>worker-2</span> took the label job and stopped reporting. Nothing threw an exception. Vigie marked the order late after 15 minutes without confirmation that the label printed.</p>
<dl class="readers" data-dark><div><dt>Error tracker</dt><dd><b>0 errors</b>0 failed requests · 0 failed jobs</dd></div><div class="missed"><dt>Vigie</dt><dd><b>Order 7781 is late</b>Label due 14:17 <span class="so"><i>${late(LAST)}</i> min late at <time>14:${LAST}</time></span></dd></div></dl></div></div></section>`
}

export const startDay = () => {
  const scene = one('#day'), clock = one('time', scene), many = one('.so i', scene)
  startLight(scene, { lamp: one('.lamp', scene), goals: [{ element: one('.gap', scene), half: 120, x: 0, y: 0 }], reach: 0.85 })
  const at = (minute: number) => {
    const over = minute > DUE
    clock.textContent = `14:${String(minute).padStart(2, '0')}`
    scene.classList.toggle('early', !over)
    many.textContent = String(late(minute))
  }
  // The 43 minutes go by once, in front of the reader: nothing moves for the error tracker.
  if (!still.matches) whenSeen(one('.readers', scene), () => {
    const from = performance.now()
    const step = (now: number) => {
      const done = Math.min(1, Math.max(0, now - from) / 1400)
      at(Math.round(FIRST + (LAST - FIRST) * done))
      if (done < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }, 0.6)
}
