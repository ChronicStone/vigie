import { saysAsBefore } from '../../../test/fixtures/events.ts'
import before from './fixtures/events.json'

saysAsBefore(new URL('fixtures/wire/main.js', import.meta.url).pathname, before as never)
