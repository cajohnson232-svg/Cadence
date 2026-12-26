# Cadence web app

The admin and resident screens that collect everything the scheduling engine needs for an
interval. Admin first; the resident page is a working first version.

## Stack (and why)

Your spec gave the stack as an example and asked for the simplest conventional option:

| Choice | Note |
|---|---|
| Next.js 16 (App Router) + React 19 + TypeScript | Server components for lists, server actions for saves |
| PostgreSQL + Prisma 7 | `prisma/schema.prisma` is the data model; the client uses Prisma's pg driver adapter |
| Tailwind CSS 4 | |
| shadcn-style components | `src/components/ui/*` are hand-written in the shadcn pattern (cva + tailwind-merge). The shadcn CLI could not be used here because its registry was outside the allowed network; `npx shadcn add ...` can replace them later without touching the screens |
| Sign-in | Built in (15 Nov 2026): email and password, by invitation only. No outside sign-in service. Details under "Sign-in and access" |
| Plain-English input | Claude (Anthropic API) when `ANTHROPIC_API_KEY` is set; otherwise a built-in keyword reader. Details under "Claude in the app" |

## Run it

**To put it online, follow `DEPLOY.md` in the folder above this one.** What follows is for running it on your own machine.

    cp .env.example .env                  # set DATABASE_URL to an empty PostgreSQL database, and SESSION_SECRET to a long random value
    npm install
    npx prisma generate
    pip install -r ../requirements.txt    # the scheduling engine's Python packages (NumPy, SciPy; OR-Tools optional)
    npm run db:reset                      # LOCAL ONLY: wipes the database, builds the tables, loads the demo program
    npm run dev                           # http://localhost:3000

After `npm run db:reset` the three demo people can sign in with the password `cadence-demo-2027`:
`coordinator@example.org` (group administrator), `nguyen@example.org` and `adams@example.org` (residents).
That password exists only on a database built by this command on your own machine.

For a database you want to keep, use `npm run db:migrate` instead of the reset: it applies only the migrations
the database has not had yet and never removes data. A hosted site runs it by itself every time it starts.
Then open the site and it takes you through first-time setup.

The app starts the scheduling engine itself, so the engine has to be on the same machine: by default it looks for
`run.py` in the folder above this one (how the package is laid out) and runs it with `python3`. `ENGINE_DIR` and
`ENGINE_PYTHON` in `.env` change that.

## Screens

**Landing page** (7 Dec 2026). The site's main address shows a public page to anyone not signed in: what Cadence does,
how it works, the three plans (Residency program, Health system, Staffing group; "Custom quote", no prices yet), and a
demo-request form. **Log in** is in the header and under the headline; **Pricing** and **See pricing** scroll to the
plans; **Get a quote** picks that plan in the form. A request is saved (`DemoRequest`) and listed in the Company console;
nothing is emailed. A hidden field turns away robots, the same email is kept at most 3 times a day, and the form stops
taking requests after 60 in an hour. Signed-in people still go straight to their schedules; `/welcome` shows the page
to anyone. A site nobody has set up still sends its first visitor to setup. Search engines may list the main address
and nothing else (`robots.txt`). Files: `src/components/landing/`, `src/app/demo-actions.ts`, migration `0011_demo_requests`.

**Calendar** (8 Dec 2026; `/calendar` in the admin menu, `/me/calendar` for residents, linked from their page and header).
Published schedules only, as a month-style grid (a list of days on a phone):

* **My group** or **Whole system**. Everyone in a system can see every group's published shifts. Hospitals are matched
  across groups by short code, so the residents' and attendings' MHH are one MHH. Other systems are never shown.
* **Month** (previous, next, this month) or **Interval** (any published interval in view; opens on the one under way).
* Filters: hospital (one hospital = that institution's schedule), shift type, individual shifts, role, group, only
  chosen people, open places on or off; **Clear filters**.
* **Highlight**: click any name, or type one, to colour that person's shifts (each person their own colour, with their
  number of shifts in view); **Fade everyone else**. A resident's "See everyone's shifts" link opens with them highlighted.
* Filters and highlights are kept in the address, so a view can be bookmarked or sent, and they carry across months.
  **Print** prints the calendar as shown.

Files: `src/lib/published-calendar.ts` (what is shown and who may see it), `src/components/published-calendar.tsx`,
`src/components/calendar-page.tsx`, `src/components/resident-shell.tsx`.

**Import people** (9 Dec 2026; **Import from a spreadsheet** on Participants, `/import/people`). Upload an .xlsx or
.csv, or paste rows copied from a spreadsheet. Any tab with a header row holding a name column ("Name", "Faculty",
or "First name" and "Last name") and an "Email" column is offered; a phone column is used if there is one. Names may
be "Last, First" or "First Last"; emails are stored in lower case; 10-digit phone numbers become 713-555-0100. Blank
rows and repeated header rows are skipped; rows with no email, a bad email, a one-word name or an email already used
higher up are listed with the reason and left out. Everyone is shown before anything is added, and people already in
the group (same email) are skipped. Choose one of the group's roles or type a new one. **Only participants are made:
no sign-ins and no notifications**; give sign-ins later from Sign-in & access. Recorded in the audit log. Files:
`src/lib/people-import.ts`, `src/app/import-actions.ts`, `src/components/import-people.tsx`.

Left navigation, grouped as in the spec:

* **Setup**: Institutions (with areas), Roles (with shift eligibility), Participants, Shifts (with the role grid), Shift categories
* **Schedule**: Intervals, Assignments (one page per participant and interval), Special Staffing Days
* **Time Off & Preferences**: Academic Days (with weekly changes, dates it does not happen and personal exceptions), Vacation, Requests Off
* **Rules**: Rules (one list, hard and soft), Other Restrictions (plain English)
* Program settings

Every list has search and filters; every entity has a create/edit form; anything still referenced is
archived instead of deleted and can be restored.

**Sign-in and access** (added 15 Nov 2026):

* **By invitation only.** Nobody can create their own account. Since 6 Dec 2026 a new participant or administrator gets
  a temporary password (emailed when email is set up, otherwise shown once to whoever made the account); an
  administrator can also make a one-time link on the Sign-in & access screen. Either way the person chooses their own
  password.
* **Three access levels** (named this way since 11 Dec 2026), chosen per person on Sign-in & access:
  **Participant** (sees their own schedule and page, asks for time off and swaps; stored as `RESIDENT`), **Group
  Administrator** (setup and schedules for this group only, including who has access; `ADMIN`), and **System
  Administrator** (the same for every group in the system, plus adding groups and choosing their administrators; a
  `SystemAdmin` row). Only a System Administrator for every group, or Cadence with Edit on, can give or take away System
  Administrator; nobody can take away their own; the system keeps at least one for every group. Participant needs a
  participant record in the group. System Administrators who look after the group are listed there even when they
  are not members of it. Cadence company administrators sit above all three (see "Company, systems and groups").
* **Passwords** are at least 10 characters, with very common ones and ones built on the person's email refused.
  They are stored only as a salted scrypt result.
* **Links** work once. An invitation lasts 7 days, a password reset 24 hours. Only a fingerprint of a link is
  stored, so it is shown once, when made. Making a new link cancels the previous one.
* **Wrong passwords:** five in 15 minutes lock that email address for 15 minutes; thirty from one network
  address lock that address. A wrong password, an unknown email and a switched-off account all get the same
  answer.
* **Sessions** last 30 days. Changing or resetting a password, or an administrator switching a sign-in off,
  signs the person out everywhere at once.
* **Guard rails:** the last administrator who can sign in cannot be demoted, switched off or removed, and
  nobody can remove their own administrator access.
* **First-time setup** (`/setup`) creates the first administrator and the program, starting from the demo
  program or an empty one. It needs the server's `SETUP_KEY` and closes for good once anybody can sign in.
* **Start over** (Program settings, administrators only) removes everything in the program and puts back an
  empty one. It asks for the program's name typed out.
* **Your account** (every signed-in person): change password, sign out everywhere.
* Invitations, resets, access changes, password changes and start-over are written to the audit log.

**Assignments** (reorganised 17 Nov 2026). The tab lists participants, with search, a role filter, sorting by
last or first name, and which of the latest intervals each person is assigned to. A participant's page has an
interval picker; below it, for that interval:

* **Summary.** Shift counts and eligible shifts come from the role (counts set on old assignments were cleared when
  this version was installed). Adjustments are added to the role's numbers. Assignments cover the whole interval.
* **Institutions.** With more than one, the share of shifts at each is required and must add up to 100%; the
  schedule aims for it and counts it as met within one shift either way (a soft goal, third in priority). Optional
  "only from / only until" dates per institution (for example two weeks at each); without dates, either one at any time.
* **Adjustments** (moved here from Time Off & Preferences): extra shifts or a reduction, reason optional.
* **Required time off** (since 12 Dec 2026): one span, from a start date and time to an end date and time, with an
  optional reason. Always enforced: no shift that overlaps it, even by a minute (the engine gets a window for the first
  day, whole days between and a window for the last day). Entries made before then keep their meaning: whole days stay
  day-based (a night shift the evening before is still allowed); single-day time windows were converted to spans by
  migration `0013` (one passing midnight ends the next day).
  * **Specific shifts on/off**: choose a day, then for any shift that runs that day whether they must work it or cannot
    (at most one to work per day). Refused when it cannot be met: a shift that does not run that day, one their role or
    institutions do not allow, or one on vacation or during their required time off. Sent to the engine as its
    "require" and "forbid" settings; the rule check names them ("set not to work Day GP that day (specific shifts
    on/off)"). Stored in `ShiftOnOff`.
* **No nights** (always enforced) and **notes** for the record. Notes are shown with the compiled rules.
* **Personal academic days** are no longer added (Required time off does the same). Ones made before 12 Dec 2026 still
  apply and are listed under "Earlier personal academic days", where they can be removed.

**Roles on interval assignments, role institutions and rules, the intervals before and after, archived intervals
(16 Dec 2026).**
* **A role per interval, on the assignment.** A person's role is no longer on their profile (the participant form, the
  people import and the profile have none). It is chosen on each interval assignment (**Assignments** → a person → an
  interval → **Role**), so someone can be PGY-1 in one block and a rotator in the next. Assigning someone asks for the
  role, starting from the one on their nearest earlier assignment. The role sets the number of shifts or hours, the shifts
  they can work (the role grid), their institutions and the role's rules for that interval. Everywhere else asks "which
  role?" the same way (`src/lib/roles.ts`): for an interval, the role on the assignment covering most of it (one role per
  person per interval; compile warns if assignments in one interval have different roles); on a date (the calendar's role
  filter, academic days, calendar feeds), the role on that day; and for lists not about one interval (participants,
  rules, sign-in & access), the current one (today's assignment, else the most recent, else the next). Migration 0022
  gave every existing assignment the person's role as it was; the old column is kept, unused.
* **A role's institutions.** On a role's page, **Institutions**: tick its institutions with a default share of shifts at
  each (adding up to 100% with two or more). **Institution defined by role** sets the one institution where the role grid
  gives the role eligible shifts (refused when it has shifts at two). New assignments start with the role's institutions
  and shares; an assignment may change the split, but only among the role's institutions, and a one-institution role
  fixes it (only dates there can be set). A role with none may be at any institution, as before. Changing a role's
  institutions says how many assignments in unpublished intervals no longer fit; **Apply to their assignments** resets
  those to the role's (published intervals are left alone). Compile warns about any assignment outside its role's
  institutions. (`RoleInstitution`; `src/lib/role-institutions.ts`, `src/app/role-actions.ts`.)
* **A role's own rules.** On a role's page, **Rules for *role***: its hard and soft rules (rules whose Applies to is that
  role), each opening the rule's page, and the AI conversation to add one. A rule made there is always for that role,
  whatever is said (the AI is told so; scope and target are fixed on the answer and again on save), and saving returns
  to the role's page. Number of shifts or hours per interval stays on the role as before.
* **The intervals before and after.** Generating an interval now also uses:
  - **the next interval's published schedule**: its shifts in the first 7 days after the interval are sent as fixed
    shifts (`following`), like the previous interval's last week. Days in a row, rest (a shift too close before one of
    them cannot be worked), hours in 7 days, the 24 hours off in 7, and the personal rules that look across days (days or
    nights in a row, a night then a day, sequences, rest) run across the end of the interval as they already ran across
    its start;
  - **the roles people have before and after**, when not their role now: that role's limits (days in a row, hours in 7
    days, rest) and its personal rules that reach across (days or nights in a row, a night then a day, sequences between
    shifts, rest between shifts, hours in 7 days; hard or soft) hold, on top of this role's, on the windows or pairs of
    shifts that take in a shift actually worked on that side (`edge` in the engine input). Rules about a whole interval
    (counts, weekends, nights per interval, minimums) stay with their own interval.
  The compiled rules list both ("Next interval", "Roles before and after"). Neither is part of the "inputs changed"
  fingerprint (like other groups' shifts), so publishing the next interval does not make this one look out of date.
  The engine and its independent checker agree on 4,270 random schedules with shifts and roles on both sides
  (`tests/test_cross_interval.py`). (Engine: `Problem.after_days`, `R_side`, `week_cap`, `max_run_side`, `edge_rules`,
  `rest_need`; `model.py`; `validator.py`.)
* **Archiving an interval.** **Archive** on an interval's page takes it off the Intervals list (Show archived lists it
  again), the Assignments columns and the interval pickers; **Restore to the list** puts it back. Nothing else changes:
  its published schedule stays on the calendar, people's pages, calendar feeds, swaps and history. (`Interval.archivedAt`.)

