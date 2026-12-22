"use client";
// The frame Cadence wears on phones and tablets (Cade, 10 Dec 2026). Desktop (1024px and wider) keeps its sidebar;
// below that this draws a top bar with the group's name, and:
//   phones (under 768px):   a bottom tab bar with the most used places and a Menu tab that opens everything else;
//   tablets (768–1023px):   a Menu button in the top bar instead (there is room, and no thumb-reach problem).
// The menu is a drawer holding the full navigation, rendered only while open (so nothing is duplicated on the page).
// The bars pad themselves with the safe-area insets, so nothing hides behind a notch, rounded corners or the home bar.
import Link from "@/components/glink";
import { usePlainPathname } from "@/components/glink";
import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Bell, CalendarDays, Home, LayoutList, Menu, ScrollText, UserRound, X } from "lucide-react";
import { cn } from "@/lib/util";
import { TableCards } from "@/components/table-cards";

const ICONS = { calendar: CalendarDays, intervals: LayoutList, swaps: ArrowLeftRight, rules: ScrollText, home: Home, bell: Bell, account: UserRound } as const;
export type Tab = { href: string; label: string; icon: keyof typeof ICONS; badge?: number; match?: string[]; testid?: string };

export function MobileChrome({ brand, group, tabs, bellHref, unread = 0, children }: {
  brand: string; group: string; tabs: Tab[]; bellHref?: string; unread?: number; children: React.ReactNode;
}) {
  const path = usePlainPathname();   // without the /g/<code> part (21 Dec 2026)
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", key);
    panel.current?.focus();
    return () => { document.body.style.overflow = prev; document.removeEventListener("keydown", key); };
  }, [open]);

  const isOn = (t: Tab) => [t.href, ...(t.match ?? [])].some((h) => path === h || path.startsWith(h + "/"));
  const best = tabs.filter(isOn).sort((a, b) => b.href.length - a.href.length)[0];
  const menuButton = (cls: string) => (
    <button type="button" onClick={() => setOpen(true)} aria-label="Open the menu" aria-expanded={open} data-testid="mobile-menu-button"
      className={cn("inline-flex size-10 items-center justify-center rounded-full text-ink/80 hover:bg-surface active:bg-brand-soft", cls)}>
      <Menu className="size-5" aria-hidden />
    </button>
  );

  return (
    <>
      <TableCards />
      {/* top bar */}
      <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/80 lg:hidden print:hidden"
        style={{ paddingTop: "env(safe-area-inset-top)" }} data-testid="mobile-top-bar">
        <div className="flex h-14 items-center gap-2 px-4" style={{ paddingLeft: "max(1rem, env(safe-area-inset-left))", paddingRight: "max(1rem, env(safe-area-inset-right))" }}>
          <div className="min-w-0 flex-1">
            <div className="text-[17px] font-semibold leading-tight tracking-tight text-brand-dark">{brand}</div>
            <div className="truncate text-xs leading-tight text-muted">{group}</div>
          </div>
          {bellHref && (
            <Link href={bellHref} aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} className="relative inline-flex size-10 items-center justify-center rounded-full text-ink/80 hover:bg-surface active:bg-brand-soft">
              <Bell className="size-5" aria-hidden />
              {unread > 0 && <span className="absolute right-1.5 top-1.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">{unread > 9 ? "9+" : unread}</span>}
            </Link>
          )}
          {menuButton("hidden md:inline-flex")}
        </div>
      </header>

      {/* bottom tabs: phones only */}
      <nav aria-label="Tabs" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85 md:hidden print:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)", paddingLeft: "env(safe-area-inset-left)", paddingRight: "env(safe-area-inset-right)" }} data-testid="mobile-tabs">
        <ul className="grid h-16" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
          {tabs.map((t) => {
            const Icon = ICONS[t.icon], on = best === t;
            return (
              <li key={t.href}>
                <Link href={t.href} aria-current={on ? "page" : undefined} data-testid={t.testid}
                  className={cn("flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium", on ? "text-brand" : "text-muted active:text-ink")}>
                  <span className={cn("relative flex h-7 w-12 items-center justify-center rounded-full transition-colors", on && "bg-brand-soft")}>
                    <Icon className="size-[22px]" strokeWidth={on ? 2.25 : 1.75} aria-hidden />
                    {!!t.badge && <span className="absolute -right-0.5 -top-1 min-w-4 rounded-full bg-amber-500 px-1 text-center text-[10px] font-semibold leading-4 text-white">{t.badge > 9 ? "9+" : t.badge}</span>}
                  </span>
                  {t.label}
                </Link>
              </li>
            );
          })}
          <li>
            <button type="button" onClick={() => setOpen(true)} aria-expanded={open} data-testid="mobile-menu-tab"
              className={cn("flex h-full w-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium", !best ? "text-brand" : "text-muted active:text-ink")}>
              <span className={cn("flex h-7 w-12 items-center justify-center rounded-full", !best && "bg-brand-soft")}><Menu className="size-[22px]" strokeWidth={!best ? 2.25 : 1.75} aria-hidden /></span>
              Menu
            </button>
          </li>
        </ul>
      </nav>

      {/* the menu drawer */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu" data-testid="mobile-drawer">
          <button type="button" aria-label="Close the menu" className="absolute inset-0 bg-slate-900/40 motion-safe:animate-[fade_150ms_ease-out]" onClick={() => setOpen(false)} />
          <div ref={panel} tabIndex={-1} className="absolute inset-y-0 left-0 flex w-[min(320px,86vw)] flex-col bg-white shadow-2xl outline-none motion-safe:animate-[slide_180ms_ease-out]"
            style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)", paddingLeft: "env(safe-area-inset-left)" }}>
            <div className="flex h-14 items-center justify-between border-b border-line px-4">
              <span className="text-[17px] font-semibold tracking-tight text-brand-dark">{brand}</span>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close the menu" className="inline-flex size-10 items-center justify-center rounded-full hover:bg-surface"><X className="size-5" aria-hidden /></button>
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-4 [&_a]:py-2.5 [&_a]:text-[15px]"
              onClick={(e) => { if ((e.target as HTMLElement).closest("a[href]")) setOpen(false); }}>{children}</div>
          </div>
        </div>
      )}
    </>
  );
}
