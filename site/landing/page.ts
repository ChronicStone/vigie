/** The whole page as HTML, made once at build time. It reads and links without any script. */
import { mark } from './lib/draw.ts'
import { GITHUB } from './lib/kit.ts'
import { agent } from './parts/agent.ts'
import { asked } from './parts/asked.ts'
import { connect } from './parts/connect.ts'
import { day, quayFiles } from './parts/day.ts'
import { end, foot } from './parts/end.ts'
import { hero } from './parts/hero.ts'
import { how } from './parts/how.ts'
import { places } from './parts/places.ts'
import { slow } from './parts/slow.ts'
import { split } from './parts/split.ts'
import { story } from './parts/story.ts'
import { tell } from './parts/tell.ts'
import { trace } from './parts/trace.ts'
import { lostFiles } from './world/lost.ts'

/** What the page asks for once somebody reads that far, and the picture of a page that is not there. */
export const files = (): Record<string, string> => ({ ...quayFiles(), ...lostFiles() })

export const page = async () => `<a class="skip b first" href="#story">Skip to order 7781</a>
<header class="top"><div class="wrap"><a class="logo" href="/">${mark()}Vigie</a><nav aria-label="Main navigation"><a class="near" href="/docs/start/introduction">Docs</a><a class="far" href="/docs/guides">Guides</a><a class="far" href="/docs/agents">Agents</a><a class="far" href="/docs/self-host">Self-host</a><a class="far" href="/docs/reference">Reference</a><a class="git" href="${GITHUB}">GitHub</a><a class="b first" href="/docs/start/quickstart">Quickstart</a></nav></div></header>
<main>${(await Promise.all([hero(), story(), day(), tell(), slow(), trace(), split(), agent(), places(), how(), connect(), asked(), end()])).join('\n')}</main>
${foot()}
<p class="sr" id="said" role="status"></p>`