**The group in the web address (21 Dec 2026).** A group's pages live at `/g/<group code>/...` (the group's short code in
lower case), e.g. `/g/uamsres/intervals`. `src/proxy.ts` serves `/g/<code>/intervals` as `/intervals` with the code in a
request header, and `getSession` works in that group (if the person may see it; otherwise the group's frame sends them to
their own, saying so). So each tab stays in the group its address names whatever another tab does, both can save at once,
and an address can be shared. Links (`components/glink.tsx`, used in place of `next/link`), the router hooks
(`useGroupRouter`) and server redirects (`lib/nav.ts`, used in place of next/navigation's `redirect`) keep the group; an
address without one (a bookmark, an old link) opens the group last chosen and puts it in the address
(`keepGroupInAddress`). Switching groups goes straight to the other group's address. Pages that are not a group's (sign-in,
account, consoles, notifications, the calendar feed) keep plain addresses (`lib/group-path.ts`). The 20 Dec cross-tab guard
and banner stay for any page without a group in its address. Check: `e2e/cross-tab.cjs`.

**Load an onboarding workbook (21 Dec 2026).** Settings → "Set up from the onboarding workbook": download the blank
workbook (`public/cadence-onboarding-workbook.xlsx`), and load a filled-in one at `/import/onboarding`. Reading shows what
it holds, what is new and what is already there, and every row that could not be read (by tab and row); loading makes the
institutions and areas, shift types, roles (shifts or hours, institutions and shares), shifts, who works which shift,
intervals, participants, their roles per interval (first interval from the Participants tab, any from Interval
Assignments), periodic availability, time off and the standard rules (keep, change, remove). Rules in plain words (from
the Rules and Roles tabs) are read as the rule assistant reads them and saved as drafts to review, for the role,
institution or person the workbook names: none is enforced until published. It only adds and updates, matched by name
(institutions by short code, participants by email), so loading the same workbook again changes nothing
(`lib/onboarding-import.ts`, `app/onboarding-actions.ts`). Check: `e2e/onboarding.cjs` (fills the workbook with
`e2e/fixtures/make-onboarding.py`).

**Tests on every push, in parallel (21 Dec 2026).** `.github/workflows/ci.yml` runs the engine tests (2 jobs), the type
check and database checks, and the browser tests (3 jobs) at once: about 15 minutes instead of 50. It was failing at the
upload test (no openpyxl on the runner) since 20 Dec; fixed. To deploy only commits that pass, set Render's Auto-Deploy to
"After CI Checks Pass".

**Adjustments in shifts or hours (20 Dec 2026, migration 0031).** On each person's assignment page, an adjustment is
now entered in **Shifts** or **Hours** (the role's unit is the default). One in the unit the role is counted in changes
the number exactly; one in the other unit is converted at the average length of the shifts that person can work on
their days in the interval, and the conversion is written out on the page, on the interval's Adjustments tab and in
the compiled rules ("−18 hours ≈ −2 shifts (their shifts average 8.9 hours)"). An adjustment used to take the unit of
the person's role, so −2 meant two shifts on one role and two hours on another; existing ones keep the meaning they had.
`lib/adjust.ts` is shared by the page and the compile step. Check: `tests/adjust-check.ts`.

**UAMS: only periodic participants on Wednesday day shifts (20 Dec 2026, migration 0030).** A hard rule on every UAMS
Residents role but Periodic Participant: no Day shift that starts on a Wednesday (`uams_res_wed_day_periodic_only`;
replaces the same rule first made from the app). A role added later is not covered until it is ticked on the rule.

**Two tabs, two groups (20 Dec 2026).** The group someone works in is kept per browser, so switching groups in one tab
moves every other tab. Each page now stamps every save with the group it is showing (`components/group-stamp.tsx`, a
header on server actions); a save from a page showing another group than the browser's is refused before anything is
written, with a message, and the whole page reloads as the group the browser is in now (`guard` in `lib/auth.ts`). The
other tabs are also told at once (a banner with Reload) when one tab switches groups. Pages that name their group
explicitly (the system and company consoles) are unaffected. Check: `e2e/cross-tab.cjs`.

**Temporary passwords shown where they belong (20 Dec 2026).** When a sign-in's temporary password cannot be emailed,
it now shows only on Sign-in & access, the Participants list and the consoles, only in the group it was made for, one
card per person (up to six; a newer password replaces that person's card), each with its own **hide it** and a **Hide
all**, for 10 minutes at most. It used to sit in the admin frame on every page of every group, and each new one replaced
the last (`readReveals`, `RevealBox`). Check: `e2e/reveal.cjs`.

**UAMS launched (20 Dec 2026, migration 0029).** A system, **UAMS Residency Program**, with **UAMS Attendings** (role
Attending), **UAMS APPs** and **UAMS Residents**, each with its Periodic Participant role. UAMS Residents has institutions
UAMS and ACH (America/Chicago); shift types Day (0), Evening (1), MID (1), Night (2, the only night type); 18 shifts from
Cade's list (the four weekday "12" shifts left out), 1 person each; 27 rotation roles counted in shifts (department roles
at UAMS on its Intern or Upper Level shifts, and the upper-level UAMS ED / ED-V roles also on ACH MID and ACH night, which
are open by role wherever a person is assigned; off-service roles with no institution and no shifts) and their 45 rules
(no evening/MID/night before vacation and no day after it on the -V roles; the day before / after the rotation, with MID
standing in for swing; the first half of the interval and the day after it off on P1 - Peds ED/UAMS ED); and UT Houston
residents' 18 whole-program rules (less the seven tied to UT Houston's own shifts, the Block 9 ITE Exam and the Dugout,
and the three Wednesday-night rules). People are added in the app (Import
people), not in the migration: the repository is public. `interval_days_off` gained **plus days** ("and the day after
it"). Check: `tests/uams-check.ts` (on a UT Houston stand-in with 0029).

**Periodic participants, no lateral swaps, posted shifts, asking to change your details (19 Dec 2026).**
* **Periodic participants.** A participant's form has **This person is a periodic participant** (around for a month or
  less, sporadically, or on recurring but infrequent shifts). Their page then has **Periodic participant: availability**:
  dates and date ranges (a single date: leave the last day empty), each with its own minimum and maximum number of
  shifts; recurring days (weekdays, every week or the 1st-5th / last of the month, optionally from / until), with a
  minimum and maximum in each interval; only some institutions and some shifts (optional); shifts on or off on a date.
  Stored by date, so it can cross interval lines: they are put on every draft interval (nothing published) their days
  fall in, automatically, when the interval is created or changed and when their availability changes, with the
  group's **Periodic Participant** role (every group has one: made by migration 0028 for existing groups and by the app
  for new, copied and cleared ones; it is the only role a periodic participant can have, and only they can have it), and
  taken off again when no longer covered. Their shifts on / off are copied into the interval (`ShiftOnOff.periodic`).
  Compiling: "cannot work" on every day they are not available; their number of shifts is the sum of the ranges' and
  the recurring days' minimums and maximums; each range gets a hard "at least / at most" count over its days, and the
  recurring days one over those days not inside a range. A range that crosses into another interval keeps one minimum
  and maximum: shifts already published for it in the other interval are taken off, and the rest is shared by the days
  in each interval not yet published (the minimum rounded down, the maximum up). Vacation and days off are added for
  them as for anyone. Group rules apply. (`src/lib/periodic.ts`, `tests/periodic-check.ts`.)
* **No lateral swaps.** A swap search asks what the requester needs to be off for each shift: **just this shift's time**
  (the default), **these shift types that day too** (ticked), or **the whole day**; no suggestion gives them a shift
  back inside it (another 6 am shift that day, say). Engine: `Swaps.blocks`, `offs` on each target.
* **Posted shifts.** On the system console a system administrator turns **Posted shifts** on for a group (off by
  default; turning it off takes every posting down). Participants then have **Post to the group** on their upcoming
  published shifts: the shift stays theirs; the calendar marks it with an asterisk and has a **Posted shifts** filter
  (`?posted=1`), and swap searches look at posted shifts first (also past the usual two-week window) and rank a swap
  that takes one ahead of others breaking no more hard rules. A posting comes down when the shift changes hands or
  moves (a swap or an edit) or with **Take down**. (`ScheduledShift.postedAt`, `Program.allowPostedShifts`.)
* **Asking to change your name, email or phone.** On **Your account** a participant asks for a change; group
  administrators are told, and approve or deny it on the participant's page (**Requests to update their details**).
  Approving changes the participant and the name and email of their sign-in (they then sign in with the new email). One
  waiting request at a time; a new one replaces it. (`ProfileRequest`.)
* Backup days: choosing a backup now uses the same availability test as checking one (a "cannot work" day the 24-hour
  backup runs into counts), so the engine no longer picks a backup its own check refuses.
* Alerts by email or text and reminders before shifts: left for later.

**No solo nights: at least n nights in a row (19 Dec 2026).** Rule kind **Min nights in a row** (`min_nights_in_a_row`,
hard or soft, any scope, under Nights). Every run of nights is at least n long. A run on the interval's last days may stop
at its end only when the person's role in the next interval can carry it on: that role works in the department (more than
0 hours or shifts), has a night shift open to it (role grid and institutions), nothing keeps the person off the next
interval's first day (a hard "first days off" rule of that role, a hard "day after it ends" rule of this one, or "no nights"
on the assignment), and the next interval is not published yet (once it is, its first week counts as it stands). A run the
previous interval carried to its last day is finished at the start of this one: a minimum, so if that cannot be done it is
a shortfall reported with the contract shortfalls, never an impossible schedule. Soft: each night missing from the first n
days of a run counts. Engine: personal rule `min_nights_in_a_row` {n, open_end}; model and checker agree on 4,410 random
schedules (`tests/test_min_nights.py`). **UT Houston** (migration 0025): hard, at least 2; soft, priority 1 (weight 10), at
least 3. The greedy start places a night that would stand alone together with open nights on the next days (without
that it left 207 of 718 Block 9 shifts open; now 7, as without the rule). On a copy of Block 9: no hard rule broken, no
open shift, nobody under their contract minimum (as without the rule); of 65 runs of nights, 57 are 3 or longer, 7 are 2,
and the one solo night is on the last day for someone whose next role can carry it on.

**Rotation roles: role rules about days of the interval, and a share of shifts (17 Dec 2026).** Four rule kinds, each
set on a role (two also on a person) under **Rules** or a role's **Rules for *role***, and listed for the AI conversation:
* **Institutions by part of the interval** (`site_by_days`, hard; roles and people): only at the first institution for
  the first part of each interval's calendar days, only at the second for the rest ("LBJ for the first 50%, then MHH").
  The part is the percentage of the interval's days, to the nearest whole day, a half day rounding up (50% of 28 days =
  14; 75% = 21; 25% = 7; 50% of 27 days = 14). A shift belongs to the calendar day it starts on. The role's share of
  shifts at each institution stays a goal as before.
