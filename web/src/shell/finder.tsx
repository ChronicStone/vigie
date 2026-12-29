import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { Finding } from "@server/search.ts";
import { homeNeedsFn } from "@web/fns/home.ts";
import { searchFn } from "@web/fns/explore.ts";
import { dashboardsFn } from "@web/fns/shell.ts";
import { errorText } from "@web/lib/api.ts";
import { useScope } from "@web/lib/scope.ts";
import { useLayouts, useNames } from "@web/lib/definitions.ts";
import { menuOf } from "../definitions/menu.ts";
import { length } from "@web/lib/say.ts";
import { asOf, Hole, Icon, PixelIcon, Read } from "../kit/index.ts";
import { useLayer } from "../kit/kit.tsx";
import type { ShellData } from "./data.ts";
import css from "./finder.module.css";
import { useGo } from "./go.tsx";
import { answerTo, keep, match, PAGES, pastedId, rank, recents, START, type Found, type Hit } from "./hits.ts";
import { NEEDS, PLACES } from "./places.ts";
import { setTheme, useTheme } from "./theme.ts";

/** What the server finds, by the name it gives to each kind. */
const KINDS: Record<Finding["kind"], Pick<Hit, "group" | "kind" | "isCode">> = {
  trace: { group: "Traces", kind: "traces", isCode: true },
  run: { group: "Runs", kind: "run", isCode: true },
  route: { group: "Routes", kind: "service", isCode: true },
  queue: { group: "Queues", kind: "queue", isCode: true },
  issue: { group: "Issues", kind: "issue", isCode: true },
  alert: { group: "Alerts", kind: "bell" },
  provider: { group: "Providers", kind: "provider", isCode: true },
  person: { group: "People", kind: "person" },
  account: { group: "Accounts", kind: "person" },
  entity: { group: "Entities", kind: "file" },
};
/** Something done here rather than a page: its address is only a name. */
const ACTION = "action:";

