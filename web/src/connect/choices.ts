/** How an app is connected, as the address of the page says it. */
export const WAYS = [
  { value: "agent", label: "Coding agent" },
  { value: "web", label: "Website" },
  { value: "nest", label: "NestJS" },
  { value: "adonis", label: "AdonisJS" },
  { value: "node", label: "Node.js" },
  { value: "otel", label: "OpenTelemetry" },
] as const;
export type Way = (typeof WAYS)[number]["value"];

/** What builds a website: each has its own file, and one line in it. */
export const BUILDS = [
  { value: "vite", label: "Vite" },
  { value: "nuxt", label: "Nuxt" },
  { value: "next", label: "Next.js" },
] as const;
export type Build = (typeof BUILDS)[number]["value"];
