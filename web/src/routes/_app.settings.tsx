import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Suspense } from "react";
import css from "../settings/nav.module.css";
import { SettingsMenu } from "../settings/nav.tsx";

export const Route = createFileRoute("/_app/settings")({ component: SettingsFrame });

function SettingsFrame() {
  return <div className={css.frame}><SettingsMenu /><Suspense fallback={null}><Outlet /></Suspense></div>;
}
