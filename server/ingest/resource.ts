type Attribute = { key: string; value?: { stringValue?: unknown } };
type Part = { resource?: { attributes?: Attribute[] } };

/** Under which names a sender may speak. None of them: whatever it says. */
export type Names = { /** Its own. */ service?: string; /** Those it may take instead. */ services?: readonly string[]; /** Told of a name that is none of these. */ other?: (said: string, given: string) => void };
/** One of its list. Any other is not lost: it is under the only one there is, or under the name of the key itself, so that no app of several has the errors of another. */
export function nameFor(said: string, { service, services, other }: Names): string {
  if (service === undefined || services?.includes(said)) return said;
  if (!services) return service;
  const given = services.length === 1 ? services[0]! : service;
  if (said && said !== service) other?.(said, given);
  return given;
}

/** What a page sends is under the name of its own service, or of one that its key allows. Without one, everything stays as it came. */
export function asService<T extends object>(payload: T, names: Names): T {
  if (!names.service) return payload;
  for (const parts of Object.values(payload)) {
    if (!Array.isArray(parts)) continue;
    for (const part of parts as Part[]) {
      const all = part.resource?.attributes ?? [];
      const said = names.services && all.findLast(({ key }) => key === "service.name")?.value?.stringValue;
      const attributes = all.filter(({ key }) => key !== "service.name");
      part.resource = { ...part.resource, attributes: [...attributes, { key: "service.name", value: { stringValue: nameFor(typeof said === "string" ? said : "", names) } }] };
    }
  }
  return payload;
}
