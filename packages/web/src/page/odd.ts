let last = "";
/** For whoever wrote this page, where they look, and not again and again: what they have to change, and what goes wrong in what is ours. */
export function odd(what: unknown) {
  if (last !== (last = `${what}`)) console.warn("Vigie:", what);
}
