"use server";
// Demo requests from the public landing page, and Cadence staff marking them handled in the company console.
import { revalidatePath } from "next/cache";
import { requireCompanyAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { DEMO_ROLES, PLANS, type DemoFields, type DemoState } from "@/lib/demo";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function requestDemo(_prev: DemoState, fd: FormData): Promise<DemoState> {
  const f = (k: string) => String(fd.get(k) ?? "").trim();
  const fields: DemoFields = { name: f("name"), email: f("email").toLowerCase(), role: f("role"), organization: f("organization"),
    people: f("people"), plan: f("plan"), message: f("message") };
  const no = (error: string): DemoState => ({ error, fields });
  if (f("website")) return { sent: fields.email };                       // a field only robots fill in: say thanks, keep nothing

  if (!fields.name || fields.name.length > 120) return no("Enter your name.");
  if (!EMAIL.test(fields.email) || fields.email.length > 200) return no("Enter an email address we can reply to, like you@hospital.org.");
  if (!(DEMO_ROLES as readonly string[]).includes(fields.role)) return no("Choose your role.");
  if (!fields.organization || fields.organization.length > 160) return no("Enter your program or organization.");
  const people = fields.people ? Number(fields.people) : null;
  if (people !== null && (!Number.isInteger(people) || people < 1 || people > 100000)) return no("People you schedule should be a whole number, like 45.");
  const plan = PLANS.some((p) => p.id === fields.plan) ? fields.plan : null;
  if (fields.message.length > 2000) return no("Keep the note under 2,000 characters.");

  const hourAgo = new Date(Date.now() - 3600_000), dayAgo = new Date(Date.now() - 86400_000);
  const [mine, lastHour] = await Promise.all([
    db.demoRequest.count({ where: { email: fields.email, createdAt: { gte: dayAgo } } }),
    db.demoRequest.count({ where: { createdAt: { gte: hourAgo } } }),
  ]);
  if (mine >= 3) return { sent: fields.email };                          // already have it: no duplicates
  if (lastHour >= 60) return no("Too many requests are arriving right now. Try again in an hour.");

  await db.demoRequest.create({ data: { name: fields.name, email: fields.email, role: fields.role, organization: fields.organization,
    peopleCount: people, plan, message: fields.message || null } });
  revalidatePath("/company");
  return { sent: fields.email };
}

export async function setDemoHandled(id: string, handled: boolean) {
  await requireCompanyAdmin();
  await db.demoRequest.update({ where: { id }, data: { handledAt: handled ? new Date() : null } });
  revalidatePath("/company");
}
