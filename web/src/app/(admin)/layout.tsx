import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { signOut } from "@/app/actions";
import { Nav } from "@/components/nav";
import { Bell, GroupMenu, RevealBox, SupportBar } from "@/components/org-bar";
import { db } from "@/lib/db";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const s = await requireAdmin();
  const swaps = await db.swapRequest.count({ where: { programId: s.programId, status: "REQUESTED" } });
  const role = s.support ? "Cadence support" : s.systemAdmin ? "System administrator" : s.access === "ADMIN" ? "Administrator" : "Chief";
  return (
    <div className="flex min-h-screen flex-col">
      <SupportBar s={s} />
      <div className="flex flex-1">
        <aside className="w-60 shrink-0 border-r border-line bg-white px-3 py-4 print:hidden">
          <div className="mb-5 px-2.5">
            <div className="text-lg font-semibold tracking-tight text-brand-dark">Cadence</div>
            <GroupMenu s={s} />
          </div>
          <Nav owner={s.access === "ADMIN"} swaps={swaps} />
          <div className="mt-6 border-t border-line px-2.5 pt-3 text-xs text-muted">
            <div className="font-medium text-ink">{s.userName}</div>
            <div>{role}</div>
            <div className="mt-1"><Bell acc={s} /></div>
            <div className="mt-1 flex gap-3">
              <Link href="/account" className="text-brand hover:underline">Your account</Link>
              <form action={signOut}><button className="text-brand hover:underline">Sign out</button></form>
            </div>
          </div>
        </aside>
        <main className="min-w-0 flex-1 px-8 py-6"><RevealBox />{children}</main>
      </div>
    </div>
  );
}
