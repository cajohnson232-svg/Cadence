// (19 Dec 2026) On a participant's page: their requests to change their name, email or phone, to approve or deny.
import { db } from "@/lib/db";
import { decideProfileRequest } from "@/app/profile-request-actions";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/misc";
import { fmtDate } from "@/lib/util";

export async function ProfileRequestsSection({ participantId }: { participantId: string }) {
  const [p, list] = await Promise.all([
    db.participant.findUniqueOrThrow({ where: { id: participantId } }),
    db.profileRequest.findMany({ where: { participantId }, orderBy: { createdAt: "desc" }, take: 6, include: { decidedBy: { select: { name: true } } } }),
  ]);
  if (!list.length) return null;
  const what = (r: (typeof list)[number]) => [
    r.firstName || r.lastName ? `Name: ${p.firstName} ${p.lastName} → ${r.firstName ?? p.firstName} ${r.lastName ?? p.lastName}` : "",
    r.email ? `Email: → ${r.email}` : "", r.phone !== null ? `Phone: → ${r.phone || "(none)"}` : ""].filter(Boolean);
  return (
    <section className="mt-6 max-w-4xl text-sm" data-testid="profile-requests">
      <h2 className="text-base font-semibold">Requests to update their details</h2>
      <div className="mt-2 space-y-2">
        {list.map((r) => (
          <Card key={r.id} className="p-3" data-testid={`profile-request-${r.status}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={r.status === "PENDING" ? "amber" : r.status === "APPROVED" ? "green" : "red"}>{r.status === "PENDING" ? "Waiting" : r.status === "APPROVED" ? "Approved" : "Denied"}</Badge>
              <span className="text-muted">Asked {fmtDate(r.createdAt)}{r.decidedBy ? ` · decided by ${r.decidedBy.name}` : ""}</span>
            </div>
            <ul className="mt-1 list-disc pl-5">{what(r).map((x) => <li key={x}>{x}</li>)}</ul>
            {r.note && <p className="mt-1 text-muted">Their note: {r.note}</p>}
            {r.decisionNote && <p className="mt-1 text-muted">Decision note: {r.decisionNote}</p>}
            {r.status === "PENDING" && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <form action={decideProfileRequest.bind(null, r.id, true)} className="flex items-center gap-2">
                  <input name="decisionNote" placeholder="Note (optional)" aria-label="Decision note" className="w-56 rounded-md border border-line px-2 py-1 text-sm" />
                  <Button size="sm" data-testid="profile-approve">Approve</Button>
                </form>
                <form action={decideProfileRequest.bind(null, r.id, false)}><Button size="sm" variant="outline" data-testid="profile-deny">Deny</Button></form>
              </div>
            )}
          </Card>
        ))}
      </div>
    </section>
  );
}
