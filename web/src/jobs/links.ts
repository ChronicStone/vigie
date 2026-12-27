export const queueTo = (kind: string) => `/jobs/kinds/${encodeURIComponent(kind)}`;
export const runTo = (id: string) => `/jobs/runs/${encodeURIComponent(id)}`;
export const providerTo = (host: string) => `/services/providers/${encodeURIComponent(host)}`;
export const issueTo = (id: string) => `/issues/${encodeURIComponent(id)}`;
export const traceTo = (id: string) => `/traces/${encodeURIComponent(id)}`;
export const workerTo = (name: string) => `/jobs/workers?w=${encodeURIComponent(name)}`;
export const thingTo = ({ entity, id }: { entity: string; id: string }) => `/entities/${encodeURIComponent(entity)}/${encodeURIComponent(id)}`;
