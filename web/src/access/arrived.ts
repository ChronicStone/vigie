/**
 * The request of an agent, which sent this person here to be allowed in: `/login` and `/connect` carry it after the `#`,
 * as Vigie signed it. It goes back to the server untouched. Empty when nobody sent them.
 */
export const agentRequest = () => (typeof location !== "undefined" && location.hash.startsWith("#?") ? location.hash.slice(2) : "");
/** Where that request goes on, once the person is signed in. */
export const onwardWith = (request: string) => `/api/auth/oauth2/authorize?${request}`;
