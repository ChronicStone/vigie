/** The whole page as HTML, made once at build time. It reads and links without any script. */
import { mark } from './lib/draw.ts'
import { GITHUB } from './lib/kit.ts'
import { agent } from './parts/agent.ts'
import { asked } from './parts/asked.ts'
import { connect } from './parts/connect.ts'
import { day, quayFiles } from './parts/day.ts'
import { end } from './parts/end.ts'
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
export const files = (): Record<string, string> => { const { missing, ...drawings } = quayFiles(); return missing && { ...drawings, ...lostFiles() } }

export const page = async () => `<a class="skip b first" href="#story">Skip the picture</a>
<header class="top"><div class="wrap"><a class="logo" href="/">${mark()}Vigie</a><nav aria-label="Main"><a class="far" href="#sees">What it sees</a><a class="far" href="#how">How it works</a><a class="far" href="#agents">Agents</a><a href="/docs">Docs</a><a class="git" href="${GITHUB}">GitHub</a><a class="b first" href="/docs">Get started</a></nav></div></header>
<main>${(await Promise.all([hero(), story(), tell(), day(), slow(), trace(), split(), agent(), places(), how(), connect(), asked(), end()])).join('\n')}</main>
<p class="sr" id="said" role="status"></p>`
