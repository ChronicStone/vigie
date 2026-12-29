import { createFileRoute } from "@tanstack/react-router";
import { NoPage } from "../shell/no-page.tsx";

export const Route = createFileRoute("/_app/$")({ component: NoPage });
