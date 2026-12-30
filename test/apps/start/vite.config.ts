import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { vigie } from "@vigiejs/web/vite";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tanstackStart(), nitro({ serverDir: "server", experimental: { tasks: true }, scheduledTasks: { "*/2 * * * * *": ["parcels:collect"] } }), viteReact(), vigie()] });
