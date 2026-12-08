// The demo-request form on the public landing page: its choices, shared by the form and the server action.
export const DEMO_ROLES = [
  "Chief resident",
  "Program director or associate PD",
  "Program coordinator",
  "Attending or department leadership",
  "Staffing company",
  "Other",
] as const;

export const PLANS = [
  { id: "program", name: "Residency program" },
  { id: "system", name: "Health system" },
  { id: "staffing", name: "Staffing group" },
] as const;

export const planName = (id: string | null | undefined) => PLANS.find((p) => p.id === id)?.name ?? "Not sure yet";

export type DemoFields = { name: string; email: string; role: string; organization: string; people: string; plan: string; message: string };
export type DemoState = { sent?: string; error?: string; fields?: DemoFields };
