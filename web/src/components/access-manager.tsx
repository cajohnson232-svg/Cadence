"use client";
// The "Sign-in & access" screen: who can sign in, at what level, and the one-time links that let them choose a password.
// A link is shown once, right after it is made, for the administrator to send on; the server keeps only its fingerprint.
import { useState, useTransition } from "react";
import { useGroupRouter } from "@/components/glink";
import { addPerson, changeLevel, inviteParticipant, makeLink, participantSignIn, removePerson, sendSignInDetails, toggleSignIn, type DetailsResult, type LinkResult } from "@/app/account-actions";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Badge, Card, td, th } from "@/components/ui/misc";
import { LEVEL_NAME, type Level3 } from "@/lib/access-levels";

export type Person = {
  membershipId: string | null; userId: string; name: string; email: string; level: Level3; someGroups: boolean; participant: string | null;
  hasPassword: boolean; disabled: boolean; lastLogin: string | null; linkExpires: string | null; isYou: boolean;
};
export type Waiting = { participantId: string; name: string; role: string; email: string | null };
type Shown = { link: string; purpose: "INVITE" | "RESET"; expires: string; email: string; name: string };

export function AccessManager({ people, waiting, timezone, canSystem, systemName }: { people: Person[]; waiting: Waiting[]; timezone: string; canSystem: boolean; systemName: string }) {
  const router = useGroupRouter();
  const [busy, start] = useTransition();
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

  const run = (name: string, job: () => Promise<LinkResult | DetailsResult | { ok: true } | { ok: false; error: string }>) =>
    start(async () => {
      setError(null); setNotice(null); setCopied(false);
      const r = await job();
      if (!r.ok) setError(r.error);
      else if ("link" in r) setShown({ ...r, name });
      else if ("notice" in r) { setShown(null); setNotice(r.notice); window.scrollTo({ top: 0 }); }
      router.refresh();
    });

  const copy = async () => { try { await navigator.clipboard.writeText(shown!.link); setCopied(true); } catch { setCopied(false); } };

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="access-error">{error}</p>}
      {notice && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-900" data-testid="access-notice">{notice}</p>}
      {shown && (
        <Card className="border-brand/40 bg-brand-soft/40 p-4" data-testid="link-card">
          <p className="text-sm font-medium">{shown.purpose === "INVITE" ? "Invitation" : "Password reset"} link for {shown.name} ({shown.email})</p>
          <div className="mt-2 flex gap-2">
            <Input readOnly value={shown.link} aria-label="One-time link" data-testid="link-value" onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
            <Button type="button" variant="outline" onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
          </div>
          <p className="mt-2 text-xs text-muted">
            Send this to them yourself, by email or text. It is shown only now: it works once, until {when(shown.expires)}, and lets them choose {shown.purpose === "INVITE" ? "a" : "a new"} password.
            Anyone who has the link can use it, so send it only to them. If it is lost, make another; the old one stops working.
          </p>
          <button type="button" className="mt-2 text-xs text-brand hover:underline" onClick={() => setShown(null)}>Done</button>
        </Card>
      )}

      <section>
        <h2 className="mb-2 text-base font-semibold">People with access</h2>
        <Card className="overflow-x-auto">
          <table className="rtable w-full" data-testid="people-with-access">
            <thead className="border-b border-line bg-surface"><tr>{["Person", "Access", "Sign-in", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {people.map((p) => (
                <tr key={p.userId} data-email={p.email} data-level={p.level}>
                  <td className={td}>
                    <span className="font-medium">{p.name}</span>{p.isYou && <Badge tone="blue" className="ml-2">You</Badge>}
                    <div className="text-xs text-muted">{p.email}{p.participant ? ` · sees ${p.participant}'s schedule` : ""}</div>
                  </td>
                  <td className={td}>
                    <Select aria-label={`Access level for ${p.name}`} value={p.level} disabled={busy || (p.level === "SYSTEM" && !canSystem)} className="w-52"
                      onChange={(e) => run(p.name, () => changeLevel(p.userId, e.target.value as Level3))}>
                      {(Object.keys(LEVEL_NAME) as Level3[]).map((k) => (
                        <option key={k} value={k} disabled={(k === "SYSTEM" && !canSystem) || (k === "RESIDENT" && !p.participant)}>
                          {LEVEL_NAME[k]}{k === "SYSTEM" && p.level === "SYSTEM" && p.someGroups ? " (some groups)" : ""}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className={td}>
                    {p.disabled ? <Badge tone="red">Switched off</Badge>
                      : p.hasPassword ? <><Badge tone="green">Active</Badge><div className="mt-0.5 text-xs text-muted">{p.lastLogin ? `Last signed in ${when(p.lastLogin)}` : "Has not signed in yet"}</div></>
                      : p.linkExpires ? <><Badge tone="amber">Invited</Badge><div className="mt-0.5 text-xs text-muted">Link works until {when(p.linkExpires)}</div></>
                      : <Badge tone="gray">No password yet</Badge>}
                    {p.hasPassword && !p.disabled && p.linkExpires && <div className="mt-0.5 text-xs text-muted">Reset link works until {when(p.linkExpires)}</div>}
                  </td>
                  <td className={td + " whitespace-nowrap text-right"}>
                    <span className="inline-flex items-center gap-3">
                      {!p.membershipId && <span className="text-xs text-muted">Looks after every group{p.someGroups ? " it is given" : ""} in {systemName}</span>}
                      {p.membershipId && !p.disabled && !p.isYou && <button type="button" disabled={busy} className="text-xs text-brand hover:underline" data-testid="temp-password-button"
                        onClick={() => { if (!p.hasPassword || window.confirm(`Give ${p.name} a new temporary password? Their current password stops working and they are signed out everywhere.`)) run(p.name, () => sendSignInDetails(p.userId)); }}>
                        {p.hasPassword ? "New temporary password" : "Send sign-in details"}</button>}
                      {p.membershipId && !p.disabled && <button type="button" disabled={busy} className="text-xs text-brand hover:underline" onClick={() => run(p.name, () => makeLink(p.userId))}>{p.hasPassword ? "Make reset link" : p.linkExpires ? "Make new invite link" : "Make invite link"}</button>}
                      {p.membershipId && !p.isYou && <button type="button" disabled={busy} className="text-xs text-ink/70 hover:underline" onClick={() => run(p.name, () => toggleSignIn(p.userId, p.disabled))}>{p.disabled ? "Switch sign-in on" : "Switch sign-in off"}</button>}
                      {p.membershipId && p.level !== "SYSTEM" && !p.isYou && <button type="button" disabled={busy} className="text-xs text-red-700 hover:underline"
                        onClick={() => { if (window.confirm(`Remove ${p.name}'s access altogether? They will no longer be able to sign in. Their participant record and schedule are not affected.`)) run(p.name, () => removePerson(p.membershipId!)); }}>Remove</button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <p className="mt-2 max-w-3xl text-xs text-muted">
          <b>Participant</b>: sees their own schedule and page, and asks for time off and swaps. <b>Group Administrator</b>: does
          everything in this group, including this screen. <b>System Administrator</b>: does everything in every group of {systemName},
          and decides who administers them{canSystem ? "" : " (only a System Administrator can give or take away this level)"}.
          Switching sign-in off signs the person out at once and can be undone.
        </p>
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">Participants without a sign-in</h2>
        {waiting.length === 0 ? <p className="text-sm text-muted">Every active participant has a sign-in.</p> : (
          <Card className="overflow-x-auto">
            <table className="rtable w-full" data-testid="participants-waiting">
              <thead className="border-b border-line bg-surface"><tr>{["Participant", "Email", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {waiting.map((w) => (
                  <tr key={w.participantId}>
                    <td className={td}><span className="font-medium">{w.name}</span><div className="text-xs text-muted">{w.role}</div></td>
                    <td className={td}>{w.email ?? <span className="text-muted">No email on record</span>}</td>
                    <td className={td + " text-right"}>
                      {w.email
                        ? <span className="inline-flex gap-3">
                            <button type="button" disabled={busy} className="text-xs font-medium text-brand hover:underline" onClick={() => run(w.name, () => participantSignIn(w.participantId))}>Give a sign-in (temporary password)</button>
                            <button type="button" disabled={busy} className="text-xs text-brand hover:underline" onClick={() => run(w.name, () => inviteParticipant(w.participantId))}>or make invite link</button>
                          </span>
                        : <span className="text-xs text-muted">Add an email under Participants first</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">Add a Group Administrator who is not a participant</h2>
        <Card className="max-w-3xl p-4">
          <form className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]" data-testid="add-person"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget), form = e.currentTarget;
              run(String(f.get("name")), async () => { const r = await addPerson(String(f.get("name")), String(f.get("email")), "ADMIN"); if (r.ok) form.reset(); return r; });
            }}>
            <div><Label htmlFor="new-name">Name</Label><Input id="new-name" name="name" required /></div>
            <div><Label htmlFor="new-email">Email</Label><Input id="new-email" name="email" type="email" required /></div>
            <Button disabled={busy}>Add and make invite link</Button>
          </form>
        </Card>
      </section>
    </div>
  );
}
