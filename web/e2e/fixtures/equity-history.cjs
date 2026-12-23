// Test data for the equity spreadsheet and the class-equity rules: three past blocks of published shifts in the demo
// group (Sep-Nov 2026), spread unevenly over its 18 people, and graduation years 2027 / 2028 / 2029 (six each).
//   node e2e/fixtures/equity-history.cjs        (after npm run db:reset)
const { Client } = require("pg");
require("dotenv/config");
(async () => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  let seed = 20261223;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const people = (await pg.query(`select id from "Participant" where "programId"='prog_demo' and active order by "lastName","firstName"`)).rows.map((r) => r.id);
  for (let i = 0; i < people.length; i++) await pg.query(`update "Participant" set "graduationYear"=$1 where id=$2`, [2027 + (i % 3), people[i]]);
  const shifts = (await pg.query(`select * from "Shift" where "programId"='prog_demo' and active and not "isBackup" order by id`)).rows;
  // each person leans toward some shifts: a weight per (person, shift)
  const lean = people.map(() => shifts.map(() => 0.3 + rnd() * 1.7));
  const blocks = [["Hist 1", "2026-08-17"], ["Hist 2", "2026-09-14"], ["Hist 3", "2026-10-12"]];
  await pg.query(`delete from "ScheduledShift" where "scheduleId" like 'sch_hist%'`);
  await pg.query(`delete from "Schedule" where id like 'sch_hist%'`);
  await pg.query(`delete from "Interval" where "programId"='prog_demo' and name like 'Hist %'`);
  let n = 0;
  const q = [];
  for (const [name, start] of blocks) {
    const iv = `iv_${name.replace(" ", "").toLowerCase()}`, sch = `sch_${name.replace(" ", "").toLowerCase()}`;
    const s0 = new Date(start + "T00:00:00Z"), e0 = new Date(s0.getTime() + 27 * 864e5);
    await pg.query(`insert into "Interval"(id,"programId",name,"startDate","endDate",status,"publishedAt") values($1,'prog_demo',$2,$3,$4,'PUBLISHED',now())`, [iv, name, start, e0.toISOString().slice(0, 10)]);
    await pg.query(`insert into "Schedule"(id,"intervalId",source,status,"publishedAt","runStatus") values($1,$2,'SOLVER','PUBLISHED',now(),'DONE')`, [sch, iv]);
    for (let d = 0; d < 28; d++) {
      const day = new Date(s0.getTime() + d * 864e5), wd = day.getUTCDay();
      const busy = new Set();
      shifts.forEach((s, j) => {
        if (!s.daysOfWeek.includes(wd)) return;
        const free = people.map((p, i) => [p, i]).filter(([p]) => !busy.has(p));
        const tot = free.reduce((a, [, i]) => a + lean[i][j], 0);
        let x = rnd() * tot, who = free[0];
        for (const f of free) { x -= lean[f[1]][j]; if (x <= 0) { who = f; break; } }
        busy.add(who[0]);
        const st = new Date(day.getTime() + s.startMinute * 6e4), en = new Date(st.getTime() + s.durationMinutes * 6e4);
        q.push([`hs_${sch}_${d}_${j}`, sch, who[0], s.institutionId, s.categoryId, s.id, s.name, day.toISOString().slice(0, 10), st, en]);
        n++;
      });
    }
  }
  for (const v of q) await pg.query(`insert into "ScheduledShift"(id,"scheduleId","participantId","institutionId","categoryId","shiftId",name,"dutyDate","startsAt","endsAt") values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, v);
  console.log(`${n} past shifts in 3 published blocks; graduation years set for ${people.length} people`);
  await pg.end();
})();
