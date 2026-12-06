// Sending email. Off until the hosting service has these settings (never in the code or on GitHub):
//   EMAIL_PROVIDER  resend | postmark          (log = write to EMAIL_LOG_FILE instead; development and tests only)
//   EMAIL_API_KEY   the provider's API key / server token
//   EMAIL_FROM      the sending address, e.g. "Cadence <no-reply@your-domain.com>" (the domain must be verified there)
// Until then nothing is emailed: notifications still appear in the app, and a new person's temporary password is shown
// once to the administrator who created the account.
import { appendFile } from "node:fs/promises";

export type Mail = { to: string; subject: string; text: string };
export type Sent = { ok: true } | { ok: false; error: string };

const provider = () => (process.env.EMAIL_PROVIDER ?? "").trim().toLowerCase();

export function emailConfigured(): boolean {
  const p = provider();
  if (p === "log") return process.env.NODE_ENV !== "production" && !!process.env.EMAIL_LOG_FILE;
  return (p === "resend" || p === "postmark") && !!process.env.EMAIL_API_KEY?.trim() && !!process.env.EMAIL_FROM?.trim();
}

async function post(url: string, headers: Record<string, string>, body: object): Promise<Sent> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    if (r.ok) return { ok: true };
    return { ok: false, error: `${r.status} ${(await r.text().catch(() => "")).slice(0, 300)}` };
  } catch (e) {
    return { ok: false, error: (e as Error).message.slice(0, 300) };
  }
}

export async function sendEmail(m: Mail): Promise<Sent> {
  if (!emailConfigured()) return { ok: false, error: "Email is not set up on this server." };
  const key = process.env.EMAIL_API_KEY?.trim() ?? "", from = process.env.EMAIL_FROM?.trim() ?? "";
  switch (provider()) {
    case "resend":
      return post("https://api.resend.com/emails", { authorization: `Bearer ${key}` }, { from, to: [m.to], subject: m.subject, text: m.text });
    case "postmark":
      return post("https://api.postmarkapp.com/email", { "x-postmark-server-token": key }, { From: from, To: m.to, Subject: m.subject, TextBody: m.text, MessageStream: "outbound" });
    case "log":
      await appendFile(process.env.EMAIL_LOG_FILE!, JSON.stringify({ at: new Date().toISOString(), ...m }) + "\n");
      return { ok: true };
    default:
      return { ok: false, error: "Unknown EMAIL_PROVIDER." };
  }
}
