"use client";
// (21 Dec 2026) A link that stays in the group of the page it is on: "/intervals" written on a page of /g/uamsres/...
// goes to /g/uamsres/intervals. Used everywhere in place of next/link; outside a group's frame it is next/link.
import NextLink from "next/link";
import { createContext, useContext, useMemo, type ComponentProps, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { inGroup } from "@/lib/group-path";

const GroupCode = createContext<string | null>(null);

/** Wraps a group's frame: the links inside it stay in this group. */
export function GroupBase({ code, children }: { code: string; children: ReactNode }) {
  return <GroupCode.Provider value={code}>{children}</GroupCode.Provider>;
}

/** The current group's code, for client code that builds addresses itself. */
export const useGroupCode = () => useContext(GroupCode);

export default function Link({ href, ...rest }: ComponentProps<typeof NextLink>) {
  const code = useContext(GroupCode);
  const to = typeof href === "string" ? inGroup(href, code)
    : href && typeof href === "object" && typeof href.pathname === "string" ? { ...href, pathname: inGroup(href.pathname, code) } : href;
  return <NextLink href={to} {...rest} />;
}

/** next/navigation's router, staying in the current group the same way. */
export function useGroupRouter() {
  const router = useRouter();
  const code = useContext(GroupCode);
  return useMemo(() => ({ ...router, push: (href: string, o?: Parameters<typeof router.push>[1]) => router.push(inGroup(href, code), o),
    replace: (href: string, o?: Parameters<typeof router.replace>[1]) => router.replace(inGroup(href, code), o) }), [router, code]);
}

/** The path without its group part, for comparing with the paths links are written with ("/g/uamsres/rules" → "/rules"). */
export function usePlainPathname() {
  return (usePathname() ?? "/").replace(/^\/g\/[^/]+(?=\/|$)/, "") || "/";
}
