// (21 Dec 2026) next/navigation's redirect, staying in the group of the request: on a request for /g/uamsres/...,
// redirect("/rules?notice=...") goes to /g/uamsres/rules?notice=... Used in place of next/navigation's everywhere on
// the server. The group comes from the request's own headers (set by src/proxy.ts from the address), read synchronously
// from the request Next.js is handling, as redirect itself must be synchronous.
import { redirect as nextRedirect } from "next/navigation";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { inGroup } from "./group-path";

/** The group code of the request being handled (from its /g/<code>/ address), or null. */
export function requestGroupCode(): string | null {
  try {
    const store = workUnitAsyncStorage.getStore() as { headers?: { get(k: string): string | null } } | undefined;
    return store?.headers && typeof store.headers.get === "function" ? store.headers.get("x-cadence-group-code") : null;
  } catch { return null; }
}

export function redirect(url: string, type?: Parameters<typeof nextRedirect>[1]): never {
  return nextRedirect(inGroup(url, requestGroupCode()), type);
}
