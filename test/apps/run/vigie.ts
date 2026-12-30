/** A real Vigie from this checkout, on ports, a folder and a database of its own. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort } from "../../integration/command.ts";

const root = join(import.meta.dir, "../../..");
const clickhouse = process.env.CLICKHOUSE_URL ?? "http://127.0.0.1:8123";

export async function startVigie() {
  const [port, ingest] = [freePort(), freePort()];
  const url = `http://127.0.0.1:${port}`;
  const folder = mkdtempSync(join(tmpdir(), "vigie-apps-"));
  const database = `vigie_apps_${process.pid}`;
  const env = {
    ...process.env,
    VIGIE_MODE: "local",
    VIGIE_UPTIME: "off",
    VIGIE_HOST: "127.0.0.1",
    VIGIE_UI_PORT: String(port),
    VIGIE_INGEST_PORT: String(ingest),
    VIGIE_PUBLIC_URL: url,
    VIGIE_DATA_DIR: join(folder, "data"),
    VIGIE_DEFINITIONS: join(folder, "none"),
    CLICKHOUSE_URL: clickhouse,
    CLICKHOUSE_DATABASE: database,
  };
  const server = Bun.spawn(["bun", "--no-env-file", "server/index.ts"], { cwd: root, env, stdout: Bun.file(join(folder, "log")), stderr: Bun.file(join(folder, "log")) });
  const isUp = () => fetch(`${url}/health`).then((answer) => answer.ok, () => false);
  for (let i = 0; !(await isUp()); i++) {
    if (i > 200) throw new Error(`Vigie did not start:\n${await Bun.file(join(folder, "log")).text()}`);
    await Bun.sleep(100);
  }

  /** What an agent reads, and what the screens are made of. */
  async function ask<T>(tool: string, given: object): Promise<T> {
    const answer = await fetch(`${url}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: given } }),
    });
    const { result } = (await answer.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    const [{ text }] = result.content as [{ text: string }];
    if (result.isError) throw new Error(`${tool} ${JSON.stringify(given)}: ${text}`);
    return JSON.parse(text) as T;
  }

  return {
    url,
    ask,
    async stop() {
      server.kill();
      await server.exited;
      const headers = { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" };
      await fetch(clickhouse, { method: "POST", headers, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
export type Vigie = Awaited<ReturnType<typeof startVigie>>;
