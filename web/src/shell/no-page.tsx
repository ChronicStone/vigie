import { Button, Empty } from "../kit/index.ts";
import { PageName } from "./bar.tsx";
import { Night } from "./night.tsx";

/** An address nothing answers to, inside the frame: every place is still one click away. */
export const NoPage = () => (
  <>
    <PageName>Not found</PageName>
    <div><Empty action={<Button icon="search" onClick={() => window.dispatchEvent(new Event("vigie:palette"))}>Find anything</Button>}>There is no page at this address</Empty></div>
    <Night />
  </>
);
