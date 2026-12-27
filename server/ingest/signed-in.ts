import { type Open, type Place } from "./visit.ts";

/**
 * Who a visit is of, when the app said who is signed in. The page does not know it and is not asked: its call and the
 * request it made on the server have one trace. The page says of which visit the trace is, the server says who asked, and
 * either comes first.
 */
type Visit = Place & { of: Open };
type Row = { TraceId: string; Project: string; LogAttributes: Record<string, string> };
/** One line of `visits` that says only this. */
export type SignedIn = { Project: string; Environment: string; ServiceName: string; Began: string; Visit: string; UserId: string };

const MOST = 20_000;
class Lately<Value> extends Map<string, Value> {
  override set(key: string, value: Value) {
    super.set(key, value);
    if (this.size > MOST) this.delete(this.keys().next().value!);
    return this;
  }
}
const visits = new Lately<Visit>();
const people = new Lately<{ project: string; user: string }>();

function said({ of, project, environment, service }: Visit, user: string): SignedIn[] {
  if (of.user === user) return [];
  of.user = user;
  return [{ Project: project, Environment: environment, ServiceName: service, Began: new Date(of.began).toISOString().slice(0, 23).replace("T", " "), Visit: of.visit, UserId: user }];
}
/** A page says that it asked for something in this trace. */
export function askedIn(trace: string, one: Visit): SignedIn[] {
  if (!trace) return [];
  visits.set(trace, one);
  const person = people.get(trace);
  return person?.project === one.project ? said(one, person.user) : [];
}
/** A server answered, and says who asked. */
export const answeredTo = (rows: readonly Row[]): SignedIn[] =>
  rows.flatMap(({ TraceId, Project, LogAttributes }) => {
    const user = LogAttributes["user.id"];
    if (!user || !TraceId) return [];
    const visit = visits.get(TraceId);
    if (visit?.project === Project) return said(visit, user);
    if (!visit) people.set(TraceId, { project: Project, user });
    return [];
  });
