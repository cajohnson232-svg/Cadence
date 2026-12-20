// The plain-English read-back of the two general rules ("count" and "sequence"), generated from the rule itself, never
// written by the AI: if the AI misread what was asked, this sentence shows it. Shared by the browser and the server.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export type Match = {
  category_ids?: string[]; institution_ids?: string[]; shift_ids?: string[]; nights?: boolean; weekdays?: number[]; weekend?: boolean;
  start_from?: string; start_to?: string; min_hours?: number; max_hours?: number;
};
const DAYS = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
const plural = (n: number, one: string, many = one + "s") => (n === 1 ? one : many);
const days = (wd: number[]) => {
  const s = [...wd].sort();
  if (s.join() === "0,1,2,3,4") return "on weekdays";
  if (s.join() === "5,6") return "on weekends";
  return "on " + s.map((d) => DAYS[d]).join(", ").replace(/, ([^,]*)$/, " and $1");
};

/** "night shifts on Sundays at MHH", "Day or Evening shifts starting 18:00–03:00, 10h or longer", or just "shifts". */
export function describeMatch(f: Match | undefined, names: Record<string, string>, n = 2): string {
  const m = f ?? {};
  const look = (ids?: string[]) => (ids ?? []).map((i) => names[i] ?? i);
  const parts: string[] = [];
  const shiftNames = look(m.shift_ids);
  let noun = plural(n, "shift");
  if (shiftNames.length) noun = `${shiftNames.join(" or ")} ${noun}`;
  else if (m.category_ids?.length) noun = `${look(m.category_ids).join(" or ")} ${noun}`;
  const named = shiftNames.length || m.category_ids?.length;
  if (m.nights === true && !named) noun = `night ${noun}`;
  if (m.nights === false) noun = named ? `${noun} (not nights)` : `non-night ${noun}`;
  if (m.institution_ids?.length) parts.push(`at ${look(m.institution_ids).join(" or ")}`);
  if (m.weekdays?.length) parts.push(days(m.weekdays));
  if (m.weekend === true) parts.push("on weekends");
  if (m.weekend === false) parts.push("on weekdays");
  if (m.start_from || m.start_to) parts.push(`starting ${m.start_from ?? "00:00"}–${m.start_to ?? "24:00"}`);
  const len: string[] = [];
  if (m.min_hours) len.push(`${m.min_hours}h or longer`);
  if (m.max_hours) len.push(`up to ${m.max_hours}h`);
  return [noun, ...parts].join(" ") + (len.length ? `, ${len.join(" and ")}` : "");
}

const SPAN: Record<string, string> = { window: "in the interval", week: "in each week (Mon–Sun)", weekend: "on each weekend", day: "on each day" };
const PERIOD: Record<string, [string, string]> = { week: ["week", "weeks"], weekend: ["weekend", "weekends"], day: ["day", "days"] };
const EVENT: Record<string, string> = { vacation: "vacation", academic: "academic time", time_off: "time off (vacation or a required day off)", request_off: "a day requested off" };

/** The whole rule in one sentence. */
export function describeGeneral(template: string, p: Any, names: Record<string, string>): string | null {
  if (template === "count") {
    const n = Number(p.n), most = p.op === "min" ? "At least" : "At most", unit = p.unit ?? "shifts", per = p.per ?? "window";
    const span = (per === "rolling" ? `in any ${p.days} ${plural(Number(p.days), "day")} in a row` : SPAN[per]) + (p.only_with_vacation ? ", for anyone with vacation during the interval" : "");
    if (unit === "shifts") return n === 0 && p.op !== "min" ? `No ${describeMatch(p.match, names, 1)} ${span}` : `${most} ${n} ${describeMatch(p.match, names, n)} ${span}`;
    if (unit === "hours") return `${most} ${n} ${plural(n, "hour")} of ${describeMatch(p.match, names)} ${span}`;
    const [one, many] = PERIOD[per] ?? ["period", "periods"];
    const m = per === "weekend" && p.match?.weekend === true ? { ...p.match, weekend: undefined } : p.match;   // "weekend" is already said
    if (unit === "periods_on") return `Works ${describeMatch(m, names)} on ${most.toLowerCase()} ${n} ${plural(n, one, many)} in the interval`;
    return `${most} ${n} ${plural(n, one, many)} with no ${describeMatch(m, names, 1)} in the interval`;
  }
  if (template === "sequence") {
    const k = Number(p.within ?? 1), when = k === 1 ? (p.direction === "before" ? "the day before" : "the day after") : `within ${k} days ${p.direction === "before" ? "before" : "after"}`;
    const first = p.first?.event ? EVENT[p.first.event] ?? p.first.event : `a ${describeMatch(p.first?.match, names, 1)}`;
    return `No ${describeMatch(p.then, names, 1)} ${when} ${first}`;
  }
  // rotation roles (17 Dec 2026)
  const nm = (id: string) => names[id] ?? id ?? "?";
  if (template === "share_of_shifts")
    return `${p.op === "max" ? "At most" : "At least"} ${p.pct ?? "?"}% of their shifts are ${describeMatch(p.match, names)}`;
  if (template === "site_by_days")
    return `Works at ${nm(p.first_institution_id)} for the first ${p.first_pct ?? "?"}% of the interval's calendar days, then at ${nm(p.then_institution_id)}`;
  if (template === "interval_days_off") {
    const what = p.days != null ? `${p.days} calendar ${plural(Number(p.days), "day")}` : `${p.pct ?? "?"}% of the calendar days`;
    const more = p.plus_days ? ` and the ${Number(p.plus_days) === 1 ? "day" : `${p.plus_days} days`} ${p.part === "last" ? "before" : "after"} ${p.days != null ? "them" : "it"}` : "";
    return `Off for the ${p.part === "last" ? "last" : "first"} ${what} of the interval${more}` + (p.part === "last" && p.except_last_day ? ", except its last day (which they can work)" : "");
  }
  if (template === "rotation_boundary") {
    const cats = (p.category_ids ?? []).map(nm);
    const what = cats.length ? `${cats.join(" or ")} shift` : "shift";
    return p.when === "day_after_end" ? `No ${what} on the day after this role's interval ends` : `No ${what} on the day before this role's interval begins`;
  }
  return null;
}