* **Days off counted from the start or end of the interval** (`interval_days_off`, hard or soft; roles and people): the
  first or last N calendar days, or the first or last percentage of them (rounded as above). **Except the interval's last
  day** keeps the very last day workable ("the last 8 days off, but they can work the last day" = days 21-27 of a 28-day
  interval off, day 28 open). A shift belongs to the calendar day it starts on.
* **The day before a role's interval begins, or the day after it ends** (`rotation_boundary`, hard or soft; roles): held
  in the neighbouring interval. When the interval before is generated, anyone whose role in the next interval has the rule
  works no matching shift on its last day; when the interval after is generated, anyone who had that role works none on
  its first day. No shift types ticked = any shift. A night counts on the evening it belongs to (a night that starts just
  after midnight belongs to the evening before). Not applied when the person has the same role on both sides. When the
  neighbouring interval is already published, compiling this one warns if it has the person working that day. (Engine:
  "cannot work" with `by: "day"`, matched by the day a shift belongs to.)
* **Share of shifts** (`share_of_shifts`, hard or soft; anyone): at least, or at most, this percentage of the shifts a
  person works in the interval (those that count toward their total) match a filter, as in **Count shifts**. Hard: never
  passed, so someone with too few matching shifts available works fewer shifts (a contract shortfall). Soft: each
  shift's worth it misses by counts. (Engine: personal rule `share`: pct x all <= 100 x matching.)
* **A role outside the department** (0 hours, every shift unticked in its role grid): people on it are accepted and never
  scheduled, and are no longer listed among the reasons an open shift could not be filled.
* **UT Houston**: migration 0023 added the 38 rotation roles (P1, P2, CP3 and P3: hours, institutions, shifts, rules);
  0024 switches on the 47 rules 0023 had saved switched off (institutions by part of the interval for the split roles;
  EMS1's first 6 days and EMS4's last 8 but the last; the Trauma halves; every day-before and day-after rule, hard, strong
  (priority 1, weight 10) and moderate (priority 2, weight 5)) and turns P1 MHH PEM's "16 of 20 shifts" into "at least
  80% Peds shifts". Each changes only while it is still 0023's switched-off note. "Must take into account the intervals
  before and after ... hours and days worked in 7 days" is the group's own hard rules (60 hours in 7 days, 6 days in a
  row, 24 hours off in 7), which already reach across both boundaries (0022), with the next interval's published shifts.
  The engine and its checker agree on 3,920 random schedules with these rules (`tests/test_role_rules.py`).

**Academic days** now have "Dates it does not happen" (holidays and so on), and the overlap question is the same
yes/no: yes means a shift that overlaps cannot be worked (a hard rule).

**Who attends: roles or specific participants (24 Dec 2026, migration 0033).** An academic day's form has **Who attends**:
**By role** (as before: the roles ticked, none = every role; every existing academic day stays this way) or **Specific
participants** (a list of the group's people; only those ticked attend, whatever their role; saving with nobody ticked is
refused). The personal exceptions (excused / required) still apply on top. The calendar, the resident page, calendar
feeds, time-off conflict notes, the compiled rules ("Applies to" names the people) and the engine input (`pgy: [-1]` with
the people in `also_attend`, less the excused) all use the named people. Stored as `AcademicDay.attendBy` and
`AcademicDayParticipant`. Generic forms gained `showIf` (a field shown only while another field has a given value; hidden
ones are saved empty). Check: `e2e/assignments.cjs` ("who attends").

