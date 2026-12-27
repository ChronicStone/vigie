import { one } from './lib/dom.ts'
import { startAgent } from './parts/agent.ts'
import { startCode } from './parts/code.ts'
import { startPath } from './parts/path.ts'
import { startServer } from './parts/server.ts'
import { startSlow } from './parts/slow.ts'
import { startConnect } from './parts/start.ts'
import { startStuck } from './parts/stuck.ts'
import { startWeb } from './parts/web.ts'
import { startScene } from './scene/scene.ts'

// The docs keep the same choice under the same name.
one('#theme').addEventListener('click', () => {
  const root = document.documentElement, next = root.classList.contains('light') ? 'dark' : 'light'
  root.classList.replace(next === 'dark' ? 'light' : 'dark', next)
  try {
    localStorage.setItem('nuxt-color-mode', next)
  } catch {
    // Kept for this page only.
  }
})
startScene()
startStuck()
startPath()
startSlow()
startWeb()
startCode()
startAgent()
startServer()
startConnect()
