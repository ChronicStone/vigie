import { all, whenSeen } from './lib/dom.ts'
import { startAgent } from './parts/agent.ts'
import { startConnect } from './parts/connect.ts'
import { startDay } from './parts/day.ts'
import { startEnd } from './parts/end.ts'
import { startHero } from './parts/hero.ts'
import { startPlaces } from './parts/places.ts'
import { startSlow } from './parts/slow.ts'
import { startTell } from './parts/tell.ts'
import { startTrace } from './parts/trace.ts'

// A drawing plays once, when it is in front of the reader. Without this script it is simply there: only `plays` hides it before.
document.documentElement.classList.add('plays')
for (const element of all('[data-see]')) whenSeen(element, () => element.classList.add('seen'), 0.35)
startHero()
startTell()
startDay()
startSlow()
startTrace()
startAgent()
startPlaces()
startConnect()
startEnd()
