/** The server of Inngest, as it runs on the machine of whoever writes an app: one program, which `VIGIE_TEST_INNGEST` names. */
import { freePort } from "./command.ts";

export async function startInngest(url = `http://127.0.0.1:${freePort()}`) {
  const program = process.env.VIGIE_TEST_INNGEST;
  if (!program) throw new Error("VIGIE_TEST_INNGEST says nowhere the program of Inngest is. It is in github.com/inngest/inngest/releases.");
  const ports = ["--connect-gateway-port", "--connect-executor-grpc-port", "--connect-gateway-grpc-port"].flatMap((name) => [name, String(freePort())]);
  const server = Bun.spawn([program, "dev", "--no-discovery", "--no-poll", "--host", "127.0.0.1", "--port", new URL(url).port, "--retry-interval", "1", ...ports], {
    env: { HOME: process.env.HOME!, PATH: process.env.PATH!, DO_NOT_TRACK: "1", INNGEST_TELEMETRY_DISABLED: "1" },
    stdout: "ignore",
    stderr: "ignore",
  });
  for (let i = 0; i < 300 && !(await fetch(url).catch(() => undefined))?.ok; i++) await Bun.sleep(100);
  return {
    url,
    stop: () => server.kill(),
    /** The app says which functions it has. */
    async meet(app: string) {
      const answer = await fetch(`${app}/api/inngest`, { method: "PUT" });
      if (!answer.ok) throw new Error(`Inngest does not know ${app}: ${answer.status} ${await answer.text()}`);
    },
  };
}
