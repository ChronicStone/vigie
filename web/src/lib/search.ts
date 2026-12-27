/**
 * What an address may say, read before its page is loaded. The same words as zod, for the few kinds an address holds:
 * every page needs this, so it is part of the first thing a visitor waits for, and the whole of zod was 25 kB of it.
 */
type Read<T> = (value: unknown) => T;
type Shape = Record<string, Kind<unknown, unknown>>;
type Flat<T> = { [K in keyof T]: T[K] };
type Given<S extends Shape> = Flat<{ [K in keyof S as undefined extends Said<S[K]> ? never : K]: Said<S[K]> } & { [K in keyof S as undefined extends Said<S[K]> ? K : never]?: Said<S[K]> }>;
type Said<K> = K extends Kind<infer T, infer _> ? T : never;

/** `In` is what a link writes, `T` what the page reads: they differ after `transform`. */
class Kind<T, In = T> {
  declare readonly "~standard": { readonly version: 1; readonly vendor: "vigie"; readonly validate: (value: unknown) => { readonly value: T }; readonly types?: { readonly input: In; readonly output: T } };
  readonly parse: Read<T>;

  constructor(read: Read<T>) {
    this.parse = read;
    this["~standard"] = { version: 1, vendor: "vigie", validate: (value) => ({ value: read(value) }) };
  }
  optional() {
    return new Kind<T | undefined, In | undefined>((value) => (value === undefined ? undefined : this.parse(value)));
  }
  /** What is said instead of what cannot be read. An address typed by hand opens the page all the same. */
  catch(instead: T) {
    return new Kind<T, In>((value) => {
      try {
        return this.parse(value);
      } catch {
        return instead;
      }
    });
  }
  transform<U>(change: (value: T) => U) {
    return new Kind<U, In>((value) => change(this.parse(value)));
  }
  protected only(holds: (value: T) => boolean): Read<T> {
    return (value) => {
      const read = this.parse(value);
      return holds(read) ? read : refused();
    };
  }
}

class Text extends Kind<string> {
  max(most: number) { return new Text(this.only(({ length }) => length <= most)); }
  regex(shape: RegExp) { return new Text(this.only((text) => shape.test(text))); }
}

class Figure extends Kind<number> {
  int() { return new Figure(this.only(Number.isSafeInteger)); }
  positive() { return new Figure(this.only((figure) => figure > 0)); }
  min(least: number) { return new Figure(this.only((figure) => figure >= least)); }
  max(most: number) { return new Figure(this.only((figure) => figure <= most)); }
}

class Fields<S extends Shape> extends Kind<Given<S>> {
  readonly shape: S;
  constructor(shape: S) {
    super((value) => {
      if (!isObject(value)) return refused();
      const read: Record<string, unknown> = {};
      for (const [name, kind] of Object.entries(shape)) {
        const said = kind.parse(value[name]);
        if (said !== undefined || name in value) read[name] = said;
      }
      return read as Given<S>;
    });
    this.shape = shape;
  }
  extend<M extends Shape>(more: M) { return new Fields<Flat<Omit<S, keyof M> & M>>({ ...this.shape, ...more } as Flat<Omit<S, keyof M> & M>); }
}

function refused(): never {
  throw new TypeError("The address does not say this in a way we read");
}
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isFigure = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = () => new Text((value) => (typeof value === "string" ? value : refused()));
const figure = () => new Figure((value) => (isFigure(value) ? value : refused()));
const oneOf = <const T extends string | number | boolean>(words: readonly T[]) => new Kind<T>((value) => (words.includes(value as T) ? (value as T) : refused()));

export const z = {
  string: text,
  number: figure,
  boolean: () => oneOf([true, false]) as Kind<boolean>,
  enum: <const T extends string>(words: readonly T[]) => oneOf(words),
  literal: <const T extends string | number | boolean>(word: T) => oneOf([word]),
  object: <S extends Shape>(shape: S) => new Fields(shape),
  array: <T>(kind: Kind<T>) => new Kind<T[]>((value) => (Array.isArray(value) ? value.map((one) => kind.parse(one)) : refused())),
  record: <T>(_: Kind<string>, kind: Kind<T>) => new Kind<Record<string, T>>((value) => (isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, kind.parse(one)])) : refused())),
  union: <A, IA, B, IB>([one, other]: readonly [Kind<A, IA>, Kind<B, IB>]) => new Kind<A | B, IA | IB>((value) => {
    try {
      return one.parse(value);
    } catch {
      return other.parse(value);
    }
  }),
  custom: <T>(holds: (value: unknown) => boolean) => new Kind<T>((value) => (holds(value) ? (value as T) : refused())),
  coerce: {
    string: () => new Text(String),
    number: () => new Figure((value) => (isFigure(Number(value)) ? Number(value) : refused())),
  },
};
export declare namespace z {
  export type infer<K> = Said<K>;
  export type output<K> = Said<K>;
}
