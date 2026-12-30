/** A real Adonis app, whole and small, with the libraries it uses. Run by started.test.ts under Node, under Bun and as one compiled file. */
import { start } from '@vigiejs/adonis/start'

await start(() => import('./config.ts'))
const { run } = await import('./app.ts')
await run(process.argv.slice(2))
