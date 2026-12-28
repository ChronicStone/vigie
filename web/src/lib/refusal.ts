/**
 * Asks a server function. What the functions write is read by the library. JSON nobody marked as theirs is a refusal from before them: of our own server, or of a proxy on the way.
 * The library would hand it over as an answer, and the page would read figures in it. Here it is an error, with its status in front like all of ours.
 */
export async function asking(...asked: Parameters<typeof fetch>): Promise<Response> {
  const answer = await fetch(...asked);
  if (answer.ok || answer.headers.has("x-tss-serialized") || !answer.headers.get("content-type")?.includes("json")) return answer;
  const said = (await answer.json().catch(() => null)) as { error?: unknown } | null;
  throw new Error(`${answer.status}|${typeof said?.error === "string" ? said.error : "Vigie does not answer"}`);
}
