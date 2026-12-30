/**
 * When a call to somebody else failed: it answered 400 or more, or its step says so, as one that got no answer does. A 404
 * that the app takes for an answer went well. The SDK says it on the step, and its status stays what was answered.
 */
const SAID = "provider.answer";
const TAKEN = "ok";
/** Also of the steps that are no call: only a call says how its answer was taken. `from`: a page counts from 400 too, and a server from 500. */
export const refusedFrom = (from: number | string) => `(HttpStatus >= ${from} AND SpanAttributes['${SAID}'] != '${TAKEN}')`;
export const BAD_CALL = `(StatusCode = 'Error' OR ${refusedFrom(400)})`;
export const isTaken = (attributes: Readonly<Record<string, unknown>>) => attributes[SAID] === TAKEN;
export const isBadCall = ({ status, httpStatus, attrs }: { status: string; httpStatus: number; attrs: Readonly<Record<string, unknown>> }) => status === "Error" || (httpStatus >= 400 && !isTaken(attrs));
