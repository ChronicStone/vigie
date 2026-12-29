/** The first screen: order 7781 in the dark, and a light that looks for it. */
import { all, one } from '../lib/dom.ts'
import { actions, night } from '../lib/kit.ts'
import { startLight } from '../world/light.ts'

export const hero = async () => `<section class="scene" id="hero">
${night({ tower: [900, 312], ship: [150, 500], quiet: (x, y) => x > 300 && x < 1140 && y < 440, caption: '<p class="caption"><b>Order 7781</b><br>Paid at 14:02. Awaiting shipment.</p>', others: [{ number: '7780', at: [1150, 76], says: 'Order 7780 shipped at 14:06' }, { number: '7776', at: [40, 300], says: 'Order 7776 shipped at 13:51' }] }, true)}
<div class="wrap"><div class="words"><h1 data-dark>Self-hosted <br>observability</h1>
<p data-dark>Vigie collects logs, traces and metrics from JavaScript and TypeScript apps using OpenTelemetry. <b>Follow a request into the background jobs it starts.</b></p>
${await actions()}</div></div></section>`

export const startHero = () => {
  const scene = one('#hero'), [near, far] = all('.other', scene)
  startLight(scene, { lamp: one('.lamp', scene), goals: [{ element: one('.me', scene), half: 150, y: 0.42 }, { element: near!, half: 84, sails: { way: 44, speed: 2, start: 0 } }, { element: far!, half: 64, sails: { way: 90, speed: 3, start: 10 } }] })
}
