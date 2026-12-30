/** An app with an outbox, whose tables are in memory: a job throws, and so does what the app hangs on its end. Run by said.test.ts, and by one-problem.test.ts with a real Vigie. */
import { start } from '@vigiejs/adonis/start'

await start(() => import('./config.js'))
await import('./app.js')
