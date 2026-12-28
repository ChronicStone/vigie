import { notConnected, useScope } from "@web/lib/scope.ts";
import { ButtonLink, CopyLine } from "../kit/index.ts";
import { Go } from "./go.tsx";
import { Night } from "./night.tsx";

/** No app has ever sent anything: the one line that connects one, and the way to the others. */
export default function FirstDay() {
  const { env } = useScope();
  return (
    <Night>
      <h2>{notConnected("app", env)}</h2>
      <CopyLine lang="bash">{`npx @vigiejs/cli init --url=${location.origin}`}</CopyLine>
      <ButtonLink kind="quiet" render={<Go to="/services/connect" />}>Connect another way</ButtonLink>
    </Night>
  );
}
