import type { ErrorComponentProps } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { errorStatus, errorText } from "@web/lib/api.ts";
import { Block, Button, Kit, StateBand, useCopied } from "../kit/index.ts";
import { useLayer } from "../kit/kit.tsx";
import { useTheme } from "./theme.ts";

/** It reads each line of a stack, which no page that works needs. When it cannot come either, the words are enough. */
const Plain = ({ children }: { children: string }) => <pre>{children}</pre>;
const Stack = lazy(() => import("../kit/code.tsx").then((code) => ({ default: code.Stack }), () => ({ default: Plain })));

/** A new version took the files this tab still asks for. */
const LEFT = /dynamically imported module|importing a module script|module script failed|Unable to preload/i;

/** A page that throws stays a page that failed: the frame and every other place keep working. */
export function PageFailed({ error, reset }: ErrorComponentProps) {
  const theme = useTheme();
  // The frame itself can be what failed.
  const inside = useLayer() !== null;
  const page = <What error={error instanceof Error ? error : new Error(String(error))} reset={reset} />;
  return inside ? page : <Kit theme={theme}>{page}</Kit>;
}

function What({ error, reset }: { error: Error; reset: () => void }) {
  const [said, copy] = useCopied();
  if (LEFT.test(error.message)) return <StateBand kind="release" detail="This tab still runs the version before" action={<Button kind="primary" icon="retry" onClick={() => location.reload()}>Reload</Button>}>Vigie was updated</StateBand>;
  // The server refused, in words.
  if (/^\d{3}\|/.test(error.message) && errorStatus(error) < 500) return <StateBand kind={errorStatus(error) === 403 ? "lock" : "find"} detail={errorText(error)} action={<Button onClick={() => history.back()}>Back</Button>}>{errorStatus(error) === 404 ? "Not found" : "Not allowed"}</StateBand>;
  const told = `${error.name}: ${error.message}\n${(error.stack ?? "").split("\n").filter((line) => /^\s+at |@/.test(line)).join("\n")}`.trim();
  return (
    <Block kind="issue" tone="bad" title="This page failed" actions={<><Button kind="quiet" onClick={() => copy(`${location.pathname}\n${told}`)}>{said || "Copy"}</Button><Button icon="retry" onClick={reset}>Try again</Button></>}>
      <Suspense fallback={<Plain>{told}</Plain>}><Stack>{told}</Stack></Suspense>
    </Block>
  );
}
