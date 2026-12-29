import { createContext, Fragment, lazy, Suspense, use, type ComponentProps, type ReactNode } from "react";
import type { BlockOf, ScreenName } from "../../../sdk/screens.ts";
import { layoutsOf, subjectOf, useFilled, useLayouts, type On } from "@web/lib/definitions.ts";
import { linkedIn, linksIn } from "../definitions/named.tsx";
import { orderOf, piecesOf, placedIn, type Piece } from "../definitions/order.ts";
import { Hole, usePlan } from "./arrive.tsx";
import { Sheet } from "./sheet.tsx";
import { Split } from "./split.tsx";

/** Only the names that are published in `sdk/screens.ts`: a layout asks for a block by it, and a name of its own would never be found. */
type Named<S extends ScreenName> = { readonly [B in BlockOf[S]]?: ReactNode };
type OnA<S extends ScreenName> = On & { screen: S };
/** A page's blocks by name, the main ones and those beside them, each in its own order. A block that has nothing to say is null. */
type Drawn<S extends ScreenName> = { blocks: Named<S>; rail?: Named<S>; /** Beside the page too, and only when the project places them. */ onAsk?: Named<S>; /** The block that holds the links the definitions add with nothing else: a link alone is a line, never a block. It reads them with `useAddedLinks`. */ links?: BlockOf[S] };

const Added = createContext<ReactNode>(null);
export const useAddedLinks = () => use(Added);

/**
 * The blocks of a page, in the order the project's definitions give, with the ones they add. Until somebody changes this
 * screen it is exactly the page's own order.
 *
 *     <Screen of={{ screen: "issue", id, name }} label="Around this issue" blocks={{ proof, cause, place, occurrence }} rail={{ releases, common, customers, timeline }} />
 *
 * The names are what people write in `screen("issue", (page) => [page.cause, …])`: a name never changes once it is out. They are listed in `sdk/screens.ts`.
 */
export function Screen<S extends ScreenName>({ of, blocks, rail, label }: Omit<Drawn<S>, "links" | "onAsk"> & { of: OnA<S>; /** Names what is beside the page, when there is something. */ label?: string }) {
  const { main, beside } = useScreen(of, { blocks, rail });
  if (!rail) return <Sheet>{main}</Sheet>;
  return <Split label={label ?? "Around it"} rail={beside.length ? beside : null}><Sheet>{main}</Sheet></Split>;
}

/** The same, for a page that places its columns itself. */
export function useScreen<S extends ScreenName>(on: OnA<S>, { blocks: its, rail: around = {}, onAsk = {}, links }: Drawn<S>): { main: ReactNode[]; beside: ReactNode[] } {
  const blocks: Readonly<Record<string, ReactNode>> = its;
  const { layouts } = useLayouts();
  const of = subjectOf(layouts, on);
  const { own, general } = layoutsOf(layouts, of);
  const asked: Readonly<Record<string, ReactNode>> = onAsk;
  const rail: Readonly<Record<string, ReactNode>> = { ...around, ...Object.fromEntries(placedIn(Object.keys(asked), [own, general]).map((name) => [name, asked[name]])) };
  const names = [...Object.keys(blocks), ...Object.keys(rail)];
  const pieces = piecesOf(orderOf(names, own, general));
  const holder = links !== undefined && blocks[links] ? links : undefined;
  const isLinks = (piece: Piece) => holder !== undefined && piece.is === "card" && !piece.title && piece.items.every(({ block }) => "link" in block);
  const filled = useFilled(of, pieces.some(({ is }) => is === "card"));
  const main: ReactNode[] = [];
  const beside: ReactNode[] = [];
  // Something that follows a block of the rail is about it, so it stays beside. Everything else is part of the page.
  let inRail = false;
  const alone = pieces.filter(isLinks);
  // They come after the page: until then their line keeps its place, with those of the last time, or else all that are written.
  const awaited = usePlan(`links of ${of.screen} ${of.name ?? ""}`, alone.length && filled.data ? linkedIn(alone, filled.data).map(({ label }) => label) : undefined, alone.flatMap((piece) => (piece.is === "card" ? piece.items.flatMap(({ block }) => ("link" in block ? block.link : [])) : [])));
  const added = filled.data ? linksIn(alone, filled.data) : filled.isPending && awaited.length ? awaited.map((label) => <Hole key={label} w={label.length * 7 + 24} as="control" />) : null;
  pieces.forEach((piece, i) => {
    if (isLinks(piece)) return;
    if (piece.is === "built") inRail = Object.hasOwn(rail, piece.name);
    const node = <Fragment key={piece.is === "built" ? piece.name : `${piece.is} ${i}`}>{piece.is === "built" ? (blocks[piece.name] ?? rail[piece.name]) : <Own piece={piece} of={of} values={filled.data ?? (filled.isError ? {} : undefined)} />}</Fragment>;
    if (piece.is === "built" && piece.name === holder) return void main.push(<Added key={piece.name} value={added}>{node}</Added>);
    (inRail && Object.keys(rail).length ? beside : main).push(node);
  });
  return { main, beside };
}

/** Something the definitions added. Most pages have none. */
const Drawing = lazy(() => import("../definitions/own.tsx"));
const Own = (own: ComponentProps<typeof Drawing>) => <Suspense fallback={null}><Drawing {...own} /></Suspense>;

