/** Said twice each: Next changed their names, and its older versions read the first ones. */
type Frame = { file: string; methodName: string; lineNumber: number; column: number; line1: number; column1: number; arguments: string[] };
type Found = { status: string; value?: { originalStackFrame?: (Partial<Frame> & { ignored?: boolean }) | null } };

/** Next writes its folder here, and knows a file of the browser by its place in it. */
const onDisk = (address: string) => {
  const [, part] = /\/_next(\/static\/.+)/.exec(new URL(address).pathname) ?? [];
  const folder = process.env.__NEXT_DIST_DIR?.replaceAll("\\", "/").replace(/\/$/, "");
  return part && folder ? `file://${folder}${part}` : address;
};
const PLACE = /^(\s*at )(?:(.+?) \()?(https?:\/\/\S+?):(\d+):(\d+)\)?$/;

/**
 * While one writes an app, what the browser runs is files that Next made of others. It knows which file and line each was,
 * and says so to its own window of errors. In production the build sent its maps, and nothing of this is in the page.
 */
export async function asWritten(stack: string) {
  const lines = stack.split("\n");
  const asked = lines.flatMap((line, index) => {
    const [, , name = "", file, atLine, atColumn] = PLACE.exec(line) ?? [];
    if (!file) return [];
    const [lineNumber, column] = [Number(atLine), Number(atColumn)];
    return [{ index, frame: { file: onDisk(file), methodName: name || "<unknown>", lineNumber, column, line1: lineNumber, column1: column, arguments: [] } satisfies Frame }];
  });
  const answer = await fetch("/__nextjs_original-stack-frames", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ frames: asked.map(({ frame }) => frame), isServer: false, isEdgeServer: false, isAppDirectory: true }), signal: AbortSignal.timeout(2_000) });
  const found = (await answer.json()) as Found[];
  for (const [at, { index, frame }] of asked.entries()) {
    const { file, line1, lineNumber = line1, column1, column = column1, methodName = frame.methodName, ignored } = found[at]?.value?.originalStackFrame ?? {};
    if (file && lineNumber && !ignored) lines[index] = `    at ${methodName} (${file}:${lineNumber}:${column ?? 1})`;
  }
  return lines.join("\n");
}
