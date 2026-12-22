// (21 Dec 2026) The group in the web address. /g/<code>/<page> is served as /<page> with the group code in a request
// header (lib/auth.ts, getSession, works in that group). A group's page asked for without a code, from a page that has
// one (a link or a redirect written without it), is sent to the same page in that group, so a tab stays in its group.
import { NextResponse, type NextRequest } from "next/server";
import { CODE_RE, groupScoped } from "@/lib/group-path";

export function proxy(req: NextRequest) {
  const url = req.nextUrl;
  const headers = new Headers(req.headers);
  headers.delete("x-cadence-group-code");                          // only ever set here, from the address
  const m = CODE_RE.exec(url.pathname);
  if (m) {
    const code = m[1].toLowerCase();
    const rest = m[2] && m[2] !== "/" ? m[2] : "/";
    headers.set("x-cadence-group-code", code);
    headers.set("x-cadence-path", rest + url.search);
    const to = url.clone();
    to.pathname = rest;
    return NextResponse.rewrite(to, { request: { headers } });
  }
  headers.set("x-cadence-path", url.pathname + url.search);
  if ((req.method === "GET" || req.method === "HEAD") && groupScoped(url.pathname)) {
    const ref = req.headers.get("referer");
    if (ref) {
      try {
        const r = new URL(ref);
        const rm = r.origin === url.origin ? CODE_RE.exec(r.pathname) : null;
        if (rm) {
          const to = url.clone();
          to.pathname = `/g/${rm[1].toLowerCase()}${url.pathname}`;
          return NextResponse.redirect(to, 307);
        }
      } catch { /* not a web address: no group from it */ }
    }
  }
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|.*\\.(?:png|jpg|svg|ico|txt|xml|webmanifest|js|css|map|woff2?)$).*)"],
};
