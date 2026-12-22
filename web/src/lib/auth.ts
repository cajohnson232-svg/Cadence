// Who is signed in, and what they may see.
//
// A session is a signed cookie: user id, the account's session version, and when it was issued.
// It is refused if the signature is wrong, it is older than 30 days, the account has been switched
// off, or the session version has moved on (which happens when the password changes).
// Everything else in the app only uses getSession / requireSession / requireAdmin / requireOwner.
import { cookies, headers } from "next/headers";
import { redirect } from "@/lib/nav";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cache } from "react";
import { db } from "./db";
import { inGroup, urlCode } from "./group-path";
import { revalidatePath } from "next/cache";
import { ReadOnlyError, requestState } from "./request-state";

const COOKIE = "cadence_session";
const MAX_AGE = 30 * 24 * 3600;          // seconds

function secret(): string {
  const s = process.env.SESSION_SECRET ?? "";
  if (s.length >= 32 && !/replace-with/i.test(s)) return s;
  if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET is not set. Set it to a long random value (32 characters or more) before running in production.");
  return "development-only-secret-not-for-production";
}
const sign = (v: string) => createHmac("sha256", secret()).update(v).digest("base64url");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export type Access = "ADMIN" | "RESIDENT";

/** The signed-in person, before any group is chosen. */
export type Account = {
  userId: string;
  userName: string;
  email: string;
  companyAdmin: boolean;                  // Cadence staff
  systemAdminOf: string[];                // ids of the systems this person administers (all groups or some)
  fullSystemAdminOf: string[];            // ... of those, the ones where they look after every group
  adminOfGroups: string[];                // for a system administrator limited to some groups: those groups' ids
  mustChangePassword: boolean;            // signed in with a temporary password
};

/** A group this person can work in, and how they come to be there. */
export type GroupChoice = {
  programId: string; programName: string; systemId: string; systemName: string; access: Access;
  programCode: string;                     // the group's code in web addresses: /g/<programCode>/... (21 Dec 2026)
  via: "member" | "system" | "support";   // their own membership; administrator of the system; Cadence support
};

export type Session = Account & {
  programId: string;
  /** The group's code in web addresses (/g/<programCode>/...). */
  programCode: string;
  /** This request named its group in the address (/g/<code>/...), so this tab is in that group whatever another tab does. */
  scoped: boolean;
  programName: string;
  systemId: string;
  systemName: string;
  access: Access;
  participantId: string | null;
  systemAdmin: boolean;                   // administers the system this group belongs to
  /** Set when a company administrator is in a customer's group they are not otherwise part of: view-only unless
   *  they have turned Edit on, and everything they change with Edit on is logged as support work. */
  support: { edit: boolean } | null;
};

const GROUP_COOKIE = "cadence_group";      // the group the person last chose (checked against what they may see)
const EDIT_COOKIE = "cadence_edit";        // a company administrator's Edit switch: user.group.until.signature
const EDIT_HOURS = 2;

function cookieUserId(raw: string | undefined): { userId: string; version: string } | null {
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") return null;
  const [, userId, version, issued, sig] = parts;
  if (!same(sig, sign(parts.slice(0, 4).join(".")))) return null;
  const age = Date.now() / 1000 - Number(issued);
  if (!(age >= -60 && age < MAX_AGE)) return null;
  return { userId, version };
}

/** Who is signed in (once per request). */
export const getAccount = cache(async (): Promise<Account | null> => {
  const c = cookieUserId((await cookies()).get(COOKIE)?.value);
  if (!c) return null;
  const u = await db.user.findUnique({ where: { id: c.userId }, include: { systemAdmin: { where: { system: { archivedAt: null } }, include: { groups: true } } } });
  if (!u || u.disabledAt || !u.passwordHash || String(u.sessionVersion) !== c.version) return null;
  if (u.mustChangePassword && u.tempPasswordExpiresAt && u.tempPasswordExpiresAt < new Date()) return null;
  return { userId: u.id, userName: u.name, email: u.email, companyAdmin: u.companyAdmin, systemAdminOf: u.systemAdmin.map((a) => a.systemId),
    fullSystemAdminOf: u.systemAdmin.filter((a) => a.allGroups).map((a) => a.systemId),
    adminOfGroups: u.systemAdmin.filter((a) => !a.allGroups).flatMap((a) => a.groups.map((g) => g.programId)),
    mustChangePassword: u.mustChangePassword };
});

