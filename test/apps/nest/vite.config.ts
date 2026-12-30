import { vigie } from "@vigiejs/web/vite";
import { defineConfig } from "vite";

export default defineConfig({ root: "page", build: { outDir: "../public" }, plugins: [vigie()] });
