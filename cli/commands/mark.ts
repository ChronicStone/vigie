import { spawn } from "node:child_process";
import { tell, type Vigie } from "./ask.ts";
import { fromCi } from "./ci.ts";

export type Mark = { title: string; kind?: string; env?: string; service?: string; detail?: string; link?: string; at?: string; until?: string };

/** What the marker says, with what the CI knows. */
export function markerOf({ title, link, env, ...rest }: Mark, ci = fromCi(process.env)) {
  const { url, ...known } = ci ?? {};
  return { title, ...rest, environment: env, url: link ?? url, ...known };
}

/** With a command, the marker lasts as long as it runs, and this gives its exit code. Vigie being away never stops the command. */
export async function mark(vigie: Vigie, wanted: Mark, command: readonly string[] = []): Promise<{ id: string | null; code: number }> {
  const add = () => tell<{ id: string }>(vigie, "/api/markers", markerOf(wanted));
  if (!command.length) return { id: (await add()).id, code: 0 };
  const late = (error: unknown) => {
    console.error(`${error instanceof Error ? error.message : error}\nThe command runs without its marker.`);
    return null;
  };
  const added = await add().catch(late);
  const code = await new Promise<number>((done) => {
    const child = spawn(command[0]!, command.slice(1), { stdio: "inherit" });
    child.on("error", (error) => {
      console.error(error.message);
      done(127);
    });
    child.on("exit", (status, signal) => done(status ?? (signal ? 1 : 0)));
  });
  if (added) await tell(vigie, "/api/markers/end", { id: added.id }).catch((error: unknown) => console.error(error instanceof Error ? error.message : error));
  return { id: added?.id ?? null, code };
}
