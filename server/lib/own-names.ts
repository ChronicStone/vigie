/**
 * A table of names that has only what is put in it. An app names its fields as it likes, and in a plain object
 * `constructor` and `toString` are there before anyone sends them: one event with a field of that name broke the page of
 * all events of its kind. Everything that is looked up by a name from outside is one of these, or a Map.
 */
export const ownNames = <T>(of: Record<string, T> = {}): Record<string, T> => Object.setPrototypeOf(of, null) as Record<string, T>;
