import { useEffect, useRef, useState } from "react";
import type { Listed, Picture } from "@server/api/boards.ts";
import { boardListFn, boardPictureFn, saveBoardFn } from "@web/fns/boards.ts";
import { useAct, useFn } from "@web/lib/api.ts";
import { useScope } from "@web/lib/scope.ts";
import { Answer, Button, Dialog, Empty, Field, Hole, PixelIcon, Tag, usePlan } from "../kit/index.ts";
import { BarTools } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { refused } from "../shell/refused.ts";
import { Import } from "./elsewhere.tsx";
import css from "./list.module.css";
import { BoardPicture } from "./small.tsx";

const MADE = { screen: "", code: "In code", vigie: "Vigie", draft: "" } as const;
const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Its name, or the name of one of its charts. */
export const found = (all: readonly Listed[], text: string) => { const words = plain(text).split(/\s+/).filter(Boolean); return all.filter(({ title, by, charts }) => { const said = plain([title, by, ...charts].join(" ")); return words.every((word) => said.includes(word)); }); };

type Coming = Pick<Listed, "bands" | "by" | "made"> & { title?: string };
/** One of three charts, of which nothing is known yet. */
const ONE: Coming = { made: "screen", by: null, bands: [{ height: 1, tiles: [{ id: "a", as: "bars", x: 0, y: 0, w: 1, h: 1 }] }, { height: 1, tiles: [{ id: "b", as: "lines", x: 0, y: 0, w: 0.5, h: 1 }, { id: "c", as: "top", x: 0.5, y: 0, w: 0.5, h: 1 }] }] };
/** As many as a screen shows: the others are under it. */
const SEEN = 15;
/** Each dashboard as it was: its name, its places, and no figure. */
function ToCome({ all }: { all: readonly Coming[] }) {
  return <div data-piece="boards" className={css.list}>{all.map((one, i) => <span key={i} className={css.board}><Card of={one} /></span>)}{rest(all.length)}</div>;
}
const rest = (n: number) => Array.from({ length: (3 - (n % 3)) % 3 }, (_, i) => <span key={`rest ${i}`} className={css.rest} aria-hidden="true" />);

export function BoardList({ text = "", onText }: { text?: string; onText: (text: string | undefined) => void }) {
  const list = useFn(boardListFn, undefined, { staleTime: 30_000, refetchInterval: false });
  const [making, setMaking] = useState(false);
  const plan = usePlan("dashboards", list.data && found(list.data, text).slice(0, SEEN).map(({ title, by, made, bands }): Coming => ({ title, by, made, bands })), [ONE, ONE, ONE]);
  return (
    <>
      <BarTools>
        <Field label="Find a dashboard" hideLabel icon="search" shortcut="/" placeholder="Find a dashboard" value={text} onValueChange={(next: string) => onText(next || undefined)} />
        <Button onClick={() => setMaking(true)}>New dashboard</Button>
      </BarTools>
      <Answer of={list} waiting={<ToCome all={plan} />}>
        {(all) => {
          const shown = found(all, text);
          if (!all.length) return <Empty kind="boards" behind={<ToCome all={[ONE, ONE, ONE]} />} action={<Button onClick={() => setMaking(true)}>New dashboard</Button>}>No dashboard yet</Empty>;
          if (!shown.length) return <Empty behind={<ToCome all={[ONE, ONE, ONE]} />} action={<Button onClick={() => onText(undefined)}>Show all</Button>}>{`Nothing matches "${text}"`}</Empty>;
          return <nav data-piece="boards" className={css.list} aria-label="Dashboards">{shown.map((one) => <Board key={one.to} of={one} />)}{rest(shown.length)}</nav>;
        }}
      </Answer>
      {making && <NewBoard onClose={() => setMaking(false)} />}
    </>
  );
}

function Board({ of }: { of: Listed }) {
  const { env } = useScope();
  const link = useRef<HTMLAnchorElement>(null);
  const seen = useSeen(link);
  const { data, isError } = useFn(boardPictureFn, { id: of.to, env }, { enabled: seen && of.made !== "draft", staleTime: 5 * 60_000, refetchInterval: false });
  return (
    <Go ref={link} to={of.to} className={css.board} data-row="">
      <Card of={of} picture={data} lost={isError} />
    </Go>
  );
}
function Card({ of: { title, by, made, bands }, picture, lost = false }: { of: Coming; picture?: Picture; lost?: boolean }) {
  const said = by ?? MADE[made];
  return (
    <>
      <span className={css.head}><PixelIcon kind="boards" /><b title={title}>{title ?? <Hole w={96} />}</b>{made === "draft" && <Tag tone="quiet">Draft</Tag>}{said && <small>{said}</small>}</span>
      <BoardPicture bands={bands} picture={picture} lost={lost} />
    </>
  );
}

/** Asked only once it comes into view: a list may hold a hundred. */
function useSeen(of: React.RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !of.current) return;
    const watch = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) setSeen(true); }, { rootMargin: "200px" });
    watch.observe(of.current);
    return () => watch.disconnect();
  }, [seen, of]);
  return seen;
}

function NewBoard({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const save = useAct(saveBoardFn);
  const go = useGo();
  const make = () => {
    if (!name.trim()) return setTried(true);
    save.mutate({ title: name }, { onSuccess: ({ id }) => go(`/dashboards/${id}`, { edit: true }), onError: refused });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} kind="boards" title="New dashboard" actions={<><Import /><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={save.isPending} onClick={make}>Create</Button></>}>
      <Field label="Name" value={name} error={tried && !name.trim() ? "Give it a name" : undefined} onValueChange={(next: string) => setName(next)} onEnter={make} />
    </Dialog>
  );
}