**UAMS onboarding (24 Dec 2026, migration 0034).** From UAMS's rotation roster and ShiftAdmin screenshots: new roles
P2 - Elective (as P3 - Elective), P2 - CVICU (as P2 - VA MICU, its two rotation rules copied) and P3 - EDP ("ED
Professional", third years only, chiefs too; as P3 - UAMS ED but 14 shifts); a weekday Swing (UAMS, 12:00-21:00, MID) for
the P2/P3/CP3 ED and ED-V roles and P3 - EDP; intervals Block 5-13 (19 Oct 2026 - 30 Jun 2027); every resident's role in
Blocks 5-10 (the three chiefs on CP3 roles throughout; one PGY-2's Block 10 leave from 24 Mar as required time off and -8
shifts); special staffing days (Christmas Eve and Day with the 12-hour shifts, no ACH MID; weekend Swings and a second ACH
MID on a few days); six periodic participants (added from Import people, fake first names, availability from their
ShiftAdmin dates); ShiftAdmin's schedule 29 Nov - 10 Jan imported as Block 6 (from 29 Nov) and Block 7, published from the
app with Publish anyway (30 and 63 role-grid breaks: ShiftAdmin puts upper levels on intern shifts); ShiftAdmin vacation days
as approved vacation. People are referenced by id only in the migration (public repository).

**Setup File, block schedule upload, display options and who attends (26 Dec 2026, migrations 0035-0036).**
- *Cadence Setup File* (company console, "Upload a Setup File"): a company administrator chooses a group and loads the
  Setup File (`public/cadence-setup-file.xlsx`): institutions, shift categories, shifts, roles (shifts or hours per
  interval, institutions and shares, plain-words rules saved as drafts, shifts eligible / not eligible for) and
  participants. Reader `lib/setup-file.ts`; it builds the same plan as the onboarding workbook and goes through the same
  read / check / load steps (`app/onboarding-actions.ts`, now one loader for three workbooks: onboarding, setup, block).
- *Bulk upload a block schedule* (`/import/block-schedule`; linked from Assignments, Settings and each group on the
  system console): a group or system administrator loads `public/cadence-block-schedule.xlsx`: each person's role in
  each interval ("Name (MM/DD/YY-MM/DD/YY)" headers make new intervals; a name alone must match one), and the Vacation(s)
  tab as approved vacations. People are matched by name ("First Last" or "Last, First") or email; anyone who is not a
  participant is listed as left out. Reader `lib/block-upload.ts`. Loading again changes nothing.
- *Schedule review*: "Hide roles" (no role headings in By person; no Role column in Per person) and "Hide people with
  0 hours" (no shifts and no backup days), kept in the address (`?roles=hide&zero=hide`) across the tabs.
- *Who attends an academic day*: Whole program (everyone in every group of the system; only a company administrator
  or a system administrator of all groups can choose it; it shows on every group's calendar, compiled rules and engine
  input, and is changed from the group it was made in), Whole group, Roles (at least one) or Individuals. Migration 0036
  marks days that were "by role" with no role ticked as Whole group (no live day was).
- Smaller: the calendar's Roles filter lists every active role; the "Published schedules only..." line is gone; the
  intervals page reads "Date ranges the engine schedules at once."; a running generation shows "Time left: about m:ss".

**Backup shifts.** A shift can be marked "This is a backup shift". One person is then on backup every day it is
active, at its own time and length. It is on call only by default: it does not count as a shift or toward hours
(a tick changes that). Its rules are typed in plain words ("PGY-2 and up only, at most 3 each, 3 days apart") and
read into editable fields: most per person, days between, hours off before and after, and which roles can take it
(saving updates the role grid). Nobody is put on backup on a day they work a clinical shift, on vacation or required
time off, or in their weekly 24 hours off. Backup is chosen after the clinical schedule is final, by an exact
optimisation that spreads it evenly; a day nobody can take is shown open, with the reasons. Review shows backup
days as BU, a "Backup days covered" tile and a Backup section; the spreadsheet and calendar mark them on call.
Since 19 Nov 2026 the rules also include: fewest backup days per person (aimed for), not the day after a night shift,
not the day before a night shift, and not the day before vacation starts or after it ends. The built-in reader (used
when no Anthropic key is set) reads the text sentence by sentence and knows many everyday phrasings ("seniors",
"interns can't", "PGY-2s and PGY-3s", "not back to back", "roughly the same number", "max 3 each"); a sentence it
cannot read is listed as not understood, and the rules can always be set with the fields and saved. Since 10 Dec 2026 also:
**not the day before a shift of chosen types** and **not the day after a shift of chosen types** (a row of tick boxes
each, one per shift category other than nights, which keep their own switches; stored by category id), and **not where
being called in would make too many days in a row** (the backup day plus the days worked right before and after it,
counted as for the clinical "Max days worked in a row" limit, academic days that count included, must not exceed the
person's limit). The built-in reader understands these in everyday words ("Backup cannot be scheduled the day before
someone works a day shift", "the day after a swing shift OR a night shift", "scheduled for 6 calendar days", "two days in
a row") and skips sentences that only give the reason ("This is because…"). The engine and the separate backup check
both enforce them; a day nobody can take lists the reason by name.

**Special staffing days** now have their own form. **Modify**: describe the changes in words, "Read the changes"
turns them into lines you can edit (a shift that does not run, a changed time or headcount, an extra shift), then
save. **Replace**: tick the shifts that run that day, inactive ones included, with an optional time, length or
headcount for that day only.

**How the previous interval ended.** (A section that folds, since 12 Dec 2026; its heading says how many shifts are
entered, and it opens again after adding or uploading.) When nothing is published for the interval before, the Schedule tab asks for the
shifts worked in the 7 days before it: one at a time, or pasted ("name, date, shift name", commas or tabs). The
engine uses them for rest after nights and the weekly hours limit across the boundary. Shifts of people not in the
interval are ignored, with a warning. They can also be uploaded as a spreadsheet (.xlsx or .csv, up to 5 MB;
`src/lib/prior-import.ts`): one row per person with a date per column (shift names or codes in the cells, as in
Cadence's own "By person" sheet), one row per shift with who worked it (Cadence's "By shift"), or a list with a name,
date and shift on each row. Dates may be Excel dates, 2027-01-11, 1/11/2027, "Jan 11" or just "Mon 11" (the month then
comes from a date range in the title, or the week before the interval). The sheet giving the most shifts in the 7 days
wins; shifts already entered are skipped (or replaced, if ticked) and anything not recognised is listed, not guessed.

**Optimize.** A finished schedule that breaks no hard rule can be optimized for 1, 5 or 15 minutes. The engine starts
from that schedule and keeps working on the soft goals; no goal gets worse unless a goal above it improves. The result
is a new draft ("Run 3 (optimized from Run 2)"); the original is unchanged. Backup is chosen again for the new
schedule, so its backup days can differ. A schedule whose inputs have changed since cannot be optimized.

**Two hard rules tightened (18 Nov 2026).**

* **Shift eligibility.** Every person is now sent to the engine with their own list of allowed shifts, taken from the
  role grid every time (before, the list was only sent when the grid could not be expressed as "PGY-x and up"). On top
  of the engine's own checker, the site checks every stored shift and backup day against the role grids as they are
  now: any mismatch is listed on the review page as a broken hard rule, so publishing it needs Publish anyway (for
  example when a grid is changed after the schedule was generated). An extra shift on a special staffing day must say
  which normal shift it is like; that shift's grid decides who can work it. Optimize matches shifts by id, so two
  shifts with the same name and times are never confused.
  The list sent for each person also leaves out shifts at institutions they are not assigned to for the interval.
  **Before every run**, the site re-derives from the database, independently of the compile step, who may work each
  shift (role grid and institutions) and refuses to start the engine if what it is about to send lets anyone through
  that the grid forbids. **After a run**, the review page also checks institutions and their "only from / until"
  dates, and for a role-grid problem it says why, from the inputs stored with the run: the run was made by an
  earlier version of the site; the grid or the person's role changed after it was generated; or the engine was told
  no and did it anyway (an engine fault).
* **At most 6 days worked in a row** (a new standard rule, "Max days worked in a row", hard). A day counts when a
  shift belongs to it, so a night counts on the evening it starts; backup (on call) does not count; the previous
  interval's last week does. It can be set per role or person to a smaller number; the tightest applies.
  **Academic days can count as a day worked** (10 Dec 2026): the whole-program hard rule can name academic days
  (`count_academic`, e.g. "Conference"). Such a session counts as a day worked for everyone who attends it (by its
  roles and personal exceptions, not on vacation), unless they worked a night shift the day before; the previous
  interval's last week counts too. The engine and the independent rule check count it the same way, and the check says
  so ("…, counting Conference on Thu 01/21"). A name that matches no academic day, or the setting on a rule for fewer
  people, is reported on the compiled rules and not used. UT Houston's rule was set this way by migration
  `0012_uth_conference_counts`, as Cade asked, because no AI key was set yet.

**Minimum and maximum headcount (19 Nov 2026).** A shift's minimum headcount must be filled; places above it, up
to its maximum, are optional. The engine uses an optional place only where it gets someone to their minimum number
of shifts without breaking any rule ("Extra people only where needed", the goal right after "Everyone reaches their
minimum shifts"): a second person on an LBJ evening or night set to 1-2, or a PGY-3 on a 0-1 Dugout so that PGY-1s and
PGY-2s keep the shifts they need. It uses no more of them than that, and never more than the maximum. Optional places
it does not use are not stored and are not open shifts; the review's "Shifts filled" counts required places and
lists extra people separately. A shift with a minimum of 0 is a shift nobody has to work. The Coverage tab shows
ranges as 1–2.

**Filling every shift comes first (25 Dec 2026), in every group.** Filling every required place without breaking a hard
rule is the engine's first goal, and optional places (Dugout, UT Houston's peds swing shifts, a second person on a pod)
come only after it. A UT Houston Block 10 run left M3-Upper open on its last night while people worked Dugout and peds
swing shifts; the same program without those places filled every shift in under 30 seconds. The goal order was already
right (open shifts first), but in a large program the search starts from a schedule that already uses optional places,
and the person on one is often the one who could cover the open shift, with no small change that frees them. So when
shifts are open after the first schedule, the engine first schedules the program **without any place above a minimum**
(`Scheduler.cover_first`: same days and shifts, two starts, then the open-shifts search with optional places locked
out), for up to 35% of the time allowed, and keeps that schedule if fewer shifts are open and no hard rule is broken.
Contract minimums and the goals below then take optional places back only where that leaves no shift open (no step
ever accepts a change that makes a higher goal worse). The same happens before "Optimize" when its starting schedule
has open shifts. On that Block 10 input, a standard 7-minute run now fills every shift (it had one open after a
Thorough run and an optimize). Test: `tests/test_cover_first.py`.

**Claude in the app.** With `ANTHROPIC_API_KEY` set, Claude reads Other Restrictions, backup rules and special-day
changes, holds the conversations about a rule and about a schedule, and explains a rule broken by a move made by hand.
What is sent: what was typed, and the names and ids of the program's roles, shifts, categories and institutions needed
to understand it; for rules and the schedule conversation, also participants' names and ids (so "Adams cannot work
nights" can name a person). **Since 1 Dec 2026 the schedule conversation also sends that schedule** (who works which
shift on which day, contract ranges, vacation days, goal scores, the hard rules broken and the rules in force) and the
reasons given earlier in the program's conversations. No time-off reasons, notes or email addresses are sent. Claude's answer
is always a proposal the admin checks before anything is saved or run. If the key is missing, wrong or the service fails,
the built-in keyword reader is used and the screen says which one answered. `ANTHROPIC_MODEL` picks the model
(default `claude-sonnet-5-5`).

**Interval hub** (`/intervals/<id>`): Coverage (shifts x days with headcount, special staffing days and
academic time applied), Requests & vacations per participant with allowance used, Adjustments with the
resulting contracts, the read-only Compiled rules list, and Schedule. It also has Lock inputs, the open/close
switch for requests, and "Download engine input", which is the JSON the Python engine reads.

**Generate, review, publish** (added 14 Nov 2026):

* **Generate schedule** on the interval page opens the Schedule tab. It says what will be scheduled, lists anything
  to know first (for example a request still pending that will not be included), and offers three amounts of time:
  quick (about 1 minute), standard (5) and thorough (15). Hard rules hold whichever is chosen.
* The engine runs in the background. The page shows what it is doing and the time used, and the run can be
  cancelled. Leaving the page, or restarting the web server, does not stop it. One run at a time per interval.
* When it finishes, the result opens by itself as a **draft**: a by-person grid, a by-shift grid, open shifts each
  with the reason nobody else can take them, the goals in priority order with their scores, per-person figures,
  the independent rule check, and a spreadsheet download.
* **Publish** shows the shifts to participants (their page and calendar link), marks the interval published,
  and makes the schedule's last week the starting point for the next interval. The Publish button is always
  there. If the rule check found hard rules broken, it opens a **hard stop** listing every one (and any open shifts or
  changed inputs), with Cancel and **Publish anyway** (since 9 Dec 2026; no reason is asked for and nothing beyond the
  usual publish entry is logged). Otherwise it needs a deliberate tick if shifts are still open or if the inputs have
  changed since the schedule was generated (the review page says so). Publishing a newer schedule replaces the
  older one; **Unpublish** takes it back to a draft; drafts can be discarded.
* Every run is kept as its own schedule until discarded. Generating, cancelling, publishing, unpublishing and
  discarding are written to the audit log.

**People in more than one group** (12 Dec 2026). A person is in several groups of one system when each group has a
participant with the same email address (case does not matter); add them to each group as usual. When a group generates
a schedule, Cadence looks for the people in that interval who already have shifts in another group's **published**
schedule during those dates or the week before. If there are any, the Generate panel names them, the groups and how many
shifts, and asks **"Should this schedule account for those shifts?"**: a required choice.

* **Yes, account for them**: those shifts go to the engine as fixed shifts (`external` in the engine input). Nobody is
  put on a day they work in the other group, on a shift that overlaps one there, or too close before or after one to rest
  (the same rest rule as this group's own shifts). They count toward days worked in a row, hours in 7 days and a day off
  in 7, and backup keeps clear of them too. They never count as this group's shifts: not toward contract numbers, nights,
  balance or any goal. Where the other group's shifts alone already pass a limit, nothing more may be added there, but it
  is not counted as broken here.
* **No, ignore them**: scheduled as if those shifts were not there.

The choice and the shifts used are kept with the run's inputs: the review page says which was chosen, the audit log
records it, the hand editor, uploads and the rule check use the same shifts, and Optimize and AI fixes of that run make the
same choice (with what is published at that moment). Swaps on such a schedule are checked against what the other group
has published now. The other group's shifts are not part of this group's inputs, so a change there never makes this
group's schedule look out of date. Not used, and said so on the panel: another group's unpublished drafts, and groups in
another time zone. (`src/lib/cross-group.ts`; engine: `Problem.ext`, `static_block_reason`, the safety rows in
`model.py`, `check_resident` in `validator.py`.)

**Calendar view** (added 18 Nov 2026). The review page's **Calendar** tab shows the schedule as a month-style grid:
one box per date (whole weeks, Monday to Sunday), listing every shift that day in start order with the resident on it
(first initial and last name; hover for full names and times). Shifts with more than one person list everyone; a
place nobody is on yet shows OPEN in red; backup (on call) is listed last as "Backup". Buttons switch between all
institutions together (each line marked with its institution's code) and one institution at a time (here: All (LBJ +
MHH), LBJ only, MHH only). A night is listed on the day it starts (an after-midnight start, on the evening before).
Program academic days are noted in the corner of the box; personal ones are not. **Printable** opens the calendar on
a page of its own: this view, or all three views, each on its own landscape page; print it or save it as a PDF from
the browser's print dialog. The colours match the shift categories in the by-person grid.

**Requests off** (your answers of 14 Nov):

* Counted **per day requested** against the interval's allowance, with a separate high-priority allowance.
* **Need approval** before they count. Three switches for the admin: approve / deny / turn off any single
  request; open or close requests for an interval; and a program-wide setting for whether approval is needed at all.
* Going over the allowance is refused for residents and needs an explicit override tick for admins.

**Rules: who, hard or soft, drafts and publishing, review, and a conversation (1 Dec 2026).**

* **Applies to**: the whole program, or one or more institutions, roles or participants (tick as many as needed). An
  institution rule applies to the people assigned there in the interval. Almost every template now allows every choice,
  and hard or soft. The exceptions, each explained on the form: "One 24-hour period off every 7 days" (always on, for
  everyone, hard); "Rest after a shift" (always hard); "Balance two areas" (an institution's two areas, soft); "Must / must
  not work with" (participants); per-role headcount (program or institution).
* **ACGME limits** (60 hours in 7 days, one day off in 7, rest equal to the shift): the whole-program rule is always hard.
  A rule for fewer people can only be stricter (refused otherwise), and may be soft: a goal to stay under.
* **Soft rules** need a priority (1 is worked on first) and have a weight (1-10, ranks rules that share a priority). The
  form shows the current goal order. **The engine now follows these priorities** (before, it used a fixed built-in order).
* **Active from / until**: either or both may be blank; both blank means ongoing.
* **Drafts and publishing**: a new or changed rule is a draft until an administrator publishes it; only published rules
  reach the engine. Existing rules were published by the migration (except those needing review).
  Publishing, unpublishing, reviewing, creating and deleting are written to the audit log.
* **Needs review** (the wording could not be matched to a template, it is unclear who it applies to, its details do not fit
  the template, or someone ticked the box): the rule shows a Review panel saying why, and the list says how many need it.
  Having the AI turn it into a rule the engine can count clears it; **Mark as reviewed** clears it by hand, and a rule still on the free-text
  template is then kept as a **note only** (shown with the compiled rules, never enforced). Who reviewed it is recorded.
* **Only through the AI** (since 7 Dec 2026): rules are made and changed by talking to the AI, never with a form. A rule's
  page shows how it reads now and the conversation (kept with the rule). Ask whether it should be hard or soft, what
  priority it needs, or say "make this apply to PGY-1s and PGY-2s only". The proposal is read back in words made from
  the rule itself; **Confirm and publish** or **Confirm as a draft** saves it. Without an AI key, the keyword reader reads
  a sentence that describes a rule and says so.
* **How rules reach the engine** (`compile.ts`): for each person and each kind of rule, the rules set most specifically for
  them win (participant over role over institution over program), and between equally specific ones the stricter wins.
  "Cannot work" rules and the ACGME tightenings all apply together. A built-in goal with no rule for a person is off for
  them; made hard for a person, it may not be missed at all. A rule active for only part of the interval applies on those
  days only, except a hard rule on weekly hours or minimum rest and the built-in goals, which apply to the whole interval
  (the compile step warns). Every rule that used to be "stored only" is now enforced except per-role headcount.

**Describing a rule instead of picking a template (1 Dec 2026).** "Describe a new rule" (`/rules/new`) starts with a box:
say the rule in your own words ("PGY-1s shouldn't work more than 2 Sunday nights a block"). Claude asks about anything
unclear (who, how many, hard or soft and how important, dates) and then proposes an exact rule. The proposal is **read
back in a sentence made from the rule itself** (`rule-words.ts`), not from the AI's wording, so what you confirm is what
the engine enforces. **Try it on the latest schedule** compiles the interval with the rule added (counted, never
enforced) and lists who it covers and what it would have caught. Confirm and publish, or confirm as a draft (since
7 Dec 2026 there is no form to adjust the details: tell the AI instead). Rules that no specific kind fits use two general building blocks the engine counts exactly:
**count** (at most / at least n matching shifts, hours, weeks, weekends or days, per block, rolling window, week,
weekend or day) and **sequence** (no matching shift within n days before/after another kind of shift, vacation,
conference or time off). Without an AI key the keyword reader reads single sentences and says when it cannot.
Existing rules need no translation: they keep working as they are. A free-text rule from before can be re-read in its
conversation panel ("turn this into a rule the engine can count").

**Two people (1 Dec 2026).** "Must / must not work with" is now enforced, hard or soft: *must not* means the two are
never on shifts that overlap in time; *must* means every shift the first person works overlaps one of the second
person's. Rules for several first people make one rule each. `tests/pair-rules-check.ts` publishes one of each, runs
both solvers and checks every stored shift from clock times.

**Editing a schedule by hand (1 Dec 2026).** "Edit by hand" on a finished schedule opens it in a grid like By person, with
an Open row on top. Drag a shift to another person on the same day (onto someone's shift: the two swap), onto the Open row
to leave it open, or to another day where that shift has an open place; or click a shift and then where it goes. After
every move the engine's own independent checker (`check.py`, on the inputs the schedule was built from, about half a
second) checks the whole schedule; a move that breaks a hard rule brings up a warning naming the rule and what it asks
for, with Undo. With an AI key, Claude adds a short explanation and a way out; whether a rule is broken is always the
checker's answer, never the AI's. **Double-click** a shift (or an empty day) in someone's row to change it to any other
shift that runs that day (12 Dec 2026): a list of that day's shifts, each marked open, "has room" (above its minimum, up
to its maximum) or full, with **Swap with** (or, on an empty day, **Replace**) buttons for the people on a full shift, and
**Off this day**. An open place is taken; a shift with room gets one more person; the place left behind stays open only if
that shift needs it (below its minimum), otherwise it is removed. The list comes from the schedule's own inputs (the
engine's slots, or the rule check's report for runs that did not keep them), so it includes optional places nobody was
put on. **Backup days move too** (since 12 Dec 2026), shown as purple BU chips (the line's code
when there is more than one backup line): drag one to another person that day (onto someone's backup that day: the two
swap), onto the open row to leave the day uncovered, from the open row to someone, or along a row (or onto another
person's backup day) to another day of the same line, where an open day is taken and someone's day is traded with them.
The backup rules are checked after every move, and the warning names the backup rule broken. **Save as a new draft** stores the
result as "Run 2 (edited)" with the changes listed, the original untouched; publish or download it from there. A draft
that breaks a hard rule can be saved but not published.

**Uploading a schedule edited in Excel (1 Dec 2026).** Download a finished schedule ("Download Excel" or "Download CSV"),
change who works which shift in Excel, and upload it: from that schedule's page ("Upload an edited copy") or from the
interval's Schedule tab ("Upload a schedule edited in Excel"; the run it came from is the one named in the workbook's
title, or the one the file differs from least, or the one chosen). The file is read like the previous-block upload
(people by date, shifts by date, or a list; codes or names) and compared with that run (`schedule-upload.ts`): every
shift keeps its place, day and times, and the file only decides who is on it; a person put on a shift the run did not
have that day gets that shift's usual times. Change one sheet only: if "By person" and "By shift" were both changed,
differently, it is refused. The engine's own checker (`check.py`) then checks the whole result. **Refused, nothing
saved**: a file that does not read as this interval's schedule, an unchanged file, a person not assigned to the
interval, a shift on a day it does not run, more people on a shift than its maximum, someone twice on one shift.
**Otherwise saved as a new draft** "Run 1 (uploaded)", with every change listed person by person, the file's name,
anything that could not be read, and anyone left with no shifts. The run it came from is not changed. It is published
like any other schedule: a draft that breaks a hard rule (shown on its page) is published only with Publish anyway. **Backup
(on call) days are read from the file too**: a BU cell on "By person" (or the backup line's name, when there is more
than one line), a backup line on "By shift", a backup row of the CSV. They are checked against the backup rules (who
can take it, days between, not around nights or vacation, ...); two people on one backup day is refused. A file with no
backup days at all (a hand-made list, say) keeps the run's backup days, and says so. `e2e/upload.cjs` downloads a run, edits the workbook and the CSV (shifts and backup
days), and covers each case, through to publishing.

