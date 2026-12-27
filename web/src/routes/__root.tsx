import { QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, HeadContent, Outlet, retainSearchParams, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import "@web/kit/tokens.css";
import "@web/shell/base.css";
import { queryClient } from "@web/lib/api.ts";
import { rootSearch } from "@web/lib/scope.ts";
import { BEFORE_PAINT } from "@web/shell/theme.ts";

export const Route = createRootRoute({
  validateSearch: rootSearch,
  search: { middlewares: [retainSearchParams(["project", "env", "range", "from", "to", "svc", "live"])] },
  head: () => ({
    meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { name: "theme-color", content: "#0A0A0A" }, { title: "Vigie" }],
    links: [{ rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
  }),
  shellComponent: Document,
  component: Root,
});

function Document({ children }: { children: ReactNode }) {
  // The theme is written on <html> before React arrives.
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        {/* Not in `head`: the router would write it again in the browser, without the nonce the server put on it, and the browser refuses that. */}
        <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />
      </head>
      <body>
        <div id="root">{children}</div>
        <Scripts />
      </body>
    </html>
  );
}

function Root() {
  return <QueryClientProvider client={queryClient}><Outlet /></QueryClientProvider>;
}
