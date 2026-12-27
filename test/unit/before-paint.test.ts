import { expect, test } from "bun:test";
import { BEFORE_PAINT } from "../../web/src/shell/theme.ts";

test("the page tells Zod, before it loads, never to write code", async () => {
  const said = BEFORE_PAINT.slice(0, BEFORE_PAINT.indexOf("try{"));
  const run = Bun.spawn(["bun", "-e", `${said} const wrote = []; const F = globalThis.Function; globalThis.Function = new Proxy(F, { construct: (at, words) => { wrote.push(words); return new at(...words); } }); const { z } = await import("zod"); z.object({ a: z.string() }).parse({ a: "b" }); console.log(z.config().jitless, wrote.length);`], { cwd: import.meta.dir });
  expect((await new Response(run.stdout).text()).trim()).toBe("true 0");
});
