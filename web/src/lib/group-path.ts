// The group in the web address (21 Dec 2026): a group's pages live at /g/<group code>/..., e.g. /g/uamsres/intervals, so
// each tab is in the group its address names, links can be shared, and switching groups in one tab moves no other tab.
// The proxy (src/proxy.ts) turns /g/<code>/intervals into /intervals with the group in a request header; getSession reads
// it. Pages that are not a group's (sign-in, account, the consoles, the calendar feed) keep their plain addresses.
// No imports: the proxy and client components use this too.

/** First path segments that are not a group's pages. */
const NOT_A_GROUPS = new Set(["", "g", "login", "account", "api", "company", "system", "setup", "join", "welcome", "notifications",
  "_next", "favicon.ico", "icon.svg", "apple-icon.png", "manifest.webmanifest", "robots.txt", "sitemap.xml"]);

/** A group code as it appears in a web address (a group's short code, in lower case). */
export const urlCode = (shortCode: string) => shortCode.toLowerCase();
export const CODE_RE = /^\/g\/([a-z0-9_-]{1,40})(\/.*)?$/i;

/** Is this path one of a group's pages (so it belongs under /g/<code>)? */
export function groupScoped(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  const first = path.slice(1).split(/[/?#]/)[0];
  return !NOT_A_GROUPS.has(first) && !first.includes(".");
}

/** The same path inside a group's address: "/intervals" → "/g/uamsres/intervals". Other paths are left alone. */
export function inGroup(path: string, code: string | null | undefined): string {
  if (!code || !groupScoped(path)) return path;
  return `/g/${code}${path}`;
}
