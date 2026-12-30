/** An Adonis app that writes with its own logger, and with a second one of its config. Run by lines.test.ts under Node, under Bun and as one compiled file. */
import { start } from '@vigiejs/adonis/start'

await start(() => import('./config.ts'))
await import('./app.ts')
