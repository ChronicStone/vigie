import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";

/** Where V1 kept one of them. Its links are in chats and in tickets. */
export const Route = createFileRoute("/_app/flows/$id/instance")({
  validateSearch: z.object({ key: z.string().catch("") }),
  beforeLoad: ({ params: { id }, search: { key, ...search } }) => {
    throw key ? redirect({ to: "/flows/$id/$key", params: { id, key }, search, replace: true }) : redirect({ to: "/flows/$id", params: { id }, search, replace: true });
  },
});
