/** On a server, what is sent to Vigie is hidden from Sentry as well: it does not read what OpenTelemetry says, even when it brings one. */
import { unseen as fromOpenTelemetry } from "./quietly.ts";

type Sentry = { suppressTracing?<T>(run: () => T): T; withScope?<T>(run: (scope: { setSDKProcessingMetadata(held: object): void }) => T): T };
type Known = { __SENTRY__?: { version?: string } & Record<string, { acs?: Sentry } | undefined> };
/** What Sentry does itself for what it sends, by the names of its version 11. */
function fromSentry<T>(run: () => T): T {
  const { __SENTRY__: all } = globalThis as unknown as Known;
  const its = all?.[all.version ?? ""]?.acs;
  if (its?.suppressTracing) return its.suppressTracing(run);
  if (!its?.withScope) return run();
  return its.withScope((scope) => (scope.setSDKProcessingMetadata({ __SENTRY_SUPPRESS_TRACING__: true }), run()));
}
export const unseen = <T>(run: () => T): T => fromOpenTelemetry(() => fromSentry(run));
