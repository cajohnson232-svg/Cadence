"use client";
// (20 Dec 2026) Two tabs, one browser, two groups. The group someone works in is kept per browser (a cookie), so switching
// groups in one tab moves every other tab too, and a save from a tab still showing the old group used to land in the new
// one. This stamps every save (server action) with the group the page was showing — the server refuses it if the browser
// has switched since (lib/auth.ts, guard) — and tells the other tabs when this one switches, so they can reload first.
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { groupScoped } from "@/lib/group-path";

const HEADER = "x-cadence-group";
let pageGroup: string | null = null;       // the group this tab's page is showing

function isAction(h: HeadersInit): boolean {
  if (h instanceof Headers) return h.has("next-action");
  if (Array.isArray(h)) return h.some(([k]) => k.toLowerCase() === "next-action");
  return Object.keys(h).some((k) => k.toLowerCase() === "next-action");
}

function stampSaves() {
  const w = window as Window & { __cadenceStamp?: boolean };
  if (w.__cadenceStamp) return;
  w.__cadenceStamp = true;
  const original = window.fetch;
  window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
    if (pageGroup && init?.headers && isAction(init.headers)) {
      const h = init.headers;
      if (h instanceof Headers) h.set(HEADER, pageGroup);
      else if (Array.isArray(h)) init = { ...init, headers: [...h, [HEADER, pageGroup]] };
      else init = { ...init, headers: { ...h, [HEADER]: pageGroup } };
    }
    return original.call(this, input, init);
  };
}

export function GroupStamp({ programId, programName, programCode, scoped = false }: { programId: string; programName: string; programCode?: string; scoped?: boolean }) {
  const [moved, setMoved] = useState<string | null>(null);   // the group another tab switched this browser to
  // (21 Dec 2026) a redirect written without the group (after a save, the page it lands on is already this group's):
  // put the group back in the address, without loading anything again
  const path = usePathname();
  useEffect(() => {
    if (!programCode || !path || /^\/g\//.test(path) || !groupScoped(path)) return;
    window.history.replaceState(window.history.state, "", `/g/${programCode}${path}${window.location.search}${window.location.hash}`);
  }, [path, programCode]);
  useEffect(() => {
    stampSaves();
    pageGroup = programId;
    setMoved(null);
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel("cadence-group");
      ch.onmessage = (e: MessageEvent<{ programId?: string; programName?: string }>) => {
        // a page with its group in the address (21 Dec 2026) stays in that group whatever another tab does
        if (!scoped && e.data?.programId && e.data.programId !== programId) setMoved(e.data.programName || "another group");
      };
      ch.postMessage({ programId, programName });
    } catch { /* an old browser: the server still refuses a save for the wrong group */ }
    return () => { ch?.close(); if (pageGroup === programId) pageGroup = null; };
  }, [programId, programName, scoped]);
  if (!moved) return null;
  return (
    <div role="alert" data-testid="group-moved" className="fixed inset-x-0 top-0 z-50 flex flex-wrap items-center justify-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-950 shadow print:hidden">
      <span>You switched to <b>{moved}</b> in another tab. This page still shows <b>{programName}</b>, and nothing you change here will be saved until you reload.</span>
      <button type="button" onClick={() => window.location.reload()} className="rounded-md border border-amber-400 bg-white px-3 py-1 font-medium hover:bg-amber-100">Reload</button>
    </div>
  );
}