/** Every group this person works in: their own memberships, then every group of the systems they administer. Company
 *  administrators reach other groups through the company console, not this list. */
export async function groupsFor(acc: Account): Promise<GroupChoice[]> {
  const [mine, viaSystem] = await Promise.all([
    db.membership.findMany({ where: { userId: acc.userId, program: { archivedAt: null, system: { archivedAt: null } } }, include: { program: { include: { system: true } } }, orderBy: { id: "asc" } }),
    acc.systemAdminOf.length
      ? db.program.findMany({ where: { archivedAt: null, OR: [{ systemId: { in: acc.fullSystemAdminOf } }, { id: { in: acc.adminOfGroups } }] }, include: { system: true }, orderBy: [{ systemId: "asc" }, { name: "asc" }] })
      : Promise.resolve([]),
  ]);
  const out: GroupChoice[] = mine.map((m) => ({ programId: m.programId, programName: m.program.name, programCode: urlCode(m.program.shortCode), systemId: m.program.systemId, systemName: m.program.system.name,
    access: (looksAfter(acc, m.program.systemId, m.programId) ? "ADMIN" : m.access) as Access, via: "member" as const }));
  for (const p of viaSystem) if (!out.some((o) => o.programId === p.id))
    out.push({ programId: p.id, programName: p.name, programCode: urlCode(p.shortCode), systemId: p.systemId, systemName: p.system.name, access: "ADMIN", via: "system" });
  return out;
}

function editCookieValue(userId: string, programId: string, until: number) {
  const body = [userId, programId, until].join(".");
  return `${body}.${sign("edit." + body)}`;
}
function editIsOn(raw: string | undefined, userId: string, programId: string): boolean {
  const parts = raw?.split(".") ?? [];
  if (parts.length !== 4) return false;
  const [u, p, until, sig] = parts;
  return u === userId && p === programId && Number(until) > Date.now() / 1000 && same(sig, sign("edit." + parts.slice(0, 3).join(".")));
}

/** The signed-in person in the group they are working in, or null (signed out, or no group to work in). */
export const getSession = cache(async (): Promise<Session | null> => {
  const acc = await getAccount();
  if (!acc) return null;
  const jar = await cookies();
  // (21 Dec 2026) the group named in the web address (/g/<code>/..., set by the proxy) comes first; otherwise the group
  // this browser last chose. A code this person may not see is ignored here; the group's layout sends them on.
  let fromUrl: string | null = null;
  try { fromUrl = (await headers()).get("x-cadence-group-code"); } catch { /* not in a request */ }
  const wanted = jar.get(GROUP_COOKIE)?.value;
  const choices = await groupsFor(acc);
  const support = async (where: { id: string } | { shortCode: { equals: string; mode: "insensitive" } }): Promise<GroupChoice | null> => {
    const p = await db.program.findFirst({ where: { ...where, archivedAt: null }, include: { system: true } });
    return p ? { programId: p.id, programName: p.name, programCode: urlCode(p.shortCode), systemId: p.systemId, systemName: p.system.name, access: "ADMIN", via: "support" } : null;
  };
  let pick: GroupChoice | null = null, scoped = false;
  if (fromUrl) {
    pick = choices.find((c) => c.programCode === fromUrl) ?? (acc.companyAdmin ? await support({ shortCode: { equals: fromUrl, mode: "insensitive" } }) : null);
    scoped = !!pick;
  }
  pick ??= choices.find((c) => c.programId === wanted) ?? null;
  if (!pick && wanted && acc.companyAdmin) pick = await support({ id: wanted });
  pick ??= choices[0] ?? null;
  if (!pick) return null;
  const m = pick.via === "member" ? await db.membership.findUnique({ where: { programId_userId: { programId: pick.programId, userId: acc.userId } } }) : null;
  return {
    ...acc, programId: pick.programId, programName: pick.programName, programCode: pick.programCode, scoped,
    systemId: pick.systemId, systemName: pick.systemName,
    access: pick.access, participantId: m?.participantId ?? null, systemAdmin: looksAfter(acc, pick.systemId, pick.programId),
    support: pick.via === "support" ? { edit: editIsOn(jar.get(EDIT_COOKIE)?.value, acc.userId, pick.programId) } : null,
  };
});

