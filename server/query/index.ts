/** The one way telemetry is asked about: dashboards, monitors, page addresses, the API and agents all come through here. */
export { answer } from "./answer.ts";
export { type Alias, type Bounds } from "./bounds.ts";
export { watch, type Judged, type Verdict } from "./judge.ts";
export { problemOf } from "./prepare.ts";
export { ReadError, type Reader } from "./read.ts";
export { review } from "./review.ts";
