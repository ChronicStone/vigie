/** The last screen: the ship leaves, and the light goes with it. */
import { one } from '../lib/dom.ts'
import { actions, GITHUB, night } from '../lib/kit.ts'
import { startLight } from '../world/light.ts'

export const end = async () => `<section class="scene" id="end">
${night({ tower: [20, 60], ship: [732, 564], quiet: (x, y) => x > 700 && y < 420 })}
<div class="wrap"><div class="words"><h2 data-dark>7781 is on its way.</h2><p data-dark>Try it on the demo shop first. It runs on your machine, with this very order in it.</p>
${await actions()}</div></div></section>`
export const foot = () => `<footer><div class="wrap"><span>Vigie, open source under MIT</span><nav aria-label="End of the page"><a href="/docs">Docs</a><a href="/docs/self-host/deploy">Self-host</a><a href="/docs/self-host/privacy">Privacy</a><a href="${GITHUB}">GitHub</a></nav></div></footer>`

export const startEnd = () => {
  const scene = one('#end')
  startLight(scene, { lamp: one('.lamp', scene), goals: [{ element: one('.me', scene), half: 150, y: 0.42 }], reach: 0.9, arrives: { x: -170, y: -85 } })
}
