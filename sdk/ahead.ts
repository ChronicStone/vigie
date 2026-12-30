/** Where the next one is, from there on. It is looked for once, so a long text is read once. `what` is one with a `g`, of this caller alone. */
export function ahead(text: string, what: RegExp) {
  let at = -1;
  return (from: number) => {
    if (at < from) {
      what.lastIndex = from;
      at = what.exec(text)?.index ?? text.length;
    }
    return at;
  };
}