**Swaps on a published schedule (2 Dec 2026).** Someone needs to be off one shift or backup day. **Find a swap** (on a
resident's own page for each published shift coming up; for group administrators, **Swaps** → "Find a swap for
someone") lists up to 10 ways, best first: **someone covers it** (nothing given back; they must have room under their
contract maximum), a **two-way swap**, a **three-way chain** (A's shift to B, B's to C, C's to A) and a **three-person
cover** (B takes it and hands one of theirs to C). Shifts are exchanged for shifts and backup days for backup days, within
14 days of the one to be given up. Every suggestion is checked by the engine's own independent checker on the schedule as
it would be afterwards, for everyone in it: role grid and institutions, vacation, academic time, rest, 60 hours in 7
days, days in a row, personal and two-person rules, and the backup rules. A breach the schedule already had is not held
against it, and no place changes its headcount. Ranking (0-100) follows the brief: simplicity 30%, how alike the shifts
are (hours, day/evening/night, weekend for weekend, start time) 25%, moving people toward their contract range 20%,
requests off 15%, swaps these people made before 10% (starts neutral). Tags say why ("2-person direct swap", "Same
hours", "Leaves Kim 1 below their contract minimum", "Puts Lee on a day they asked off"). The search runs for at most
4 seconds. It uses the program's inputs as they are now (vacation approved since publishing counts), or the inputs the
schedule was built from if the schedule no longer fits the current ones.

**Shift swaps tab and everyone accepting (12 Dec 2026).** Participants have a **Shift swaps** tab (a bottom tab on phones,
with the number waiting on them). It has three parts:
* **Asked of you**: swaps others sent that involve them, each with what moves in words and a calendar grid of every
  person's shifts before and after (what they give up struck through in red, what they take in green). Accept or decline,
  with an optional note.
* **Ask for a swap**: their published shifts on a calendar grid. Tap shifts, or tap a day to choose everything that day
  (up to 4). The options come back ranked: **fewest broken hard rules first, then the least soft harm** (the soft goals
  made worse for the people in it: built-in goals such as forward rotation and day/evening/night balance, soft personal
  rules, two-person rules, requests off, contract minimums), **then the score** above. Options that break hard rules are
  kept (listed after the clean ones) and each option lists every rule it breaks. For several shifts at once, each one's
  best options are combined into packages checked as a whole; when none covers them all, each one's own options are shown
  to send one at a time. Any option can be shown on a calendar grid. Choose one and send it (with a note), or ask the
  administrators to find cover.
* **Your requests**: waiting, made, declined (and by whom) or withdrawn, with who has accepted so far.

A sent swap goes to the notifications of everyone else in it and of the group administrators. It is made on the
published schedule **the moment the last of them accepts** (the administrator included), checked once more under the
same lock as before. One person declining closes it. Someone in it without a Cadence sign-in cannot answer, so an
administrator's approval stands in for theirs (shown as "no sign-in"). On **Swaps**, administrators see each waiting
request with who has accepted, **every hard rule and soft goal it breaks** (checked again on the schedule as it is now),
and the calendar grid; they **Approve** (or **Approve anyway** when it breaks hard rules), find other options, or decline.
They can still find and make a swap for anyone directly (**Make anyway** for one that breaks a hard rule). A swap made
with broken rules keeps them in the schedule's report. The Swaps count shows only requests still needing an
administrator. A swap requested before 12 Dec has no other people to wait for and needs only an administrator.
(`../swaps.py`, `../cadence/swaps.py`, `src/lib/swaps.ts`, `src/lib/swap-preview.ts`, `src/app/swap-actions.ts`,
`src/components/swap-finder.tsx`, `swap-planner.tsx`, `swap-grid.tsx`, `swap-request-card.tsx`, `src/app/(admin)/swaps/`,
`src/app/me/swaps/`; migrations `0008_swaps`, `0014_graduation_year_swap_parties`.)

**Several shifts at once, searched together (14 Dec 2026).** Choosing up to 4 shifts (a resident on Shift swaps, or an
administrator ticking them under **Swaps** → "Find a swap for someone" → **Find swaps for the ticked shifts**) now runs a
joint search instead of combining each shift's best few options. Each shift's options are found with the person's other
chosen shifts taken as given up too, so they may take a shift in exchange that would only have clashed with one of the
others (rest, one shift a day). The options are then combined into packages, best combinations first, and each package
is checked as a whole on the schedule as it would be with every part made: it is made in one go, never pieced together
from swaps checked one at a time. Each shift's own options (checked on their own) are shown only when no package covers
them all without breaking a hard rule. Also new: someone who works that day can be the other side of a trade, handing
over that very shift (a same-day trade: my day for your night). On Block 9 for UT Houston, 8 people off two shifts in a
row went from 67 clean packages (two of them with none) to 120 (15 each, under 4 seconds); 25 people off 2, 3 or 4
shifts gave 341 clean packages, every one checked on the whole schedule with the full independent checker. A package an
administrator makes directly keeps every shift it covers on its record. (`cadence/swaps.py` `suggest_many`, `_combine`;
`src/components/find-swap-page.tsx`, `src/app/(admin)/swaps/find/page.tsx`.)

**Editing a published schedule, shift history, stopping early, hours, rule settings, requests by date (14 Dec 2026).**
* **Editing the published schedule in place.** The Calendar shows **Edit** and **History** for each published schedule
  in view that the viewer may change: a group administrator their group's, a system administrator any group of their
  system (the button switches to that group). The schedule page has **Edit the published schedule** too (and **Edit as
  a new draft**, as before). The same editor (drag and drop, double-click) saves straight to the published schedule:
  each shift is updated in place under the same lock as swaps, refused if someone changed it meanwhile, and a change
  that breaks a hard rule it did not break before asks first (**Save anyway**). Everyone whose shifts change is told.
* **The editor's shift list** (double-click) now comes from the interval's current setup as well as the schedule's own
  inputs, so a shift added after the schedule was made (a 0-1 shift such as Peds Swing) can be chosen. The rule check
  uses the current setup when it still describes every shift on the schedule, and the old inputs otherwise.
* **Shift history** (ShiftChange): who held each shift of a published schedule, every change, how (published, edited,
  swap, place added or removed), who made it and when. Recorded on publishing, swaps and in-place edits; schedules
  already published start with who held each shift then. Page: Shift history (from the schedule or the Calendar),
  filterable by day and person.
* **Stop early.** A running generation has **Stop early and keep the best so far** beside **Cancel run**: the engine
  winds up within seconds (CP-SAT stops its search; HiGHS solves in pieces of at most 15 s while a stop can come) and
  saves its best schedule as a draft, marked "stopped early".
* **Roles counted in hours.** A role is counted per interval in shifts (as before) or in hours (minimum and maximum
  hours). The engine then holds each person's hours (shift lengths counted) at or under the maximum as a hard rule and
  counts any shortfall below the minimum, in hours, as the contract-shortfall goal; every other rule still applies.
  Adjustments are in hours for those people. The assignment, interval, schedule and export pages show hours.
* **Rule settings on the rule's page**: Applies to (and which institutions, roles or people), Level (with priority and
  weight for a soft rule), Active dates, and an **Enforced** switch (on publishes a draft; off switches it off),
  without changing what the rule says.
* **Requests off by date.** No Interval or Type on the request form: a request is stored by its dates and any interval
  that covers them takes it into account. Participants pick dates only (each must fall in an interval of theirs that
  is taking requests). First and last day off are no longer request types. **Request allowances are gone** (program
  settings, interval fields, counts and overrides).
(`../cadence/mip.py`, `solver.py`, `problem.py` minutes_min/max; `../run.py --stop-file`; `src/lib/shift-history.ts`,
`src/lib/contract.ts`, `src/components/rule-quick.tsx`, `src/app/schedule-edit-actions.ts` saveLiveEdit,
`src/app/(admin)/intervals/[id]/schedules/[sid]/history/`; migrations `0017_requests_by_date_roles_in_hours`,
`0018_shift_history`; tests `tests/test_hours_contract.py`, `tests/test_stop_early.py`, `tests/hours-check.ts`,
`e2e/live-edit.cjs`.)

**Exams and other shifts that do not count (14 Dec 2026).** Two settings on a shift (Setup → Shifts): **Counts toward each
person's shift total** (untick for an exam: it shows on the schedule but is left out of everyone's shift count, contract,
day/evening/night balance, night share and site split; the review page, editor, spreadsheet, calendar and Equity Dashboard
leave it out too) and **Open to everyone eligible by role, wherever they are assigned** (anyone whose role is eligible may take it, whatever institutions
they are assigned to). A shift that does not count is still time the person is busy: it can't overlap another shift, it counts
as a day worked for days in a row, it is in the hours in 7 days, and a day with it is never the day off in 7. It may share its day
with a later shift when the rest between them is long enough (the rest as long as the shift; the minimum-rest floor, such as
UT Houston's 11 hours, is for clinical turnarounds and is not applied on either side of it). A hard "at least" rule on such a
shift (everyone sits the exam once) is a goal of its own, **Everyone takes their required shifts**, ahead of filling open
shifts, so nobody is taken out of it to cover a clinical shift. Its places above the minimum headcount are never "extra places
used", and swaps trade it only for the same shift. Usual use: an inactive shift that runs only where a special staffing day adds
it. UT Houston's ITE (Block 9, 23-26 Feb 2027) was set up this way by migration `0021_uth_ite_exam`: the ITE Exam shift (8am-1pm,
8-12 a day), exactly one each, no night or 1600 swing the day before (hard), no evening or Wednesday swing the day before
(soft, priority 1, weight 10), Conference and Chief Days cancelled that week, and T1, T1-Upper, M1, M1-Upper, Critical Care Day
and Gold Pod Day - Upper added on Thursday 25 Feb. (`../cadence/problem.py` `counts`, `any_site`, `rest_need`,
`required_rule`; `../cadence/model.py`; `../cadence/validator.py`; `tests/test_exam_shift.py`, `tests/exam-check.ts`;
migrations `0020_shift_counts_any_institution`, `0021_uth_ite_exam`.)

