import { page } from "../page/here.ts";

type Props = Record<string, unknown>;

/** Its props are read when they are needed, so they are kept as they are. */
export const withProp = <Of extends object>(props: Of, name: string, value: unknown): Of => Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(props), [name]: { value, enumerable: true, configurable: true } }) as Of;

export const hydrate =
  (real: (...args: unknown[]) => unknown) =>
  (...args: unknown[]) => {
    const over = page()?.hydrating();
    try {
      return real(...args);
    } finally {
      over?.();
    }
  };

/** Solid gives what was thrown to the fallback, and says nothing of it to anyone else. */
export const boundary = (real: (props: Props) => unknown) => (props: Props) =>
  real(
    withProp(props, "fallback", (error: unknown, reset: () => void) => {
      page()?.broke(error, "caught");
      const own = props.fallback;
      return typeof own === "function" && own.length ? (own as (error: unknown, reset: () => void) => unknown)(error, reset) : own;
    }),
  );
