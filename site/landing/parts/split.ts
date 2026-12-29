/** The same half hour, told twice: at night to the team, in daylight to the customers. */
import { noise } from '../lib/draw.ts'
import { amount } from '../lib/read.ts'

const WIDE = 720, HIGH = 420, STEP = 12, LIMIT = 334, FIRED = 23
/** The age of the oldest job: calm, then a step up every minute once nobody takes the next one. */
const level = (i: number) => (i < 16 ? 384 + Math.round(noise(i, 9) * 1) * 8 : Math.max(8, 384 - Math.round((i - 16) * 8.6 / 8) * 8))
const points = Array.from({ length: WIDE / STEP + 1 }, (_, i) => [i * STEP, level(i)] as const)
const line = (from: number, to: number) => points.slice(from, to + 1).map(([x, y], i) => `${i ? `H${x}V${y}` : `M${x} ${y}`}`).join('')
const area = (from: number, to: number) => `${line(from, to)}V${HIGH}H${points[from]![0]}z`

const PARTS = [['Shop', 'Works', [26]], ['Payment', 'Works', []], ['Order e-mails', 'Works', [61]], ['Parcels', 'Late', [47, 70, 71]]] as const
const days = (bad: readonly number[]) => {
  const at = (day: number) => [0, 1, 2, 3].map((row) => `M${(day * 4.9).toFixed(1)} ${row * 5}h3.4v4h-3.4z`).join('')
  return `<svg viewBox="0 0 351.300 19" aria-hidden="true"><path class="good" d="${Array.from({ length: 72 }, (_, day) => (bad.includes(day) ? '' : at(day))).join('')}"/><path class="wrong" d="${bad.map(at).join('')}"/></svg>`
}

export const split = () => `<section id="split"><div class="team" data-see><div class="half"><h2>Set an alert for queue delays</h2>
<p class="lead">Set a limit on how long the oldest job can wait to start. Send an alert to Slack, Discord, email or a webhook when the wait exceeds that limit.</p>
<div class="told"><span>#shop-alerts at 14:08</span><p>The oldest label job has waited 6 minutes. The limit is 5 minutes.</p></div></div>
<div class="curve" role="img" aria-label="The oldest waiting job in parcelo.ship exceeds the five-minute limit. The alert fires at 14:08."><svg viewBox="0 0 ${WIDE} ${HIGH}" preserveAspectRatio="none" aria-hidden="true"><defs>${[['calm', '--blue'], ['late', '--bad']].map(([name, ink]) => `<pattern id="dots-${name}" width="12" height="16" patternUnits="userSpaceOnUse"><path fill="var(${ink})" d="M2 4h3v3h-3zM8 12h3v3h-3z"/></pattern>`).join('')}</defs>
<path fill="url(#dots-calm)" opacity=".42" d="${area(0, FIRED)}"/><path fill="url(#dots-late)" opacity=".5" d="${area(FIRED, points.length - 1)}"/><path class="calm" d="${line(0, FIRED)}"/><path class="late" d="${line(FIRED, points.length - 1)}"/></svg><i class="limit" style="top:${((LIMIT / HIGH) * 100).toFixed(2)}%"></i><span class="five" style="top:${((LIMIT / HIGH) * 100).toFixed(2)}%">${amount('5 min')}</span><span class="fired" style="left:${((FIRED * STEP) / WIDE) * 100}%;top:${((LIMIT / HIGH) * 100).toFixed(2)}%"><b>Alert at 14:08</b></span></div></div>
<div class="day" data-see><div class="half"><h2>Publish a status update</h2>
<p class="lead">Choose which services to show on your public status page. During an incident, tell customers what’s delayed and what they should do.</p>
<div class="told"><span>Status update at 14:31</span><p>Parcels are late. If you’ve already paid, you don’t need to order again.</p></div>
<ul>${PARTS.map(([name, state, bad], i) => `<li style="--i:${i}"><span>${name}</span>${days(bad)}<b${state === 'Late' ? ' class="late"' : ''}>${state}</b></li>`).join('')}</ul></div></div></section>`