**Three more kinds of rule (13 Dec 2026).**
* **Count rules "only with vacation"**: a count rule (such as "at most 1 Wednesday night per interval") can apply only to
  people with approved vacation during the interval. Other time off (required time off, requests off) does not count.
* **Whole weekends off** (soft only): at least N weekends per interval with Saturday and Sunday both free from midnight to
  midnight (no shift time, no academic time). Only weekends wholly inside the interval count, and a Friday night shift
  ending Saturday morning uses that weekend.
* **Fill optional places when possible** (soft only, whole group): the places above a shift's minimum headcount on the
  chosen shifts (a "surplus" shift such as a dugout) are filled when people have room, as a goal at the rule's priority.
  The engine keeps them on the coverage rows: they never leave a required place open, never put anyone over their
  contract maximum, and are not counted as "extra places used". Like every goal, a lower priority yields to the goals
  above it, so at a middle priority a place stays empty whenever filling it would make a higher goal (day/evening/night
  balance, say) worse.

The keyword reader understands all three as Cade worded them. (`../cadence/problem.py` `want`/`want_stage` and
`calendar_weekend_off`, `../cadence/solver.py` coverage rows, `../cadence/validator.py` `wanted_open`;
`tests/test_wanted_places.py`, `tests/rules-dec13-check.ts`.)

**Equity Dashboard and graduation year (12 Dec 2026).** Participants have an optional **graduation year** ("Recommended for
Data Tracking") on their form, in the participants list, and in **Import people**: a graduation-year column in the file
is read, each person's year can be typed in the preview, and one year can be given to everyone without one. The **Equity
Dashboard** (Schedule menu, administrators) shows one person's shifts over their residency from published schedules
(backup days left out): by **shift type** and by **shift at each institution** (each as a share of all their shifts, with
the institution's total), each with the raw count, the date of every shift behind it, and the **mean, median and mode**
across everyone with the same graduation year (as shares and as shift counts; the mode is the most common value, shares
rounded to whole percents, "no mode" when no two people share one). Then the full work history. Counted through today, or
including published shifts still to come. A system administrator can look across the whole system: one person in
several groups (the same email) is one person, and institutions with the same short code count as one.
(`src/lib/equity.ts`, `src/app/(admin)/equity/`.)

**Class equity (23 Dec 2026).** The Equity Dashboard shows each class's **standard deviation** (the population one: the
class is everyone, not a sample) next to its mean, median and mode, and the range **one standard deviation either side of
the mean**, as shares and as shift counts; a share outside it is shaded, and the bar under each share draws the range in
grey. The **spreadsheet view** (`/equity/table`, linked from the dashboard; group and system administrators) shows
everyone at once for the dates chosen (From blank: from the first published shift), by graduation year (earliest first,
people without one last) and alphabetically within each year, in four tabs: **by shift type**, **by shift at each
institution** (institutions above their shifts), **by institution**, and **one participant** (a drop-down; their lines
with the class's mean, SD and range, then every shift in the dates). Under each class: its mean, 1 SD, mean − 1 SD and
mean + 1 SD, over the members with shifts in the dates. **Download Excel** gives the same four tabs plus **All shifts**:
every count is a COUNTIFS over All shifts and every class statistic a formula over its class's rows (each with the value
Cadence worked out cached, so it opens with numbers anywhere); the One participant tab has a drop-down that fills in the
chosen person's numbers and shifts by formula. (`src/lib/equity-table.ts`, `src/lib/equity-xlsx.ts`,
`src/app/(admin)/equity/table/`.)

In the scheduler, two new whole-program rules, in every group (migration 0032) and in every new group (systemRules):
**"Keep each class within its range"** (soft, priority 4, weight 10, `{sd: 1}`) and **"Move each class toward its mean"**
(soft, priority 5, weight 10): the middle of the standard list. **Both start switched off** (written and ready on the
Rules screen, not used until an administrator switches them on), at Cade's request on 23 Dec 2026: on a copy of UT Houston
(Block 9, 5-minute runs) both together left institution splits 137.5 shifts off target (4.5 without) and broke the
Priority 1 rules 480 times (150 without); the range alone, 26 and 240. The pull toward the mean is never fully met, and
the engine uses every lower goal as a tie-break while it works on the higher ones, so it pulls against them. For everyone with a graduation year, each share of a shift
type and of an institution, counted over their residency so far (this group's published schedules before the interval,
as the dashboard counts) plus this interval, is kept within the class mean ± 1 SD and pulled toward the mean
(`src/lib/class-equity.ts` → engine rule `class_share`; breaches in shifts' worth). The class: everyone in the group with
that graduation year with shifts before the interval, at least 3 of them, or no range is set (the compiled rules say
so). Each range is at least one shift wide either side of the mean at the person's expected total. A side the interval
cannot move toward (no eligible shift of that type or institution, for the low end; nothing else open to them, for the
high end) is left out. Institutions are counted where the shift is, including shifts open to people at every institution
(`at_sites`). The range was first built hard, as asked; on a copy of UT Houston (Block 9) that outranked people's
institution splits (4.5 → 183.5 shifts off target) and the Priority 1 day-off and night-run rules (15 → about 84 breaks),
so at Cade's choice it is soft. Made hard on the Rules screen, it becomes the engine goal **"outside class range"**, right
after filling every shift, the contract minimums and extra places, never a row (someone already far outside is moved as
far toward the range as the interval allows; that must not make the schedule impossible). Tests: `tests/test_class_share.py`,
`tests/class-equity-check.ts`, `e2e/equity-table.cjs` (fixture: `e2e/fixtures/equity-history.cjs`, three past blocks).

**Two kinds of rule (12 Dec 2026).** The keyword reader (used when no AI key is set) now reads "maximum 2 Wednesday
nights per interval" as the general count rule (night shifts belonging to a Wednesday, at most 2 in the interval), and
"strong preference for one full calendar day off every rolling 7 days" as a new soft-only rule, **Full calendar days off**:
at least N whole calendar days (midnight to midnight, no shift time, and no academic session they attend) in every D days
in a row; the morning a night shift ends is not a day off. The ACGME 24-hours-free rule is unchanged beside it. Words such
as "preference" and "strong" now mark a rule soft and weighty. (`../cadence/model.py`, `validator.py`, `problem.py`;
`tests/test_calendar_day_off.py`.)

**Asking the AI to fix or improve a schedule (1 Dec 2026).** A conversation box on every finished schedule. A request
("Kim needs Jan 15 off", "too many nights in a row for the PGY-1s") becomes a plan: people kept off days or shifts, people
put on a particular shift, and goals to work on first. The AI then asks **why**; the fix cannot run until a reason is
given. The reason is kept (and given to the AI in later conversations, for every schedule of the program) and is turned
into a proposed rule, which can be saved as a draft or published from the conversation, so later runs get it right without
being asked. **Make these changes** starts an engine run from this schedule with the plan (`RunFix` in `engine.ts`), so
every hard rule still holds; it is saved as "Run 3 (AI fix of Run 2)". If the plan cannot be met by changing the old
schedule, the engine builds a new one around it and says so. Without an AI key, the keyword reader understands requests
like "keep Adams off 1/12" or "give Kim the NM on Jan 15", or a goal to work on first.

**Other restrictions** now lead to the same describe screen ("Describe a new rule"): a sentence becomes a proposed rule,
read back from the rule itself, with the original wording kept on the rule. Nothing is saved before Save; text that
cannot be counted is not guessed into a rule.

**Resident page** (`/me`): own assignments, vacation, academic time, published shifts, requests with allowance
used, a form to submit a request (within allowance, deadline and the open switch), and the private calendar link.

**Calendar export**: `/api/calendar/<private token>` is an iCalendar feed of a participant's published shifts
plus the academic time they attend. Google, Apple and Outlook can subscribe to it.

**Company, systems and groups (6 Dec 2026; changed 7 Dec).** Cadence is organized as company > system > group. A
**system** is a customer (a residency, a health system or a staffing company). A **group** (the `Program` table) makes
schedules and has everything of its own: institutions, roles, participants, shifts, shift categories, intervals,
assignments, special staffing days, swaps, academic days, vacation, requests off and rules. Every program from before
became the only group of a system with the same name (migration `0009_systems_notifications`). From 6 to 7 Dec a
system's institutions were shared by its groups; migration `0010_groups_own_setup` gave each group its own again (an
institution used by several groups is copied for each).

* **Company administrators** (Cadence staff; `User.companyAdmin`, granted at sign-in to anyone in `COMPANY_ADMIN_EMAILS`)
  use the **Company console** (`/company`): every system with its groups, institutions and administrators; add a customer
  (system, first group, empty, and its first administrator); company
  administrators; whether email is set up; **demo requests** from the landing page (reply from your own email, then
  **Mark handled**); recent support work.
* **Launch new residency program** (12 Dec 2026; the button at the top of the Company console). One form: the program's
  name, time zone, and optionally its first administrator (System Administrator of all three groups, or Group Administrator
  of the Residents group). It makes a system with that name and three groups: "*name* - Attendings/Fellows" (roles Fellow
  and Attending), "*name* - APP's" (no roles) and "*name* - Residents" (roles PGY-1, PGY-2, PGY-3, PGY-4 and Chief
  Resident, in that order of seniority). The Residents group also gets the **ACGME Rules Bundle**: the six hard rules of
  UTHealth's residents group, published, whole program, ongoing, marked "ACGME Rules Bundle" in the Rules list: at most 60
  clinical hours in any 7 days; 24 hours free in every 7 days; time off after a shift at least as long as the shift; at most 8
  night shifts and 2 runs of nights per interval; at most 6 days worked in a row, with an academic day called Conference
  counting as a day worked unless the person worked a night shift the night before (until the group has an academic day
  with that name, the compiled rules say so and it has no effect). They can be changed afterwards like any rule. Nothing
  else: no institutions, shift categories or shifts. A name already
  used by another system is refused. A new administrator gets a temporary password; an existing one is told. Recorded in
  the audit log (`launch-residency`). `launchResidency` in `src/app/org-actions.ts`.
* **Cadence support.** A company administrator can open any group. They see it as its administrator would, under a
  yellow bar, **view-only**: a change is refused with a message, and the database refuses any write such a request tries
  anyway (`src/lib/db.ts`). Searching for swaps still works. **Turn on Edit** (two hours, red bar) allows changes; every
  write is recorded in `SupportLog` (table, operation, rows) and audit-log entries are marked `support`. Opening a group
  and turning Edit on and off are logged too.
