import type { Lang } from "../kit/highlighter.ts";
import type { Kind } from "../kit/index.ts";
import { forBuild } from "../lib/site-key.ts";
import type { Build, Way } from "./choices.ts";

/** Where this Vigie takes telemetry, and the key that was made for the app, if one was. */
export interface Where { local: boolean; url: string; otlp: string; environment: string; name: string; secret: string | null }
export interface Step { kind: Kind; title: string; lang: Lang | "text"; text: string; meta?: string; /** It differs with what builds the site. */ builds?: true }

/** What a line of its own says about a request or a job. Without one, Vigie reads what the spans know. */
const REQUEST = ["method", "path", "route.pattern", "status"];
const JOB = ["task.kind", "task.id", "task.attempt"];
const BOTH = ["durationMs", "outcome (succeeded or failed)", "error.name", "error.message", "error.stack"];

const keyOf = ({ secret }: Where) => secret ?? "<your key>";
/** The names OpenTelemetry gives to where and how, in any language. */
export const variables = (where: Where) => [
  `OTEL_SERVICE_NAME=${where.name}`,
  `OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=${where.environment}`,
  "OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf",
  `OTEL_EXPORTER_OTLP_ENDPOINT=${where.otlp}`,
  ...(where.local ? [] : [`OTEL_EXPORTER_OTLP_HEADERS="authorization=${keyOf(where)}"`]),
];

/** With a key in hand it asks nothing. Without one, the installer opens this page for someone to allow the app. */
const answers = ({ local, url, secret }: Where) => (local ? "" : ` --url=${url}${secret ? ` --key=${secret}` : ""}`);
const asks = ({ local, secret }: Where) => (local || secret ? undefined : "asks for its key here");

/** The one line of each, in the file that is its own. */
const LINES: Record<Build, { file: string; text: string }> = {
  vite: { file: "vite.config.ts", text: "import { vigie } from '@vigiejs/web/vite'\n\nexport default defineConfig({\n  plugins: [react(), vigie()], // after the one of your framework\n})" },
  nuxt: { file: "nuxt.config.ts", text: "export default defineNuxtConfig({\n  modules: ['@vigiejs/web/nuxt'],\n})" },
  next: { file: "next.config.ts", text: "import { withVigie } from '@vigiejs/web/next'\n\nexport default withVigie({ /* your config */ })" },
};

/** What to do in the app, one block each, in order. Every command is one the packages have. */
export function stepsOf(way: Way, where: Where, build: Build = "vite"): Step[] {
  switch (way) {
    case "agent":
      return [
        {
          kind: "agent", title: "Give this to your agent", lang: "brief",
          text: [
            `Connect this app to Vigie, at ${where.url}.`,
            "",
            "If it has a website, run: npm install @vigiejs/web",
            "Vite, whatever the framework: add vigie() from '@vigiejs/web/vite' to the plugins of vite.config, last.",
            "Nuxt: add '@vigiejs/web/nuxt' to the modules of nuxt.config.",
            "Next.js: export withVigie(config) from next.config, with withVigie from '@vigiejs/web/next'.",
            ...(where.local ? [] : [`Set these where it is built. The key is made at ${where.url}/services/connect?way=web, for the addresses of the site:`, forBuild(where.url, "<browser key>")]),
            "More: https://vigie.chronicstone.dev/docs/start/frontend",
            "",
            "Then its server.",
            `With NestJS, run: npx @vigiejs/nestjs init${answers({ ...where, secret: null })}`,
            `With AdonisJS, run: node ace add @vigiejs/adonis${answers({ ...where, secret: null })}`,
            `With Hono, Elysia, Express, Fastify, or any other server on Node.js or Bun, run: npx @vigiejs/cli init${answers({ ...where, secret: null })}`,
            "",
            `With FastAPI, Flask or Django in Python, no code is needed: https://vigie.chronicstone.dev/docs/start/opentelemetry#python`,
            "With anything else, send OpenTelemetry. The code is on one of these pages:",
            `Next.js: https://vigie.chronicstone.dev/docs/start/nextjs`,
            `Others: https://vigie.chronicstone.dev/docs/start/opentelemetry#other-languages`,
            "Set these where the app runs, with the name of this app:",
            ...variables({ ...where, secret: where.local ? null : "$VIGIE_KEY" }),
            ...(where.local ? [] : ["VIGIE_KEY is a secret: read it from the environment, never print it."]),
            "",
            "Where the page has code, each request sends one log record, inside its trace. Each try of a job always does:",
            `Request: ${REQUEST.join(", ")}`,
            `Job: ${JOB.join(", ")}`,
            `Both: ${BOTH.join(", ")}`,
            "",
            "Then start the app, call a route that works and one that fails, and look for both in Vigie.",
          ].join("\n"),
        },
        { kind: "run", title: "Let it read Vigie too", lang: "bash", text: `claude mcp add --transport http vigie ${where.url}/mcp` },
      ];
    case "web":
      return [
        { kind: "run", title: "Install", lang: "bash", text: "npm install @vigiejs/web" },
        { kind: "file", title: `Add to ${LINES[build].file}`, lang: "ts", text: LINES[build].text, builds: true },
      ];
    case "nest":
      return [
        { kind: "run", title: "Install", lang: "bash", text: `npx @vigiejs/nestjs init${answers(where)}`, meta: asks(where) },
        { kind: "file", title: "Changed in src/main.ts", lang: "ts", text: "import '@vigiejs/nestjs/register' // first, before Nest loads" },
        { kind: "file", title: "Changed in src/app.module.ts", lang: "ts", text: "import { VigieModule } from '@vigiejs/nestjs'\n\n@Module({ imports: [VigieModule.forRoot()] })\nexport class AppModule {}" },
        { kind: "run", title: "Start", lang: "bash", text: "npm run start:dev" },
      ];
    case "adonis":
      return [
        { kind: "run", title: "Install", lang: "bash", text: `node ace add @vigiejs/adonis${answers(where)}`, meta: asks(where) },
        { kind: "file", title: "Changed in adonisrc.ts", lang: "ts", text: "providers: [\n  () => import('@vigiejs/adonis/vigie_provider'),\n]" },
        { kind: "file", title: "Changed in start/kernel.ts", lang: "ts", text: "server.use([\n  () => import('@vigiejs/adonis/vigie_middleware'),\n])" },
        { kind: "run", title: "Start", lang: "bash", text: "node ace serve --hmr" },
      ];
    case "node":
      return [
        { kind: "run", title: "Install", lang: "bash", text: `npx @vigiejs/cli init${answers(where)}`, meta: asks(where) },
        { kind: "file", title: "Changed in package.json", lang: "json", text: '"scripts": {\n  "start": "node --import @vigiejs/sdk/register server.js"\n}' },
        { kind: "run", title: "Start", lang: "bash", text: "npm start" },
      ];
    case "otel":
      return [
        { kind: "file", title: "Set in its environment", lang: "env", text: variables(where).join("\n") },
        { kind: "run", title: "In Python, start with it", lang: "bash", text: "pip install opentelemetry-distro opentelemetry-exporter-otlp-proto-http\nopentelemetry-bootstrap -a install\nopentelemetry-instrument uvicorn main:app" },
        { kind: "file", title: "Jobs, one log record per try", lang: "text", text: [...JOB, ...BOTH].join("\n") },
      ];
  }
}
