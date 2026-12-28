import { useRender } from "@base-ui/react/use-render";
import type { ReactElement } from "react";
import { useLong } from "./answer.ts";
import { Hole } from "./arrive.tsx";
import { Read } from "./ident.tsx";
import { asOf } from "./names.ts";
import type { Kind } from "./pixel.tsx";
import css from "./crumbs.module.css";

export interface Crumb { label: string; /** The router's link. */ render: ReactElement }

/** Where you are: the page's title, and the way up to what it belongs to. */
export function Crumbs({ up = [], within, place, kind, named, coming, children }: { up?: readonly Crumb[]; /** The place this list is one of. Where the pages of the place are tabs beside it, this alone is said. */ within?: Crumb; /** Said in its stead where the places have their names beside it, and one of them is lit. */ place?: string; /** The page says its name itself and it is on the screen: a phone says here where back leads instead. */ named?: boolean; /** What it is, when its name alone does not say how to read it: a query, a release. */ kind?: Kind; /** Its name is not known yet. */ coming?: boolean; /** Left out when the page draws its name itself, right after. */ children?: string }) {
  const isLong = useLong();
  return (
    <nav className={css.crumbs} data-named={named || undefined} aria-label="Where you are">
      {within && <span className={css.within}><Up {...within} /></span>}
      {up.map((crumb) => <Up key={crumb.label} {...crumb} />)}
      {(coming || children !== undefined) && <h1 key={children} className={css.here} title={children}>{place && <span className={css.place}>{place}</span>}<span>{children === undefined ? <Hole w={96} /> : <Read as={asOf(kind)}>{children}</Read>}</span>{isLong && <small className={css.long} data-comes="" aria-hidden="true">Still loading</small>}</h1>}
    </nav>
  );
}

function Up({ label, render }: Crumb) {
  const link = useRender({ render, props: { className: css.up, children: <Read>{label}</Read> } });
  return <>{link}<span className={css.slash} aria-hidden="true">/</span></>;
}