* **System administrators** (`SystemAdmin`) can do everything a group administrator can in the groups they look after:
  every group of the system, or chosen ones (`SystemAdminGroup`). From `/system`, one for every group can add groups
  (empty, to be built from scratch, or with a copy of another group's institutions, roles, shift categories and shifts;
  never rules, people or schedules), rename, archive and restore groups, **clear** a group (everything in it removed,
  the standard rules too, its administrators kept; the group's name must be typed), rename the system, add and remove system administrators and choose which groups each looks
  after (the last one for every group cannot be removed or limited, except by Cadence), and add and remove each group's
  administrators. One limited to some groups sees only those, and can rename them and add or remove their
  administrators. Removing a group administrator who is also a participant leaves them a resident.
* **Group administrators** work as before. Anyone in more than one group switches from the menu under
  Cadence at the top left (the choice is kept in a cookie and checked on every request).

**New accounts and temporary passwords (6 Dec 2026).** Adding a participant with an email gives them a sign-in at once
(a resident linked to that participant), and adding an administrator anywhere does the same. A new account gets a
**temporary password** (two words and four digits) that works for 7 days; the first sign-in goes straight to choosing
their own, and nothing else opens until they do. It is emailed when email is set up; otherwise it is shown once to the
person who made the account, in a box at the top of their next page (carried in a 10-minute encrypted cookie, never in
the address bar or the database). Someone who already uses Cadence keeps their password and is told about the new
group. Sign-in & access also has "Send sign-in details" / "New temporary password"; one-time links still work.

**Notifications (6 Dec 2026).** Shown to everyone under **Notifications** (with an unread count), and emailed when email
is set up and the person has not turned it off (Your account): a schedule published (to everyone in the group), a swap
request (to group administrators), a swap made (to everyone whose shifts changed, and whoever asked) or declined, a
request off approved or denied, being added to a group or made an administrator. Notifications are saved in the same
transaction as the change; emails go out right after and are retried (up to 5 times) on later page loads. Email
settings: `EMAIL_PROVIDER` (`resend` or `postmark`), `EMAIL_API_KEY`, `EMAIL_FROM`; `SITE_URL` for links.

**Audit fixes (6 Dec 2026).** Swaps are made one at a time per schedule, with the rules checked inside the lock; form
choices must be ones the form offered; at most `ENGINE_MAX_RUNS` (default 2) generations at once; the sign-in limit uses an
address the host sets; error and not-found pages; same-site redirects only; at most 12 swap searches a minute per person;
sign-in counting done in one database statement; workbooks that unpack to more than 50 MB refused; a stricter
Content-Security-Policy; "Make a new link" for a calendar feed shared by mistake; links in emails from `SITE_URL`; and a
GitHub Actions workflow (`.github/workflows/ci.yml`) that runs every suite below.

**Phones and tablets (10 Dec 2026).** The whole site works on a phone; each screen size gets its own frame, chosen by the
browser from the screen width (CSS breakpoints), so it is right on any iPhone, Android phone, tablet or desktop and turns
with the device:
- **Desktop (1024 px and wider):** unchanged: the sidebar for administrators, the header links for residents.
- **Phones (under 768 px):** a top bar (Cadence, the group, the bell with its unread count) and a bottom tab bar.
  Administrators: Calendar, Intervals, Swaps (with the waiting count), Rules, Menu. Residents: Schedule, Calendar,
  Alerts, Account, Menu. **Menu** opens a drawer with every page (the same navigation as the sidebar), the group switcher,
  notifications, your account and sign out. It closes on choosing a page, on Escape or on tapping outside.
- **Tablets (768-1023 px):** the top bar with a menu button for the drawer, and no bottom tabs.
- **On phones:** list tables (participants, shifts, rules, swaps, access, interval tabs, the company console and others)
  turn into cards, one per row, each line with its column's name (`rtable` class; `table-cards.tsx` copies the header text
  onto the cells). Schedule grids and calendars scroll sideways with the names kept in place. Fields use 16 px text (so
  iPhones do not zoom in on tapping a field) and are taller, as are buttons; page headers and filter rows wrap; fixed-width
  fields fill the width. Bars leave room for the notch, rounded corners and home bar (`viewport-fit=cover` and
  safe-area insets).
- **Add to Home Screen:** a web app manifest (`src/app/manifest.ts`), iPhone and Android icons (including Android's
  maskable icons) and an Apple home-screen title, so Cadence opens full-screen like an app with its own icon.

## How it is put together

