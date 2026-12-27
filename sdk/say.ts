const said = new Set<string>();
/** Each sentence once. */
export const say = (text: string, how: "warn" | "error" = "warn") => void (said.has(text) || (said.add(text), console[how](`[vigie] ${text}`)));
/** The first thing that goes wrong in production, and nothing else shows it. In the same words for whoever sends, so that it is one line. */
export const refused = (url: string, status: number) => say(`Vigie at ${url} refused the key (${status}), so nothing of this app arrives there. Set VIGIE_KEY to a key for an app, from Settings, Keys.`);
