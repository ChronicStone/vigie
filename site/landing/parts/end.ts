/** The last screen: the ship leaves, and the light goes with it. */
import { one } from '../lib/dom.ts'
import { actions, GITHUB, night } from '../lib/kit.ts'
import { startLight } from '../world/light.ts'

export const end = async () => `<section class="scene" id="end">
${night({ tower: [20, 60], ship: [732, 564], quiet: (x, y) => x > 700 && y < 420 })}
<div class="wrap"><div class="words"><h2 data-dark>Try the demo with order 7781</h2><p data-dark>The team checked with Parcelo before another worker printed the label. Order 7781 shipped. Run the demo locally to inspect the order while it’s still blocked.</p>
${await actions()}</div></div></section>`
export const foot = () => `<footer><div class="wrap"><span>Vigie is open source under the MIT license.</span><nav aria-label="Footer navigation"><a href="/docs/start/introduction">Documentation</a><a href="/docs/self-host/deploy">Deployment</a><a href="/docs/self-host/privacy">Privacy</a><a href="${GITHUB}">GitHub</a></nav></div></footer>`

export const startEnd = () => {
  const scene = one('#end')
  startLight(scene, { lamp: one('.lamp', scene), goals: [{ element: one('.me', scene), half: 150, y: 0.42 }], reach: 0.9, arrives: { x: -170, y: -85 } })
}
