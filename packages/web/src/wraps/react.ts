import { page } from "../page/here.ts";

type Info = { componentStack?: string };
type Told = (error: unknown, info: Info) => void;
type Options = { onUncaughtError?: Told; onCaughtError?: Told; onRecoverableError?: Told };
type Fiber = { stateNode?: { current?: { memoizedState?: { isDehydrated?: boolean } | null } } };
const DEV = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);

/** Of React in production, whose errors are numbers. */
export const DIFFERS = /#(418|423|425)\b|hydrat/i;

/** React keeps its own defaults: what nobody caught goes to the page, and the rest to the console. */
function listen(options: Options = {}): Options {
  const { onUncaughtError, onCaughtError, onRecoverableError } = options;
  const about = ({ componentStack }: Info) => ({ "component.stack": componentStack?.trim() });
  const told = (how: string, own: Told): Told => (error, info) => {
    page()?.broke(error, how, about(info));
    own(error, info);
  };
  return {
    ...options,
    // While one develops, React says more than an app can: which component, and what to do.
    ...((onUncaughtError || !DEV) && { onUncaughtError: told("uncaught", onUncaughtError ?? ((error) => reportError(error))) }),
    ...((onCaughtError || !DEV) && { onCaughtError: told("caught", onCaughtError ?? ((error) => console.error(error))) }),
    onRecoverableError(error, info) {
      if (DIFFERS.test(String((error as Error)?.message))) page()?.mismatch("", info.componentStack?.trim(), error as Error);
      else page()?.broke(error, "recovered", about(info));
      (onRecoverableError ?? reportError)(error, info);
    },
  };
}

/** React has no word for the end of a hydration: its first tree stops being one of the server. */
export function whenAlive(container: object, over: () => void) {
  const from = performance.now();
  const look = () => {
    const key = Object.keys(container).find((name) => name.startsWith("__reactContainer$"));
    const fiber = key && (container as Record<string, Fiber>)[key];
    if (fiber && !fiber.stateNode?.current?.memoizedState?.isDehydrated) return over();
    if (performance.now() - from < 10_000) requestAnimationFrame(look);
  };
  look();
}

export const createRoot =
  <Root>(real: (container: object, options?: Options) => Root) =>
  (container: object, options?: Options) =>
    real(container, listen(options));

export const hydrateRoot =
  <Root>(real: (container: object, children: unknown, options?: Options) => Root) =>
  (container: object, children: unknown, options?: Options) => {
    const over = page()?.hydrating();
    const root = real(container, children, listen(options));
    if (over) whenAlive(container, over);
    return root;
  };