/** A group's page in that group's web address: groupPath("prog1", "/intervals") → "/g/uamsres/intervals". */
export async function groupPath(programId: string, path: string): Promise<string> {
  const p = await db.program.findUnique({ where: { id: programId }, select: { shortCode: true } });
  return p ? inGroup(path, urlCode(p.shortCode)) : path;
}

/** In a group's frame (its layout): put the group in the address if the request came without it (a bookmark, an old
 *  link, a redirect), and send someone who opened a group they cannot see to the same page in a group they can. */
export async function keepGroupInAddress(s: Session) {
  const h = await headers();
  if (h.has("next-action") || h.get("rsc") === "1") return;            // a save, or a move inside the app: only a page opened afresh
  const asked = h.get("x-cadence-group-code");
  const raw = h.get("x-cadence-path") || "/";
  const u = new URL(raw, "http://x");
  u.searchParams.delete("_rsc");
  const path = u.pathname + (u.searchParams.size ? `?${u.searchParams}` : "");
  if (!asked) redirect(inGroup(path, s.programCode));
  if (asked !== s.programCode) redirect(withMessage(inGroup(path, s.programCode), "error", "You do not have access to that group, so this is your own."));
}

type Opts = {
  /** This server action only reads (a search, a preview): allowed while Cadence support is view-only. */
  readOnlyOk?: boolean;
  /** The page or action where a person signed in with a temporary password chooses their own. */
  tempPasswordOk?: boolean;
};

/** Where a signed-in person goes when they have no group to work in. */
async function noGroup(acc: Account | null): Promise<never> {
  if (!acc) redirect("/login");
  if (acc.companyAdmin) redirect("/company");
  if (acc.systemAdminOf.length) redirect("/system");
  redirect("/login?error=" + encodeURIComponent("Your account does not have access to any group yet. Ask your administrator."));
}

/** Applies the support rules to this request. A company administrator viewing a group with Edit off cannot change
 *  anything: a server action is sent back with a message, and the database refuses any write it tries anyway. */
async function guard(s: Session, opts: Opts) {
  if (s.mustChangePassword && !opts.tempPasswordOk) redirect("/account?first=1");
  const h = await headers();
  // (20 Dec 2026) a save from a page that was showing another group: the browser switched groups in another tab since.
  // Pages stamp each save with their group (components/group-stamp.tsx); nothing is saved, and the page reloads as the
  // group the browser is in now, saying so.
  const pageGroup = h.has("next-action") ? h.get("x-cadence-group") : null;
  if (pageGroup && pageGroup !== s.programId) {
    const was = (await db.program.findUnique({ where: { id: pageGroup }, select: { name: true } }))?.name ?? "another group";
    revalidatePath("/", "layout");                                        // the whole frame, not only the page, shows the group now
    redirect(withMessage(h.get("referer"), "error",
      `Not saved: this page was showing ${was}, but this browser switched to ${s.programName} in another tab or window. Nothing was changed. ` +
      `The page now shows ${s.programName}; switch back to ${was} from the group menu if that is where you meant to make the change.`));
  }
  if (!s.support) return;
  const st = await requestState();
  if (s.support.edit) { st.supportEdit = { userId: s.userId, programId: s.programId }; return; }
  if (!h.has("next-action")) return;
  st.readOnly = true;
  if (!opts.readOnlyOk) redirect(withMessage(h.get("referer"), "error", new ReadOnlyError().message));
}

/** The page the request came from, with a notice or error to show there. Same-site paths only. */
export function withMessage(referer: string | null, kind: "notice" | "error", text: string): string {
  let path = "/intervals";
  try {
    const u = new URL(referer ?? "", "http://x");
    u.searchParams.delete("notice"); u.searchParams.delete("error");
    if (u.pathname.startsWith("/") && !u.pathname.startsWith("//")) path = u.pathname + (u.search || "");
  } catch { /* keep the default */ }
  return `${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}`;
}