| File | What it does |
|---|---|
| `src/lib/crud.ts`, `src/lib/entities.tsx` | Each simple screen is described once (fields, columns, validation); the list, form and save/delete are generic |
| `src/components/entity-pages.tsx`, `entity-form.tsx`, `children.tsx` | The generic list and form, and the child tables edited on a parent's page |
| `src/app/(admin)/intervals/[id]/page.tsx` | The interval hub |
| `src/lib/compile.ts` | Database -> engine input + the uniform compiled-rules list. (`datamodel/compile_interval.py` is an older Python version kept for the data-model test; it does not know backup, site split or personal academic days) |
| `src/app/(admin)/assignments/`, `src/app/assignment-actions.ts`, `src/components/institutions-form.tsx` | The participant list and the per-participant, per-interval page |
| `src/lib/ai.ts`, `src/lib/assist.ts`, `src/lib/rule-interpreter.ts` | The Anthropic API call (forced tool use), and the three readers: rules, backup rules, special-day changes; each falls back to the keyword reader |
| `src/lib/backup-rules.ts`, `src/components/backup-rules-*.tsx`, `src/app/backup-actions.ts` | Backup shift rules |
| `src/components/special-day-form.tsx`, `src/app/special-day-actions.ts` | Special staffing days |
| `src/app/prior-actions.ts` | Shifts entered for the previous interval (typed, pasted or uploaded) |
| `src/lib/prior-import.ts` | Reading those shifts out of an uploaded .xlsx/.csv |
| `src/lib/auth.ts` | Who is signed in: the signed session cookie, the group they are working in, their role there (member, system administrator or Cadence support), view-only and Edit, and the checks every page and action starts with |
| `src/lib/db.ts`, `src/lib/request-state.ts` | The database client; refuses writes from view-only support and logs writes made with Edit on |
| `src/app/org-actions.ts`, `src/app/company/`, `src/app/system/`, `src/components/org-bar.tsx`, `console-shell.tsx` | Switching group, the Edit switch, notifications, the company and system consoles, the group menu, support bar and one-time password box |
| `src/lib/onboarding.ts`, `src/lib/notify.ts`, `src/lib/email.ts` | New accounts and temporary passwords; notifications and sending them; the email providers |
| `src/lib/scope.ts` | Institutions are found through the group's system |
| `src/lib/accounts.ts`, `passwords.ts` | Sign-in, the guessing limit, one-time links, who may change whom, password storage |
| `src/lib/program-setup.ts` | First-time setup, what an empty program starts with, the demo program, start over |
| `src/app/account-actions.ts`, `src/components/access-manager.tsx`, `auth-forms.tsx` | The sign-in, join, setup, account and access screens |
| `scripts/migrate.mjs` | Brings a database up to date without removing anything; runs at every start of a hosted site |
| `../Dockerfile`, `../render.yaml`, `../DEPLOY.md` | The hosted build, the hosting service's setup file, and the step-by-step guide |
| `src/lib/engine.ts` | Starts the engine as a background process, follows it, imports its result, cancels it. The one file to change when the engine moves to its own server |
| `src/lib/schedules.ts` | The publishing rules (what blocks it, what needs a tick), publish and unpublish |
| `src/app/(admin)/intervals/[id]/schedules/[sid]/` | The review page, the run-status address the page polls, and the spreadsheet download |
| `src/components/run-progress.tsx` | The live progress display |
| `src/components/schedule-calendar.tsx`, `src/app/print/schedules/[sid]/` | The calendar view, and its printable page |
| `src/lib/rule-templates.json`, `rule-templates.ts`, `rules.ts`, `src/components/rule-describe.tsx` (the AI conversation that makes and changes rules; `rule-form.tsx` is no longer shown anywhere), `src/app/rule-actions.ts` | The rule template library, the one rule form generated from it (with the rule conversation), saving, publishing and review |
| `src/lib/rule-chat.ts` | The conversation about one rule (Claude, or the keyword reader) |
| `src/lib/schedule-edit.ts`, `src/app/schedule-edit-actions.ts`, `src/components/schedule-editor.tsx`, `src/lib/rule-explain.ts` | Editing a schedule by hand: the rows, the check after every move (runs `../check.py`), saving as a new draft, and which rule a checker message is about |
| `src/lib/schedule-chat.ts`, `src/lib/schedule-ai.ts`, `src/app/schedule-chat-actions.ts`, `src/components/schedule-chat.tsx` | The conversation about a schedule: plan, why, proposed rule, running the fix; and the AI's explanation of a broken rule |
| `src/lib/rule-interpreter.ts`, `src/components/assist-panel.tsx` | Plain English -> proposed rule |
| `src/lib/domain.ts` | Academic sessions, allowance counting, conflict notes |
| `src/lib/calendar.ts` | The .ics feed |
| `prisma/migrations/` | `0001_init` (tables), `0002_constraints` (no overlapping assignments or intervals, one published schedule per interval, ...) and `0003_schedule_runs` (engine runs: one at a time per interval, only a finished schedule can be published) and `0004_accounts` (passwords, one-time links, sign-in limits) and `0005_assignments_backup` (assignments per interval, site shares and date windows, required time off, personal academic days, backup shifts, previous-interval shifts; clears old per-assignment counts) and `0006_days_in_a_row` (adds the "Max days worked in a row" rule, 6, to existing programs) and `0007_rule_targets_publish_ai` (several targets per rule, draft/published, who reviewed a rule, the AI conversations; existing rules are published, those needing review become drafts) and `0008_swaps` (swap requests) and `0014_graduation_year_swap_parties` (graduation year; everyone in a swap accepting it) and `0015_uth_wednesday_nights_calendar_day_off` and `0016_uth_vacation_wednesday_weekend_dugout` (UT Houston's rules of 13 Dec, added once), `0017_requests_by_date_roles_in_hours` and `0018_shift_history` and `0020_shift_counts_any_institution` (a shift that does not count, a shift open to every institution) and `0021_uth_ite_exam` (UT Houston's ITE week) and `0019_uth_block8_admin_final` (a draft Block 8 run for UT Houston copied from the shift admin's final schedule, rules not applied; added once) and `0009_systems_notifications` (systems; institutions move to the system; system and company administrators; temporary passwords; notifications; the support log) |

## Tests

Everything signs in through the real sign-in form.

    npm run db:reset && npm run build && npm start         # then, in another shell:
    node e2e/smoke.cjs            # every list, edit and new page loads without browser errors
    node e2e/import.cjs           # 22 checks: importing people from a workbook and from pasted rows (no sign-ins, no notifications)
    node e2e/backup-rules.cjs     # 14 checks: the backup rules added 10 Dec 2026, read from Cade's own words, set by hand, saved, compiled
    node e2e/publish-anyway.cjs   # 15 checks: the hard stop and Publish anyway for a schedule that breaks hard rules
    npm run db:reset && node e2e/other-groups.cjs     # 9 checks: the Generate panel asks about people in another group, the choice is required, the review page and audit log say what was chosen (about 2 minutes)
    npm run db:reset && npx tsx tests/other-groups-check.ts  # 24 checks: matching by email, published only, other time zones, accounted for vs ignored (two engine runs), rest around the other group's shifts, the hand-edit check (about 2 minutes)
    npm run db:reset && node e2e/launch.cjs   # 25 checks: Launch new residency program (three groups, their roles, the ACGME Rules Bundle, time zone, first administrator at either level or none, a name already taken, audit log)
    node e2e/access-levels.cjs    # 21 checks: Participant, Group Administrator and System Administrator on Sign-in & access (who may give which, guards, non-member system administrators, notifications)
    node e2e/mobile.cjs           # 67 checks: phones (iPhone, Android), tablet and desktop frames, the drawer and tabs, cards, 16px fields, no sideways scrolling on any page, home-screen setup
    node e2e/calendar.cjs         # 46 checks: the Calendar page (group and system, month and interval, every filter, highlights, residents, phone)
    node e2e/landing.cjs          # 23 checks: the landing page, Log in and pricing buttons, the demo form (refusals, robots), the requests in the console, phone width
    node e2e/flows.cjs            # 56 checks in a real browser (Playwright): the input screens, and rules made and changed only through the AI chat (read-back, confirm, drafts, publish, review, chiefs)
    npm run db:reset && node e2e/schedule.cjs          # 59 checks: generate -> review (including the calendar views) -> publish, with the real engine (about 3 minutes)
    npm run db:reset && node e2e/assignments.cjs       # 63 checks: assignments, academic exceptions, special days, backup, previous interval (typed, pasted, uploaded), optimize (about 3 minutes)
    npm run db:reset && npx tsx tests/engine-check.ts  # 46 checks on the engine runner, including optimize, no browser needed
    npm run db:reset && node e2e/uploads.cjs           # 21 checks: the Setup File on the company console, the block schedule upload, loading again
    npm run db:reset && npx tsx tests/academic-attendance-check.ts  # 13 checks: whole-program, whole-group, role and individual academic days
    npm run db:reset && npx tsx tests/academic-work-check.ts  # 9 checks: an academic day counted as a day worked (wording, engine input, warnings)
    npm run db:reset && npx tsx tests/hard-rules-check.ts  # 25 checks: role grid, institutions and 6 days in a row, both solvers and optimize, the pre-run check, the review page's causes (about 4 minutes)
    npm run db:reset && npx tsx tests/optional-places-check.ts  # 11 checks: shifts that can take 1-2 and a 0-1 Dugout used to reach everyone's minimum (about 2 minutes)
    npm run db:reset && npx tsx tests/grid-property-check.ts  # 150 random role grids (with roles sharing levels): what the engine is told equals the grid and institutions, for every person and shift
    AI_PROVIDER=mock npx tsx tests/backup-reader-check.ts  # the built-in backup-rule reader on 10 realistic phrasings
    npm run db:reset && npx tsx tests/prior-import-check.ts  # 7 checks: uploading the previous schedule from Cadence's own download, a program grid, day-number headers, a .csv list
    npx tsx tests/ai-check.ts                          # 22 checks on the Claude readers and conversations (rule, schedule, broken-rule explanation) against a stand-in API server (and the fallback)
    npm run db:reset && npx tsx tests/accounts-check.ts  # 61 checks on sign-in, links, limits, setup and start over, no browser needed
    npm run db:reset && node e2e/org.cjs              # 47 checks: company console, a new customer, support view-only and Edit (logged), temporary passwords, system and group administrators (adding, removing, limiting to groups), groups with their own institutions, copying a group's setup, rename / archive / restore, isolation, notifications
    npm run db:reset && npx tsx tests/notify-check.ts  # 11 checks: notifications kept, emailed once, email turned off, the welcome email's temporary password (never stored)
    npm run db:reset && npx tsx tests/audit-check.ts   # 13 checks: client address, the generation limit, simultaneous swaps
    npx tsx tests/upload-size-check.ts                 # a workbook that unpacks to 60 MB is refused; a normal one reads
    node e2e/audit.cjs                                 # 4 checks: tampered form choices refused, archived values kept, the not-found page
    npm run db:reset && python tests/verify_stored.py  # the stored schedule passes the independent rule check
    npm run db:reset && npx tsx tests/pair-rules-check.ts  # 9 checks: a hard "never at the same time" and a soft "only when the other is on" rule, both solvers, every stored shift checked from clock times (about 2 minutes)
    npm run db:reset && node e2e/swaps.cjs            # 41+ checks: publish; a resident picks a shift on Shift swaps and sends a swap; the others accept on their tab (calendar grid), the administrator approves seeing its rule breaches, it goes live (independent check after); several shifts at once (packages covering both, from the resident's grid and from an administrator ticking two and making one); one declines; backup days; cover declined; approve anyway (about 5 minutes)
    npm run db:reset && node e2e/equity.cjs           # 20 checks: graduation year on the form and from a roster; the Equity Dashboard against the database
    npm run db:reset && node e2e/equity-table.cjs     # 22 checks: SD on the dashboard; the spreadsheet view (dates, four tabs, one participant); the Excel download
    npm run db:reset && npx tsx tests/class-equity-check.ts  # 27 checks: SD, the spreadsheet numbers and workbook, class ranges compiled from the residency so far, a real run
    npm run db:reset && node e2e/live-edit.cjs        # 33+ checks: requests by date, roles in hours, stop early, edit the published schedule from the Calendar, shift history, rule settings
    npm run db:reset && npx tsx tests/hours-check.ts  # 6 checks: a role in hours compiled and scheduled
    npm run db:reset && npx tsx tests/roles-check.ts  # 21 checks: roles from the assignment, role institutions, the next interval's shifts and the roles before and after in the engine input, a real run across both boundaries
    npm run db:reset && npx tsx tests/periodic-check.ts      # periodic participants: put on intervals, compiled, scheduled within their days and counts
    npm run db:reset && node e2e/round-dec19.cjs             # posted shifts, what a swap requester needs off, profile change requests, periodic participants, in a browser
    npm run db:reset && npx tsx tests/rotation-roles-check.ts  # role rules about days of the interval, a share of shifts, a 0-hour role: from the database to the engine, and a real run
    npm run db:reset && node e2e/roles.cjs            # 29 checks: no role on the profile, the role on the assignment, role institutions and "defined by role", a role's rules by AI chat, archiving an interval
    npm run db:reset && npx tsx tests/exam-check.ts   # 19 checks: an exam shift on four special days, exactly one each, compiled, scheduled, saved (about 2 minutes)
    npm run db:reset && npx tsx tests/rules-dec13-check.ts  # 11 checks: vacation-only Wednesday nights, whole weekend off, filling a surplus shift: read, compiled, scheduled
    npm run db:reset && npx tsx tests/equity-check.ts  # 20 checks: mean/median/mode, counts and class figures by hand, the two new rules read and compiled
    npm run db:reset && node e2e/upload.cjs           # download a run, edit shifts and backup days in the workbook / CSV, upload, publish; every refusal (about 2 minutes)
    npm run db:reset && node e2e/editor-change.cjs    # 17 checks: double-click to change a shift (open, has room, swap, off, an empty day), saved within each shift's maximum (about 2 minutes)
    npm run db:reset && npx tsx tests/time-off-check.ts  # 16 checks: required time off as a span and specific shifts on/off: engine input, a real run, the rule check's words, migration 0013
    npm run db:reset && node e2e/editor-backup.cjs    # 17 checks: moving backup days by hand (to someone, to open, back, trading days, the backup rules checked, saved in the new draft) (about 2 minutes)
    npm run db:reset && node e2e/editor.cjs           # 19 checks: editing by hand (warnings, undo, save as a draft) and the schedule conversation through to a fix run (about 3 minutes)

    # a new hosted site, from first visit to start over (61 checks, about 2 minutes). Needs an EMPTY database:
    npm run db:reset -- --empty && SETUP_KEY=a-long-setup-key-123 npm start
    SETUP_KEY=a-long-setup-key-123 node e2e/accounts.cjs

`accounts.cjs` covers: a new site sending its first visitor to setup; setup refused without the key and closed
after use; security headers; nothing reachable signed out; the demo people unable to sign in; invite links
(shown once, single use, weak passwords refused); what residents and chiefs cannot open; the lock after five
wrong passwords and the reset that clears it; switching a sign-in off signing the person out at once; a second
administrator; not being able to demote or remove yourself; a password change signing other devices out; forged
sign-in cookies refused; a schedule generated and published by the engine; and start over.

`accounts-check.ts` covers the same rules directly, plus what a browser cannot easily show: expired links, two
people using one link or submitting setup at the same moment, the lock ending, the limit per network address,
an over-long email, the last-administrator rule, the database refusing a mixed-case email, and start over
leaving a second program untouched.

`flows.cjs` covers: access by role; the hub tabs; allowance counted per day; resident submit, stop at the
allowance, admin approve and turn off; overlapping assignments and intervals refused; end before start;
end time across midnight; area must match institution; admin override; conflicts shown on lists; archive
instead of delete and restore; rule form validation; describing a rule (read back with who and when, nothing saved
until Save, edit before saving, words that cannot be counted not guessed); system rules not deletable; approval setting.

`schedule.cjs` covers: the generate panel and its warnings; a run in progress, with a second one refused; cancel;
the result opening by itself; the summary accounting for every shift; both grids showing each filled shift once;
vacation kept clear; every person inside their contract range; goals, per-person figures and the spreadsheet; the
calendar (28 day boxes, every filled shift and backup day named once, each hospital's view holding only its own
shifts and the two adding up to the combined view, the printable page with all three views);
residents unable to see drafts, the review page or run status; a schedule flagged after its inputs change and
publishing refused without the tick; the resident's page and calendar link carrying exactly the published
shifts; a newer schedule replacing the published one; unpublish; discard; and inputs that cannot be staffed,
shown with open shifts and reasons.

`engine-check.ts` covers the same runner without a browser, plus the failure cases: Python missing, engine folder
missing, the engine stopping with an error (reason shown, its output kept, nothing saved), a run whose process has
died, a second published schedule refused by the database, and the next interval inheriting exactly the published
schedule's last week (same people, same start and end times).

`assignments.cjs` covers: the participant list (role filter, sorting, search); assign and remove; split percentages
that do not add to 100% and dates outside the interval refused; adjustments; required time off with a time window;
no nights and notes; personal academic days; each of these in the compiled rules; a date an academic day does not
happen; Replace listing inactive shifts and refusing an empty day; Modify read into lines and saved; backup rules
read from words, saved and reflected in the role grid; previous-interval shifts entered and pasted, a bad paste
refused whole; backup days on the review page; and Optimize producing a new draft.

`verify_stored.py` reads a generated schedule back out of the database and runs the engine's independent checker on
those rows alone: no hard rule broken, every goal score in the report reproduced, every stored time equal to the
shift it stands for; and the stored backup days pass the separate backup checker. It starts the run in one process and collects it from another, which is what a web server
restart looks like to the engine. It passes with both engines (`ENGINE_BACKEND=highs` and `cpsat`).

## What has and has not been checked

Checked here: `prisma validate` and `prisma generate` (Prisma 7.10.1) pass; type-check and production build
pass; every suite above passes against a production build. The hosted layout was also assembled by hand,
following the steps in `Dockerfile` (site built with no settings file; engine in its own Python environment;
started as an unprivileged user with only the hosting service's settings; brand-new database), and
`accounts.cjs` passes against that.

The 1 Dec 2026 changes (rules, editing by hand, the AI conversations) were checked with every suite above except
`e2e/accounts.cjs`, plus the engine's own Python suites (`tests/test_model_vs_validator.py` now includes personal rules,
and the new `tests/test_personal_rules.py`), with both engines (HiGHS and OR-Tools CP-SAT). Migration 0007 was also
applied to a database holding data from before it.

Not checked:

* **The Docker build itself and a real deployment.** Docker's base images could not be downloaded here, and
  nothing has been deployed to a hosting service. See `DEPLOY.md`.
* **The migration SQL has not been through Prisma's migration engine**, whose binary could not be downloaded
  here. The migrations are plain SQL, applied by `scripts/migrate.mjs`, which records them in the table and form
  Prisma's tool uses; whether Prisma's tool then accepts that record has not been tried. The resulting tables
  were compared column by column with the schema.
* **HTTPS and a real proxy.** The sign-in cookie is marked secure when the site is reached over HTTPS; that
  path, and how the hosting service reports a visitor's network address, were not exercised here.
* **Generating has only been tried on the demo program** from the app (18 people, 265 shifts, about 45 seconds on
  the quick setting). The engine alone has been tested on programs of 50-70 residents and about 1,000 shifts,
  which took about 5 minutes and used about 400 MB of memory; that size has not been run through the app.
* **The engine and the web app must be on the same machine, and there must be exactly one server.** If the
  server is replaced while the engine is running (a deploy or restart), the run is lost and the site says so.
* No security review, audit or penetration test has been done.
* **Claude itself has not been called from here**: the Anthropic API was not reachable. The calls were tested against a
  stand-in server that answers the way the API documents (`tests/ai-check.ts`), and every screen was tested with the
  keyword reader. The first real test is on your site once the key is added. This includes the rule and schedule
  conversations and the broken-rule explanations added on 1 Dec 2026.
* The calendar feed has been checked for format and content, not subscribed to from Google or Apple.

## Not built yet

* Email is built but off until a domain and an email service are set up (see DEPLOY.md, Part 7).
* Two-step sign-in, and self-service "forgot my password".
* In the hand editor: adding a person to an optional place above a shift's minimum, and moving backup days.
* Self-service sign-up for new customers, and payment. Archiving a system or group from the consoles.
* A screen for reading the audit log; exporting or deleting one person's data.
* Linting: ESLint's TypeScript support does not yet work with TypeScript 7, which this project uses.
* One kind of rule is still "stored only": per-role headcount. The review page says so.
* Swaps: text-message notices, open-shift pickup, and swapping a shift for a backup day (or the other way round).
* An AI-written explanation of a schedule (why something was or was not possible, using the admin's notes). The notes are
  stored and shown with the compiled rules, ready for it.
* Backup and the clinical schedule are decided one after the other, not together, so a clinical schedule is never
  changed to make backup easier.
* Bulk tools (import participants, copy an interval's setup, yearly role promotion).
