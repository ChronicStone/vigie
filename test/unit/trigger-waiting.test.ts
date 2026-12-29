import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Waiting } from "../../web/src/triggers/waiting.tsx";

type Asks = NonNullable<ComponentProps<typeof Waiting>["one"]>;
const askOf = (id: string, says: string): Asks => ({ id, says, kind: "", why: "It can run again", by: "T3 Code", about: null, after: null, expires: Date.now() + 5 * 3_600_000 }) as unknown as Asks;

test("each change an agent asks for is allowed or refused where it is listed, and one button is white", async () => {
  const [one, ...others] = [askOf("a", "Requeue order_1"), askOf("b", "Requeue order_2"), askOf("c", "Close 3 issues")];
  const router = createRouter({ routeTree: createRootRoute({ component: () => createElement(Waiting, { one, others }) }), history: createMemoryHistory({ initialEntries: ["/"] }) });
  await router.load();
  const page = renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(RouterProvider, { router } as never)));
  const buttons = (word: string) => page.match(new RegExp(`<button[^>]*>(?:<[^>]+>)*${word}`, "g")) ?? [];
  expect([buttons("Allow").length, buttons("Refuse").length]).toEqual([3, 3]);
  expect(page.match(/data-kind="primary"/g)).toHaveLength(1);
  // Read out, each says of which it is.
  for (const says of ["Requeue order_2", "Close 3 issues"]) for (const word of ["Allow", "Refuse"]) expect(page).toContain(`aria-label="${word}: ${says}"`);
  for (const id of ["b", "c"]) expect(page).toContain(`href="/approvals/${id}"`);
});
