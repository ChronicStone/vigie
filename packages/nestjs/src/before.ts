import { runWithEvent } from './execution.js'
import { retryRun, runJob, skipRun, VigieJob, type RunInfo, type RunOutcome } from './tasks.js'

// What version 1 called them. An app that has them keeps working.
/** @deprecated Use `runJob`. */
export const task = runJob
/** @deprecated Use `@VigieJob`. */
export const VigieTask = VigieJob
/** @deprecated Use `skipRun`. */
export const skipTask = skipRun
/** @deprecated Use `retryRun`. */
export const retryTask = retryRun
/** @deprecated Use `runWithEvent`. */
export const runWithWideEvent = runWithEvent
/** @deprecated Use `RunInfo`. */
export type TaskInfo = RunInfo
/** @deprecated Use `RunOutcome`. */
export type TaskOutcome = RunOutcome
