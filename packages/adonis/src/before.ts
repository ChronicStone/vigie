import { runWithEvent } from './execution.js'
import { runJob, type RunInfo, type RunOutcome } from './tasks.js'

// What version 1 called them. An app that has them keeps working.
/** @deprecated Use `runJob`. */
export const task = runJob
/** @deprecated Use `runWithEvent`. */
export const runWithWideEvent = runWithEvent
/** @deprecated Use `RunInfo`. */
export type TaskInfo = RunInfo
/** @deprecated Use `RunOutcome`. */
export type TaskOutcome = RunOutcome
