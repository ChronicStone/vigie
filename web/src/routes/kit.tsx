import { createFileRoute, notFound } from "@tanstack/react-router";
import { lazy } from "react";

/** Every piece of the V2 kit in every state. Development only: the import disappears from a build. */
const KitPage = import.meta.env.DEV ? lazy(() => import("@web/kit/page/page.tsx")) : () => null;

export const Route = createFileRoute("/kit")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound();
  },
  component: KitPage,
});
