import { Ident } from "../kit/index.ts";
import { shortSql } from "./sql.ts";

export default function QueryName({ of }: { of: string }) {
  return <Ident as="sql">{shortSql(of)}</Ident>;
}
