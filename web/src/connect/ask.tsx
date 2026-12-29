import { Fragment, useState } from "react";
import { decideLinkFn, pendingLinkFn } from "../fns/admin.ts";
import { Answer, Block, Button, Empty, Hole, Ident, Measure, Pad, Pairs, Segmented, Select, Tag } from "../kit/index.ts";
import { errorText, useAct, useFn } from "../lib/api.ts";
import * as say from "../lib/say.ts";

type Asked = Awaited<ReturnType<typeof pendingLinkFn>>;

/** An installer waits in a terminal for someone here to let its app send. The same code on both sides says that it is the same one. */
export function InstallerAsks({ code, onAllowed, onOther }: { code: string; onAllowed: (app: { service: string; environment: string }) => void; /** To the other ways of connecting an app. */ onOther: () => void }) {
  const asked = useFn(pendingLinkFn, { code }, { refetchInterval: false, refetchOnMount: false, staleTime: Infinity });
  const decide = useAct(decideLinkFn);
  const [chosen, setChosen] = useState("");
  const [now] = useState(Date.now);
  const said = decide.data;
  if (said) return <Block kind="service" title={said.service} tag={<Tag tone="quiet">{said.allowed ? "Allowed" : "Refused"}</Tag>}><Empty>{said.allowed ? "Its installer has the key. Now start the app" : "Its installer stops, without a key"}</Empty></Block>;
  const page = (data?: Asked) => {
    if (data && !data.request) return <Block kind="service" title="This code has ended"><Empty note="A code works once, for 10 minutes" action={<Button onClick={onOther}>Connect it another way</Button>}>Run the installer again</Empty></Block>;
    const { request, environments = [] } = data ?? {};
    // Who runs an installer sits in front of the app: that is not production, the first one, unless they say so.
    // The apps that people open in a browser: each gets a key of its own with this one yes.
    const { pages = [] } = request ?? {};
    const environment = chosen || (environments[1] ?? environments[0])?.key || "";
    const choices = environments.map(({ key, label }) => ({ value: key, label }));
    const answer = (allow: boolean) => decide.mutate({ code, allow, environment: environment || undefined }, { onSuccess: ({ service, allowed }) => { if (allowed) onAllowed({ service, environment }); } });
    return (
      <Block
        kind="service"
        title={request?.service ?? <Hole w={96} />}
        meta="wants to send here"
        actions={request ? <><Button working={decide.isPending && !decide.variables.allow} onClick={() => answer(false)}>Refuse</Button><Button kind="primary" working={decide.isPending && decide.variables.allow} onClick={() => answer(true)}>Allow</Button></> : <><Hole w={68} as="control" /><Hole w={56} as="control" /></>}
      >
        <Measure value={<>{request?.code ?? code}</>} label="is the code in your terminal" aside={request && now - request.created > 60_000 ? `asked ${say.ago(request.created, now)}` : undefined} />
        {request ? <Pairs rows={[
          pages.length > 0 && [pages.length > 1 ? "Its sites" : "Its site", <span key="sites">{pages.map((page, i) => <Fragment key={page}>{i > 0 && ", "}<Ident>{page}</Ident></Fragment>)}</span>],
          choices.length > 1 && ["Environment", choices.length > 3 ? <Select key="environment" label="Environment" hideLabel options={choices} value={environment} onChange={setChosen} /> : <Segmented key="environment" label="Environment" options={choices} value={environment} onChange={setChosen} />],
        ]} /> : <Pairs waiting={["Environment"]} />}
        {decide.error && <Pad><p role="alert">{errorText(decide.error)}</p></Pad>}
      </Block>
    );
  };
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}