export async function requireSession(opts: Opts = {}): Promise<Session> {
  const s = await getSession();
  if (!s) {
    const acc = await getAccount();
    if (acc?.mustChangePassword && !opts.tempPasswordOk) redirect("/account?first=1");
    return noGroup(acc);
  }
  await guard(s, opts);
  return s;
}

/** Group administrators (and system administrators, and Cadence support) edit everything in the group; residents are
 *  sent to their own page. */
export async function requireAdmin(opts: Opts = {}): Promise<Session> {
  const s = await requireSession(opts);
  if (s.access === "RESIDENT") redirect("/me");
  return s;
}

/** Who may decide who can sign in: the same people as requireAdmin (there is one administrator level in a group). */
export async function requireOwner(opts: Opts = {}): Promise<Session> {
  const s = await requireSession(opts);
  if (s.access !== "ADMIN") redirect("/me");
  return s;
}

/** The signed-in person, whether or not they have a group (account pages, consoles). */
export async function requireAccount(opts: Opts = {}): Promise<Account> {
  const acc = await getAccount();
  if (!acc) redirect("/login");
  if (acc.mustChangePassword && !opts.tempPasswordOk) redirect("/account?first=1");
  return acc;
}

/** Cadence staff only. */
export async function requireCompanyAdmin(): Promise<Account> {
  const acc = await requireAccount();
  if (!acc.companyAdmin) redirect("/");
  return acc;
}

/** Whether a system administrator looks after this group (every group of the system, or this one of theirs). */
export function looksAfter(acc: Account, systemId: string, programId: string): boolean {
  return acc.fullSystemAdminOf.includes(systemId) || acc.adminOfGroups.includes(programId);
}

/** Cadence staff, or an administrator of this system. With `group`, one who looks after that group is enough; without it,
 *  the person must look after every group (adding groups, deciding the system's administrators). */
export async function requireSystemAdmin(systemId: string, group?: string): Promise<Account> {
  const acc = await requireAccount();
  if (acc.companyAdmin || acc.fullSystemAdminOf.includes(systemId)) return acc;
  if (group && acc.adminOfGroups.includes(group)) return acc;
  redirect("/system?error=" + encodeURIComponent("Only a system administrator for every group, or Cadence, can do that."));
}

/** Work in another group from now on (checked again on every request). */
export async function chooseGroup(programId: string) {
  (await cookies()).set(GROUP_COOKIE, programId, { httpOnly: true, sameSite: "lax", secure: await isHttps(), path: "/", maxAge: MAX_AGE });
  (await cookies()).delete(EDIT_COOKIE);
}

/** Turn a company administrator's Edit switch on (for EDIT_HOURS) or off, in the group they are in. */
export async function setEdit(userId: string, programId: string, on: boolean) {
  const jar = await cookies();
  if (!on) { jar.delete(EDIT_COOKIE); return; }
  const until = Math.floor(Date.now() / 1000) + EDIT_HOURS * 3600;
  jar.set(EDIT_COOKIE, editCookieValue(userId, programId, until), { httpOnly: true, sameSite: "lax", secure: await isHttps(), path: "/", maxAge: EDIT_HOURS * 3600 });
}

async function isHttps() { return (await siteOrigin()).startsWith("https://"); }

