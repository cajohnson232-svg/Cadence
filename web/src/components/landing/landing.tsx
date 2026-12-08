// The public landing page: what Cadence does, how it works, plans (no prices yet), and a demo request.
// Shown at / to anyone not signed in, and always at /welcome.
import "@fontsource-variable/archivo/wdth.css";
import "./landing.css";
import Link from "next/link";
import { DemoForm } from "./demo-form";
import { PLANS } from "@/lib/demo";

type Kind = "d" | "e" | "n" | "a" | "";
const SHIFT = { d: ["Day", "7a–3p"], e: ["Eve", "3p–11p"], n: ["Night", "11p–7a"], a: ["Off", "asked"] } as const;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// a week that keeps the rules: no day straight after a night, forward rotation, a request off honoured
const WEEK: { who: string; pgy: string; row: Kind[] }[] = [
  { who: "Okafor", pgy: "PGY-2", row: ["d", "d", "a", "e", "e", "", ""] },
  { who: "Lin", pgy: "PGY-3", row: ["n", "n", "n", "", "", "d", "d"] },
  { who: "Patel", pgy: "PGY-1", row: ["e", "", "d", "d", "", "n", "n"] },
  { who: "Kim", pgy: "PGY-2", row: ["", "e", "e", "", "d", "d", ""] },
  { who: "Brooks", pgy: "PGY-1", row: ["d", "", "", "n", "n", "n", ""] },
  { who: "Reyes", pgy: "Peds R2", row: ["", "d", "", "d", "e", "", "e"] },
];

function ScheduleBoard() {
  return (
    <figure className="lp-board" aria-label="Example: a week of ED shifts for six residents, built by Cadence">
      <div className="lp-board-head">
        <div><div className="lp-board-title">Week 1, Block 7</div><div className="lp-board-sub">Generated in 58 seconds</div></div>
        <div className="lp-legend" aria-hidden="true"><span><i style={{ background: "var(--lp-day)" }} />Day</span><span><i style={{ background: "var(--lp-evening)" }} />Evening</span><span><i style={{ background: "var(--lp-night)" }} />Night</span></div>
      </div>
      <div className="lp-grid" aria-hidden="true">
        <div />
        {DAYS.map((d) => <div key={d} className="lp-dayname">{d}</div>)}
        {WEEK.map((r, ri) => [
          <div key={r.who} className="lp-who">{r.who}<small>{r.pgy}</small></div>,
          ...r.row.map((k, di) => (
            <div key={r.who + di} className="lp-cell">
              {k && <div className={`lp-shift ${k === "a" ? "asked" : k}`} style={{ animationDelay: `${250 + (di * WEEK.length + ri) * 45}ms` }}>
                {SHIFT[k][0]}<span>{SHIFT[k][1]}</span></div>}
            </div>
          )),
        ])}
      </div>
      <ul className="lp-checks" style={{ listStyle: "none", padding: undefined }}>
        <li>60 hours or less in any 7 days</li>
        <li>Rest after every shift</li>
        <li>Nights in a row capped</li>
        <li>Request off honoured</li>
      </ul>
    </figure>
  );
}

const STEPS = [
  ["Describe your rules", "Type a rule the way you'd say it to a co-chief. Cadence reads it back in plain terms, and nothing counts until you confirm it."],
  ["Collect time off", "Residents request days off from their own page, within the allowance and deadline you set. Vacation and academic days are already blocked."],
  ["Generate", "Choose quick, standard or thorough. Cadence fills every shift, balances nights and sites, and names the reason for any shift it can't fill."],
  ["Publish, then swap", "Everyone sees their shifts and gets a calendar link for their phone. Swaps are checked against every rule before you approve them."],
];

const FEATURES = [
  ["Fix a schedule in a sentence", "“Kim needs Jan 15 off.” Cadence asks why, makes the change without breaking a rule, and offers to keep the reason as a rule for next block."],
  ["Every site, every level", "Several hospitals, pods, PGY levels and off-service rotators in one schedule, with each person's share of each site kept where you set it."],
  ["Review before anyone sees it", "Check the draft by person, by shift or as a calendar, with an independent rule check. Print it, or download a spreadsheet."],
  ["Swaps that don't need you to check the math", "Residents pick from swaps that already keep every rule. You approve, and everyone's calendar updates."],
];

const PLAN_DETAILS: Record<string, { for: string; items: string[] }> = {
  program: { for: "One residency, scheduling its own emergency department.", items: ["All residents, including off-service rotators", "Rules written in plain English", "Schedule fixes by conversation", "Swaps, requests off and calendar links", "Group administrators"] },
  system: { for: "Several groups that share hospitals: residents, attendings, pediatrics.", items: ["Everything in Residency program", "Separate rules and schedules for each group", "System administrators, for every group or chosen ones", "Start a new group from another's setup"] },
  staffing: { for: "Staffing companies scheduling emergency departments across many sites.", items: ["Everything in Health system", "Many systems and sites under one company", "Support that can open any group when you need help"] },
};