/** Find anything: a page, a route, an issue, a queue, or the thing behind a pasted id. */
export default function Finder({ open, onOpenChange, shell }: { open: boolean; onOpenChange: (open: boolean) => void; shell: ShellData | undefined }) {
  const layer = useLayer();
  const field = useRef<HTMLInputElement>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={layer}>
        <Dialog.Backdrop className={css.veil} />
        <Dialog.Popup className={css.finder} aria-label="Find anything" initialFocus={field} data-keys-stay-here="">
          <Search shell={shell} field={field} onClose={() => onOpenChange(false)} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Search({ shell, field, onClose }: { shell: ShellData | undefined; field: RefObject<HTMLInputElement | null>; onClose: () => void }) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  const [chosen, setChosen] = useState(0);
  const { env } = useScope();
  const theme = useTheme();
  const go = useGo();
  const pasted = pastedId(text);
  const words = pasted || text.trim();
  // Pages answer on the keystroke. The server is asked a moment later, and at once for a pasted id.
  useEffect(() => {
    const timer = setTimeout(() => setAsked(words), pasted ? 0 : 120);
    return () => clearTimeout(timer);
  }, [words, pasted]);
  const server = useQuery({ queryKey: ["find", asked, env], queryFn: () => searchFn({ data: { q: asked, env } }), enabled: asked.length >= 2, staleTime: 5000, placeholderData: (before) => before });
  const boards = useQuery({ queryKey: ["find-dashboards"], queryFn: () => dashboardsFn(), staleTime: 60_000 });

  // Before a word is typed, what somebody has to look at now is the likeliest reason to be here.
  const [opened] = useState(() => Date.now());
  const needs = useQuery({ queryKey: ["find-needs", env], queryFn: () => homeNeedsFn({ data: { env, from: opened - 6 * 3_600_000, to: opened } }), staleTime: 30_000 });
  const waiting = useMemo(() => (needs.data?.needs ?? []).slice(0, 2).map((need): Hit => ({ group: "Needs you", kind: NEEDS[need.about], isCode: need.about === "queue" || need.about === "issue", label: need.title, to: need.to, aside: need.why ?? length(opened - need.since), bad: need.about !== "approval" })), [needs.data, opened]);
  const { layouts } = useLayouts();
  const own = useMemo(() => menuOf(PLACES, layouts).flatMap(({ title, items }) => items.flatMap((item): Hit[] => ("link" in item && !item.link.out ? [{ group: "Pages", kind: item.link.kind, label: item.link.label, to: item.link.to, aside: title }] : []))), [layouts]);

  const things = useMemo(() => (server.data ?? []).flatMap(({ thing }) => thing ?? []), [server.data]);
  const names = things.map(useNames(things)).join("\n");

  const answer = useMemo(() => answerTo(words, asked, { data: server.data, isPlaceholderData: server.isPlaceholderData }), [words, asked, server.data, server.isPlaceholderData]);
  const found = useMemo((): Found[] => {
    const plain = (hits: readonly Hit[]) => hits.map((hit): Found => ({ hit, score: 0, at: [] }));
    if (!words) return plain([...waiting, ...recents(), ...START]);
    const fromServer = answer.found.map(({ kind, group, thing, ...hit }): Hit => ({ ...hit, label: thing ? names.split("\n")[things.indexOf(thing)]! : hit.label, ...KINDS[kind], ...(group && { group }) }));
    const known: Hit[] = pasted ? [] : [
      ...PAGES,
      ...own,
      ...(shell?.pages ?? []).map((page): Hit => ({ group: "Dashboards", kind: "boards", label: page.title, to: `/p/${page.id}` })),
      ...(boards.data ?? []).map((board): Hit => ({ group: "Dashboards", kind: "boards", label: board.title, to: `/dashboards/${board.id}` })),
      { group: "Actions", kind: "settings", label: theme === "dark" ? "Light theme" : "Dark theme", to: `${ACTION}theme` },
      { group: "Actions", kind: "key", label: "Connect an agent", to: "/settings/agents", search: { connect: true } },
      { group: "Actions", kind: "settings", label: "Keyboard", to: `${ACTION}keys` },
      ...(shell?.ai ? [{ group: "Actions", kind: "agent", label: "Ask Vigie", to: `${ACTION}ask` } satisfies Hit] : []),
    ];
    // The server matched ids and hidden names too, so its answers stay even when their label does not hold the words.
    const ask: Hit[] = [
      { group: "Ask", kind: "logs", label: `Search logs for "${words}"`, to: "/logs", search: { q: words } },
      ...(shell?.ai ? [{ group: "Ask", kind: "agent", label: `Ask Vigie "${words}"`, to: `${ACTION}ask`, search: { q: words } } satisfies Hit] : []),
    ];
    return [...rank([...fromServer, ...known], words, (hit) => answer.isSure && fromServer.includes(hit)), ...plain(ask)];
  }, [words, pasted, answer, boards.data, shell, theme, waiting, own, things, names]);
  const at = Math.min(chosen, found.length - 1);
  const isAnswered = asked === words && !server.isFetching && !server.isError;
  const isNothing = isAnswered && found.every(({ hit }) => hit.group === "Ask");
  /** Nothing of the server is in the list and its answer is still to come: its lines stand where they will be, before what can always be asked. */
  const isWaiting = words.length > 1 && !answer.isSure && !server.isError && !answer.found.some(({ label }) => match(label, words));

  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [at, found]);

  const open = (hit: Hit) => {
    onClose();
    if (hit.to === `${ACTION}theme`) return setTheme(theme === "dark" ? "light" : "dark");
    if (hit.to.startsWith(ACTION)) return void window.dispatchEvent(new CustomEvent(`vigie:${hit.to.slice(ACTION.length)}`, { detail: hit.search?.q }));
    if (hit.group !== "Ask") keep(hit);
    go(hit.to, hit.search);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const by = event.key === "ArrowDown" || (event.ctrlKey && event.key === "j") ? 1 : event.key === "ArrowUp" || (event.ctrlKey && event.key === "k") ? -1 : 0;
    if (by) {
      event.preventDefault();
      setChosen((at + by + found.length) % found.length);
    } else if (event.key === "Enter" && found[at]) {
      event.preventDefault();
      open(found[at].hit);
    }
  };
  return (
    <>
      <label className={css.field}>
        <Icon name="search" />
        <input
          ref={field}
          role="combobox"
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={found[at] ? `${id}-${at}` : undefined}
          aria-label="Find anything"
          autoComplete="off"
          spellCheck={false}
          placeholder="An order, a route, an issue, a page"
          value={text}
          onChange={(event) => { setText(event.target.value); setChosen(0); }}
          onKeyDown={onKeyDown}
        />
        <button type="button" className={css.close} aria-label="Close" onClick={onClose}><span>Esc</span><Icon name="close" size={16} /></button>
      </label>
      {isNothing && <p className={css.none} role="status">{pasted ? "No trace and no run has this id" : "Nothing found"}</p>}
      {server.isError && asked === words && <p className={css.none} role="status">{errorText(server.error)}</p>}
      <ul ref={list} id={id} role="listbox" aria-label="Found" className={css.list}>
        {found.map(({ hit, at: marks }, index) => {
          const isFirst = found[index - 1]?.hit.group !== hit.group;
          return (
            <Fragment key={`${hit.group}${hit.to}${hit.label}`}>
              {isWaiting && isFirst && hit.group === "Ask" && <Coming />}
              {isFirst && <li role="presentation" className={css.group}>{hit.group}</li>}
              <Row id={`${id}-${index}`} hit={hit} marks={marks} on={index === at} onPoint={() => setChosen(index)} onOpen={() => open(hit)} />
            </Fragment>
          );
        })}
      </ul>
    </>
  );
}

const Coming = () => <><li role="presentation" className={css.group}><Hole w={48} /></li>{[180, 236, 148].map((w) => <li key={w} role="presentation" className={css.row}><Hole w={14} /><Hole w={w} /></li>)}</>;

function Row({ id, hit, marks, on, onPoint, onOpen }: { id: string; hit: Hit; marks: Found["at"]; on: boolean; onPoint: () => void; onOpen: () => void }) {
  return (
    <li id={id} role="option" aria-selected={on} className={css.row} data-need={hit.group === "Needs you" || undefined} onPointerMove={() => { if (!on) onPoint(); }} onClick={onOpen}>
      <PixelIcon kind={hit.kind} size={13.5} head={hit.group === "Pages"} bad={hit.bad} />
      <span className={css.name}><Read as={hit.isCode ? asOf(hit.kind) : "text"} marks={marks}>{hit.label}</Read></span>
      {hit.aside && <span className={css.aside}><Read>{hit.aside}</Read></span>}
    </li>
  );
}