/** The address people use to reach this site, e.g. https://cadence.example.org */
export async function siteOrigin(): Promise<string> {
  // SITE_URL when set (always, on a hosted site): a link in an email must not depend on the Host header a caller sent.
  const fixed = process.env.SITE_URL?.trim().replace(/\/+$/, "");
  if (fixed && /^https?:\/\//.test(fixed)) return fixed;
  const h = await headers();
  const proto = (h.get("x-forwarded-proto") ?? "http").split(",")[0].trim();
  return `${proto}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

export async function startSession(user: { id: string; sessionVersion: number }) {
  const body = ["v1", user.id, user.sessionVersion, Math.floor(Date.now() / 1000)].join(".");
  const https = (await siteOrigin()).startsWith("https://");
  (await cookies()).set(COOKIE, `${body}.${sign(body)}`, { httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: MAX_AGE });
}

export async function endSession() {
  const jar = await cookies();
  jar.delete(COOKIE); jar.delete(GROUP_COOKIE); jar.delete(EDIT_COOKIE);
}

/** The caller's network address, for slowing down password guessing.
 *
 *  Only an address the hosting service itself sets can be trusted. The first entry of X-Forwarded-For is whatever the
 *  caller sent (Render adds to that header rather than replacing it), so a guesser could pick a new "address" for every
 *  try and never reach the per-address limit. In order:
 *   1. the header named by CLIENT_IP_HEADER, when set (for a host that documents its own);
 *   2. True-Client-IP / CF-Connecting-IP, which Render's edge (Cloudflare) sets and overwrites;
 *   3. the last X-Forwarded-For entry, the one added by the proxy in front of the server;
 *   4. X-Real-IP. */
export function addressFrom(h: { get(name: string): string | null }): string | null {
  const clean = (v: string | null | undefined) => (v ?? "").trim().slice(0, 64) || null;
  const own = process.env.CLIENT_IP_HEADER?.trim();
  if (own) return clean(h.get(own)?.split(",").pop());
  return clean(h.get("true-client-ip")) ?? clean(h.get("cf-connecting-ip"))
    ?? clean(h.get("x-forwarded-for")?.split(",").pop()) ?? clean(h.get("x-real-ip"));
}
export async function clientAddress(): Promise<string | null> {
  return addressFrom(await headers());
}

// ───────────────────────────── showing a temporary password ─────────────────────────────
// When a new account's temporary password could not be emailed, the administrator who made the account sees it. It travels
// in a short-lived, encrypted cookie (never in the address bar, never in the database), and is shown only where sign-ins
// are given (Sign-in & access, the Participants list, the consoles), only in the group it was made for, until the
// administrator hides it or 10 minutes pass. (20 Dec 2026: it used to sit in the admin frame and follow the administrator
// onto every page of every group, and each new one replaced the last, so giving three sign-ins in a row left only the third.)
const REVEAL_COOKIE = "cadence_reveal";
const REVEAL_SECONDS = 600, REVEAL_MAX = 6;
export type Reveal = { name: string; email: string; password: string; expires: string; group: string; programId?: string | null; id?: string; at?: number };
const revealKey = () => createHash("sha256").update("reveal." + secret()).digest();

async function writeReveals(list: Reveal[]) {
  const jar = await cookies();
  if (!list.length) { jar.delete(REVEAL_COOKIE); return; }
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", revealKey(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(list), "utf8"), c.final()]);
  const value = [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
  jar.set(REVEAL_COOKIE, value, { httpOnly: true, sameSite: "strict", secure: await isHttps(), path: "/", maxAge: REVEAL_SECONDS });
}
/** Keep a new temporary password to show: one per person (a newer password replaces theirs), the latest few. */
export async function revealOnce(r: Reveal) {
  const list = (await readReveals()).filter((x) => x.email !== r.email);
  list.push({ ...r, programId: r.programId ?? null, id: randomBytes(6).toString("hex"), at: Date.now() });
  await writeReveals(list.slice(-REVEAL_MAX));
}
/** The temporary passwords waiting to be passed on, oldest first (none older than 10 minutes). */
export async function readReveals(): Promise<Reveal[]> {
  const v = (await cookies()).get(REVEAL_COOKIE)?.value;
  const parts = v?.split(".") ?? [];
  if (parts.length !== 3) return [];
  try {
    const [iv, tag, body] = parts.map((p) => Buffer.from(p, "base64url"));
    const d = createDecipheriv("aes-256-gcm", revealKey(), iv);
    d.setAuthTag(tag);
    const got = JSON.parse(Buffer.concat([d.update(body), d.final()]).toString("utf8")) as Reveal | Reveal[];
    const list = Array.isArray(got) ? got : [{ ...got, id: "old", at: Date.now() }];          // a cookie from before 20 Dec 2026
    return list.filter((r) => (r.at ?? 0) > Date.now() - REVEAL_SECONDS * 1000);
  } catch { return []; }
}
/** Hide one temporary password (by its id), or all of them. */
export async function clearReveal(id?: string) {
  if (!id) { (await cookies()).delete(REVEAL_COOKIE); return; }
  await writeReveals((await readReveals()).filter((r) => r.id !== id));
}
