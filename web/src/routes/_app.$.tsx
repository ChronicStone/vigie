import { createFileRoute } from "@tanstack/react-router";
import { Button, Empty } from "@web/kit/index.ts";
import { PageName } from "@web/shell/bar.tsx";
import { Night } from "@web/shell/night.tsx";

/** An address nothing answers to, inside the frame: every place is still one click away. */
export const Route = createFileRoute("/_app/$")({
  
  component: () => (
    <>
      <PageName>Not found</PageName>
      <div><Empty action={<Button icon="search" onClick={() => window.dispatchEvent(new Event("vigie:palette"))}>Find anything</Button>}>There is no page at this address</Empty></div>
      <Night />
    </>
  ),
});