export function Landing({ plan }: { plan?: string }) {
  return (
    <div className="lp">
      <header className="lp-wrap lp-nav">
        <Link href="/" className="lp-logo" aria-label="Cadence home">
          <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#0f6e6e" /><path d="M21.5 11.2a7 7 0 1 0 0 9.6" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" /></svg>
          Cadence
        </Link>
        <nav className="lp-navlinks" aria-label="Page sections"><a href="#how">How it works</a><a href="#pricing">Pricing</a></nav>
        <div className="lp-navbtns">
          <Link href="/login" className="lp-btn lp-btn-quiet lp-btn-sm">Log in</Link>
          <a href="#demo" className="lp-btn lp-btn-primary lp-btn-sm lp-nav-demo">Request a demo</a>
        </div>
      </header>

      <main>
        <section className="lp-wrap lp-hero">
          <div>
            <h1 className="lp-h1">The ED schedule, made in minutes instead of weekends.</h1>
            <p className="lp-lede" style={{ marginTop: 22 }}>
              Cadence builds your residency&apos;s emergency department schedule from your own rules: duty hours, nights in a row,
              rest after shifts, sites, vacation and requests off. Every hard rule holds, in the first draft and in every swap after it.
            </p>
            <div className="lp-hero-ctas">
              <a href="#demo" className="lp-btn lp-btn-primary">Request a demo</a>
              <a href="#pricing" className="lp-btn lp-btn-quiet">See pricing</a>
            </div>
            <p className="lp-signin-line">Already scheduling with Cadence? <Link href="/login" style={{ fontWeight: 650 }}>Log in</Link></p>
          </div>
          <ScheduleBoard />
        </section>

        <section id="how" className="lp-band lp-section">
          <div className="lp-wrap">
            <h2 className="lp-h2">From rules to a published schedule in four steps</h2>
            <ol className="lp-steps" style={{ listStyle: "none", padding: 0 }}>
              {STEPS.map(([t, d], i) => (
                <li key={t} className="lp-step"><div className="lp-step-n" aria-hidden="true">{i + 1}</div><h3 className="lp-h3">{t}</h3><p>{d}</p></li>
              ))}
            </ol>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap">
            <div className="lp-split">
              <div>
                <h2 className="lp-h2">Rules in plain English, confirmed before they count</h2>
                <p className="lp-body" style={{ marginTop: 18 }}>
                  No rule builders or spreadsheets of constraints. Say what your program needs. Cadence turns it into a rule, reads it back,
                  and waits for you to confirm it. Your exact words are kept with the rule, so anyone can see why it exists.
                </p>
              </div>
              <div className="lp-chat" aria-label="Example: describing a rule to Cadence">
                <div className="lp-msg lp-msg-you">PGY-1s shouldn&apos;t work more than three nights in a row.</div>
                <div className="lp-msg lp-msg-cadence">
                  <b>Cadence reads it back</b>
                  <ul className="lp-readback">
                    <li><span>Who</span><span>PGY-1 residents</span></li>
                    <li><span>Limit</span><span>At most 3 Night shifts on consecutive days</span></li>
                    <li><span>Type</span><span>Hard rule: never broken</span></li>
                  </ul>
                  <div className="lp-chat-btns" aria-hidden="true"><span>Confirm and publish</span><span>Confirm as a draft</span></div>
                </div>
              </div>
            </div>
            <div className="lp-features">
              {FEATURES.map(([t, d]) => <div key={t}><h3 className="lp-h3">{t}</h3><p>{d}</p></div>)}
            </div>
          </div>
        </section>

        <section className="lp-band lp-section">
          <div className="lp-wrap">
            <div className="lp-origin">
              <h2 className="lp-h3" style={{ fontSize: "1.4rem" }}>Built by an EM scheduling chief</h2>
              <p style={{ marginTop: 10 }}>
                Cadence started as the tool its founder needed to staff every shift of a busy emergency department, rotating pediatric
                residents included. It&apos;s built around how ED schedules actually break, and what a chief does at 11pm to fix them.
              </p>
            </div>
          </div>
        </section>

        <section id="pricing" className="lp-section">
          <div className="lp-wrap">
            <h2 className="lp-h2">Plans for how you staff</h2>
            <p className="lp-body" style={{ marginTop: 16 }}>Pricing depends on how many people you schedule. Tell us about your program and we&apos;ll send you a quote.</p>
            <div className="lp-plans">
              {PLANS.map((p) => (
                <div key={p.id} className="lp-plan" data-testid={`plan-${p.id}`}>
                  <h3 className="lp-h3" style={{ fontSize: "1.35rem" }}>{p.name}</h3>
                  <p className="lp-plan-for">{PLAN_DETAILS[p.id].for}</p>
                  <div className="lp-plan-price">Custom quote<small>Based on the people you schedule</small></div>
                  <ul>{PLAN_DETAILS[p.id].items.map((i) => <li key={i}>{i}</li>)}</ul>
                  <a href={`/?plan=${p.id}#demo`} className="lp-btn lp-btn-quiet">Get a quote</a>
                </div>
              ))}
            </div>
            <p className="lp-included">Every plan includes the scheduling engine, the independent rule check, printable calendars and spreadsheet downloads.</p>
          </div>
        </section>

        <section id="demo" className="lp-demo lp-section">
          <div className="lp-wrap lp-split" style={{ alignItems: "start" }}>
            <div>
              <h2 className="lp-h2">See Cadence with your own rules</h2>
              <p className="lp-body" style={{ marginTop: 18 }}>
                Tell us about your program. We&apos;ll walk you through building a block with rules like yours, and answer questions about
                getting your residents set up.
              </p>
            </div>
            <DemoForm plan={plan} />
          </div>
        </section>
      </main>

      <footer className="lp-wrap lp-foot">
        <span>© {new Date().getFullYear()} Cadence</span>
        <nav aria-label="Footer"><a href="#pricing">Pricing</a><a href="#demo">Request a demo</a><Link href="/login">Log in</Link></nav>
      </footer>
    </div>
  );
}
