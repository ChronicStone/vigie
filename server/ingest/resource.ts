type Attribute = { key: string };
type Part = { resource?: { attributes?: Attribute[] } };

/** What a page sends is under the name of its own service, whatever it says. Without one, everything stays as it came. */
export function asService<T extends object>(payload: T, service: string | undefined): T {
  if (!service) return payload;
  for (const parts of Object.values(payload)) {
    if (!Array.isArray(parts)) continue;
    for (const part of parts as Part[]) {
      const attributes = (part.resource?.attributes ?? []).filter(({ key }) => key !== "service.name");
      part.resource = { ...part.resource, attributes: [...attributes, { key: "service.name", value: { stringValue: service } } as Attribute] };
    }
  }
  return payload;
}
