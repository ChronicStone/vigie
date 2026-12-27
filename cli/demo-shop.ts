import { join, resolve } from "node:path";
import { answering, CALL_PATH, SIGNATURE } from "../sdk/app.ts";
import * as sdk from "../sdk/index.ts";
import { demoApplied, demoAppliedHere } from "./commands/definitions.ts";

/**
 * The made-up shop that explains the demo data: its definitions, applied like those of any app, and the app itself, which
 * Vigie asks for the name of an order. The executable carries both folders as files, and code only loads from disk.
 */
const root = resolve(import.meta.dir, "..");
const FOLDERS = ["definitions", "demo/shop/vigie"];

/** Where these files can be read: as they are in a checkout, copied to `disk` from the executable. */
export async function demoFiles(disk: () => string): Promise<{ /** What has no form in an app's own code yet. */ server: string; shop: string }> {
  const at = Bun.isStandaloneExecutable ? join(disk(), "demo") : root;
  if (at !== root) for (const folder of FOLDERS) for (const file of new Bun.Glob("**/*.ts").scanSync({ cwd: join(root, folder) })) await Bun.write(join(at, folder, file), Bun.file(join(root, folder, file)));
  return { server: join(at, "definitions"), shop: join(at, "demo/shop/vigie") };
}

/** Applies them to a Vigie that has none, and gives the key of what the shop answers. Undefined for one that is somebody's own. */
export const applyShop = (folder: string, url: string, seeding: boolean) => demoApplied(folder, { url }, seeding);

/** The same for the Vigie of this folder, which nobody has to reach. */
export const applyShopHere = demoAppliedHere;

type Also = (request: Request) => Promise<Response | undefined>;
/** The shop, as Vigie sees it: it answers what its definitions say, and nothing else. `also`: what else its app answers. */
export function answerAsShop(folder: string, key: string, also?: Also) {
  // No package is installed beside the copied files.
  Bun.plugin({ name: "vigie-demo", setup: (build) => void build.module("@vigiejs/sdk", () => ({ exports: { ...sdk }, loader: "object" })) });
  const answer = answering({ key, environment: "development", definitions: () => import(join(folder, "shop.ts")) });
  return Bun.serve({
    port: Number(process.env.VIGIE_SHOP_PORT ?? 5399),
    hostname: "127.0.0.1",
    async fetch(request) {
      const other = await also?.(request);
      if (other) return other;
      if (request.method !== "POST" || new URL(request.url).pathname !== CALL_PATH) return new Response("Not found", { status: 404 });
      const { status, body } = await answer(await request.text(), request.headers.get(SIGNATURE));
      return Response.json(body, { status });
    },
  });
}
