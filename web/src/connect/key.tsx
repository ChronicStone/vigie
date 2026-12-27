import { useState, type FormEvent } from "react";
import { addTokenFn } from "../fns/admin.ts";
import { Block, Button, Chips, Code, CopyButton, Empty, Field, Segmented, Select } from "../kit/index.ts";
import type { Environment } from "../lib/scope.ts";
import { forBuild } from "../lib/site-key.ts";
import { useDo } from "../settings/again.tsx";
import css from "./connect.module.css";

/** The key an app sends with. Made here in one go, and shown once: every command of the page then carries it. */
export function KeyBlock({ forSite = false, mayMake, first, project, environments, environment, onEnvironment, name, onName, secret, onMade, url }: {
  /** A page holds it: it says from which sites it may be used. */ forSite?: boolean; mayMake: boolean; /** Nothing below works without it. Otherwise the installer asks for its own. */ first: boolean; project: string | undefined; environments: readonly Environment[]; environment: string; onEnvironment: (key: string) => void;
  name: string; onName: (name: string) => void; secret: string | null; onMade: (secret: string) => void; url: string;
}) {
  const make = useDo(addTokenFn);
  const [sites, setSites] = useState<readonly string[]>([]);
  const [checked, setChecked] = useState(false);
  if (secret) {
    const lines = forSite ? forBuild(url, secret) : `VIGIE_URL=${url}\nVIGIE_KEY=${secret}`;
    return <Block kind="key" title={forSite ? "Set where it is built" : "Key"} meta={`${name}, shown once`} actions={<CopyButton text={lines} />}><Code lang="env">{lines}</Code></Block>;
  }
  if (!mayMake) return <Block kind="key" title="Key"><Empty>Ask someone who manages keys for one</Empty></Block>;
  const send = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (name.trim() && (!forSite || sites.length)) make.run({ kind: forSite ? "browser" : "ingest", name: name.trim(), scope: "read", project, environment, ...(forSite && { sites: [...sites] }) }, (made) => onMade((made as { secret: string }).secret));
  };
  const choices = environments.map(({ key, label }) => ({ value: key, label }));
  return (
    <Block kind="key" title="Key" meta={first || forSite ? undefined : "without the installer"} actions={choices.length > 3 ? <Select label="Environment" hideLabel options={choices} value={environment} onChange={onEnvironment} /> : choices.length > 1 && <Segmented label="Environment" options={choices} value={environment} onChange={onEnvironment} />}>
      <form noValidate className={forSite ? css.site : css.make} onSubmit={send}>
        <Field label={forSite ? "Name of the site" : "Name of the app"} hideLabel={!forSite} placeholder={forSite ? "shop-web" : "shop-api"} autoComplete="off" spellCheck={false} value={name} onValueChange={(next: string) => onName(next)} error={checked && !name.trim() ? (forSite ? "Name the site" : "Name the app") : make.wrong || undefined} />
        {forSite && <Chips label="Its addresses" placeholder="https://shop.example" values={sites} onChange={setSites} error={checked && !sites.length ? "Fill this in" : undefined} />}
        <Button type="submit" kind={first ? "primary" : "secondary"} working={make.working}>Create the key</Button>
      </form>
      {make.again}
    </Block>
  );
}
