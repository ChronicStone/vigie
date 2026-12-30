/** The app brings its own logger, or none, and Vigie has the same of it. */
import { hasAllOf } from '../../../test/fixtures/ways-said.ts'

hasAllOf(new URL('./fixtures/ways/main.mjs', import.meta.url).pathname)
