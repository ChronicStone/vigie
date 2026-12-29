/** Noon on the quay: every crate is there but one. */
import { LIGHT } from '../../../scripts/readme/things.ts'
import { one } from '../lib/dom.ts'
import { quay } from '../world/quay.ts'
import { startLight } from '../world/light.ts'

/** Two pictures of their own, asked for when the reader comes near: what stands behind the light, and what stands before it. */
export const quayFiles = () => {
  const { crates, front, missing, glints } = quay({ theme: { ...LIGHT, sea: '#ffffff', ink: '#ffffff' }, from: [90, 830], quiet: (x, y) => x < 760 && y < 420 })
  const file = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 900" width="1440" height="900">${inside}</svg>`
  return { 'quay.svg': file(glints + crates), 'quay-front.svg': file(front), missing }
}
export const day = () => {
  const { missing } = quayFiles(), [x, y] = missing.at
  return `<section class="scene" id="day"><div class="world"><img class="fit" src="/landing/quay.svg" alt="" width="1440" height="900" loading="lazy">
<i class="lamp" style="left:69.4%;top:-7%"></i><i class="gap" style="left:${((x / 1440) * 100).toFixed(2)}%;top:${((y / 900) * 100).toFixed(2)}%"></i>
<svg class="fit missing" viewBox="0 0 1440 900" role="img" aria-label="A quay with crates 7779, 7780, 7782 and 7783. The place of 7781 is empty."><path d="${missing.line}"/></svg><img class="fit front" src="/landing/quay-front.svg" alt="" width="1440" height="900" loading="lazy"></div><canvas aria-hidden="true"></canvas>
<div class="wrap"><div class="words"><h2 data-dark>Silence is<br>not success.</h2><p data-dark>Most tools wait for an error. Vigie also knows what should have happened by now, and tells you when it did not.</p></div></div></section>`
}
export const startDay = () => {
  const scene = one('#day')
  startLight(scene, { lamp: one('.lamp', scene), goals: [{ element: one('.gap', scene), half: 120, x: 0, y: 0 }], reach: 1 })
}
