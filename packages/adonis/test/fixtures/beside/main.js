/** An app of 2.3 that sends its traces to somebody else, by its own `config/otel.js`. Run by beside.test.ts. */
import { init } from '@adonisjs/otel/init'

await init(import.meta.dirname)
await import('./app.js')
