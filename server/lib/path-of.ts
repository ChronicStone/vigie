/** An address of this site without its host. A path that began with two slashes would name another site: `/..//elsewhere.example` is one. */
export const pathOf = ({ protocol, pathname, search, hash }: URL) =>
  (protocol === "http:" || protocol === "https:") && pathname.startsWith("/") ? pathname.replace(/^\/+/, "/") + search + hash : "/";
