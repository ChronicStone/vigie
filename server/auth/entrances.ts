/**
 * What strangers may ask of the sign-in library: what Vigie's own pages, the ways back from an app or a company, and
 * agents use. The library brings many more addresses, and an update or a plugin adds others. Those stay closed until
 * somebody writes them here.
 */
const POST = ["/sign-in/email", "/sign-in/social", "/sign-in/sso", "/sign-up/email", "/sign-out", "/request-password-reset", "/reset-password", "/change-password", "/two-factor/enable", "/two-factor/disable", "/two-factor/verify-totp", "/two-factor/verify-backup-code", "/two-factor/generate-backup-codes", "/oauth2/authorize", "/oauth2/token", "/oauth2/revoke", "/oauth2/register", "/callback/:id", "/sso/callback/:id", "/sso/saml2/sp/acs/:id"];
const GET = ["/oauth2/authorize", "/jwks", "/callback/:id", "/sso/callback/:id", "/sso/saml2/sp/acs/:id", "/sso/saml2/sp/metadata"];
/** Under /.well-known/, where agents read how to sign in. */
const READ = ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server/api/auth"];

const under = (method: string, paths: string[]) => paths.map((path) => `${method} /api/auth${path}`);
const OPEN = new Set([...under("POST", POST), ...under("GET", GET), ...READ.flatMap((path) => [`GET ${path}`, `HEAD ${path}`])]);
/** The one part of an address that varies: who sends somebody back. */
const withoutId = (path: string) => path.replace(/^(\/api\/auth\/(?:callback|sso\/callback|sso\/saml2\/sp\/acs)\/)[\w.-]+$/, "$1:id");

/** Read as it was written: one spelt in another way is closed, whatever the library would make of it. */
export const isEntrance = (method: string, pathname: string) => OPEN.has(`${method} ${withoutId(pathname)}`);
