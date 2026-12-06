// State that lives for one request only: whether this request may write to the database, and whether its writes are
// Cadence support work that must be logged. Set by the session checks in auth.ts, read by the database client (db.ts).
//
// Kept against the request's own headers object, which Next.js gives every page render and server action and keeps
// the same for the whole request. Outside a request (scripts, tests) there is no such object: nothing is blocked or logged.
import { headers } from "next/headers";

export type RequestState = {
  /** A company administrator is looking at a customer's group with Edit off, and this request is a server action. */
  readOnly: boolean;
  /** A company administrator has Edit on in this group: every write is logged to SupportLog and marked in AuditLog. */
  supportEdit: { userId: string; programId: string } | null;
};

const states = new WeakMap<object, RequestState>();
const none = (): RequestState => ({ readOnly: false, supportEdit: null });

export async function requestState(): Promise<RequestState> {
  let h: object;
  try { h = await headers(); } catch { return none(); }
  let st = states.get(h);
  if (!st) { st = none(); states.set(h, st); }
  return st;
}

export class ReadOnlyError extends Error {
  constructor() { super("View-only: turn on Edit (the bar at the top of the page) to make changes in this group."); }
}
