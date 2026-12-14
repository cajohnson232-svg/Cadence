-- 14 Dec 2026, at Cade's request (no AI key yet, so added here like 0015 and 0016): UT Houston's residents take the
-- in-training exam (ITE) in Block 9, 8am-1pm on Tue 23, Wed 24, Thu 25 and Fri 26 Feb 2027.
--   * an "ITE Exam" shift: shown on the schedule, not counted in anyone's shift total (0020), open to people at either
--     hospital; inactive, so it runs only on the special staffing days below; 8-12 people a day (the engine picks)
--   * every resident in the interval takes exactly one (hard: at most one, at least one)
--   * hard: no night shift, and no 1600 swing (Critical Care Swing, MHH Swing), the day before their ITE
--   * soft, priority 1, weight 10: no evening shift and no Wednesday swing the day before
--   * no Conference (Thu 25 Feb) and no Chief Days (Wed 24 Feb, into Thursday) that week
--   * Thu 25 Feb has no Conference, so T1, T1-Upper, M1, M1-Upper, Critical Care Day and Gold Pod Day - Upper run
-- Only on a database that has that group and those shifts (fixed ids, added once); elsewhere it adds nothing.

INSERT INTO "Shift" ("id", "programId", "institutionId", "categoryId", "name", "startMinute", "durationMinutes", "daysOfWeek",
                     "minParticipants", "maxParticipants", "active", "countsTowardTotal", "anyInstitution")
SELECT 'uth_ite_exam', p.id, 'cmwjx6z09000n01p1gn2iywjq', 'cmwjx5zut000d01p1ca5esfy2', 'ITE Exam', 480, 300, ARRAY[1, 2, 3, 4],
       8, 12, false, false, true
FROM "Program" p
WHERE p.id = 'cmwjx5zu8000001p15jkyr9p3'
  AND EXISTS (SELECT 1 FROM "Institution" WHERE id = 'cmwjx6z09000n01p1gn2iywjq' AND "programId" = p.id)
  AND EXISTS (SELECT 1 FROM "ShiftCategory" WHERE id = 'cmwjx5zut000d01p1ca5esfy2' AND "programId" = p.id)
ON CONFLICT ("id") DO NOTHING;

-- the special staffing days (LBJ on all four days for the exam; LBJ and MHH on Thursday for the day shifts)
INSERT INTO "SpecialStaffingDay" ("id", "programId", "institutionId", "date", "name", "mode", "changeText")
SELECT v.id, 'cmwjx5zu8000001p15jkyr9p3', v.inst, v.d::date, v.name, 'MODIFY', v.txt
FROM (VALUES
  ('uth_ite_day_0223', 'cmwjx6z09000n01p1gn2iywjq', '2027-02-23', 'ITE exam', 'ITE Exam 8am-1pm, 8 to 12 residents (every resident takes it on one of the four days).'),
  ('uth_ite_day_0224', 'cmwjx6z09000n01p1gn2iywjq', '2027-02-24', 'ITE exam', 'ITE Exam 8am-1pm, 8 to 12 residents (every resident takes it on one of the four days).'),
  ('uth_ite_day_0225', 'cmwjx6z09000n01p1gn2iywjq', '2027-02-25', 'ITE exam, no conference', 'ITE Exam 8am-1pm, 8 to 12 residents. No conference, so Critical Care Day and Gold Pod Day - Upper run.'),
  ('uth_ite_day_0226', 'cmwjx6z09000n01p1gn2iywjq', '2027-02-26', 'ITE exam', 'ITE Exam 8am-1pm, 8 to 12 residents (every resident takes it on one of the four days).'),
  ('uth_ite_mhh_0225', 'cmwjx6iii000m01p165ojy082', '2027-02-25', 'ITE week, no conference', 'No conference, so T1, T1-Upper, M1 and M1-Upper run.')
) AS v(id, inst, d, name, txt)
WHERE EXISTS (SELECT 1 FROM "Shift" WHERE id = 'uth_ite_exam')
  AND EXISTS (SELECT 1 FROM "Institution" WHERE id = v.inst AND "programId" = 'cmwjx5zu8000001p15jkyr9p3')
ON CONFLICT DO NOTHING;

INSERT INTO "SpecialStaffingShift" ("id", "specialStaffingDayId", "action", "shiftId", "name", "minParticipants", "maxParticipants")
SELECT v.id, v.day, 'ADD', v.shift, v.name, v.mn, v.mx
FROM (VALUES
  ('uth_ite_line_0223', 'uth_ite_day_0223', 'uth_ite_exam', 'ITE Exam', 8, 12),
  ('uth_ite_line_0224', 'uth_ite_day_0224', 'uth_ite_exam', 'ITE Exam', 8, 12),
  ('uth_ite_line_0225', 'uth_ite_day_0225', 'uth_ite_exam', 'ITE Exam', 8, 12),
  ('uth_ite_line_0226', 'uth_ite_day_0226', 'uth_ite_exam', 'ITE Exam', 8, 12),
  ('uth_ite_ccd_0225',  'uth_ite_day_0225', 'cmwl33hon002j01p1ajntxqms', 'Critical Care Day', NULL::int, NULL::int),
  ('uth_ite_gpd_0225',  'uth_ite_day_0225', 'cmwkmvy6d002g01p1mdoj35ua', 'Gold Pod Day - Upper', NULL, NULL),
  ('uth_ite_t1_0225',   'uth_ite_mhh_0225', 'cmwl3ks66003501p1pqrh7ytb', 'T1', NULL, NULL),
  ('uth_ite_t1u_0225',  'uth_ite_mhh_0225', 'cmwl3kb18003401p10nj8rskx', 'T1-Upper', NULL, NULL),
  ('uth_ite_m1_0225',   'uth_ite_mhh_0225', 'cmwl3dcec002t01p1s108hkwn', 'M1', NULL, NULL),
  ('uth_ite_m1u_0225',  'uth_ite_mhh_0225', 'cmwl3cyvq002s01p14i7iq25b', 'M1-Upper', NULL, NULL)
) AS v(id, day, shift, name, mn, mx)
WHERE EXISTS (SELECT 1 FROM "SpecialStaffingDay" WHERE id = v.day)
  AND EXISTS (SELECT 1 FROM "Shift" WHERE id = v.shift AND "programId" = 'cmwjx5zu8000001p15jkyr9p3')
ON CONFLICT ("id") DO NOTHING;

-- no Conference on Thursday 25 Feb, no Chief Days on Wednesday 24 Feb (22:01, into Thursday)
INSERT INTO "AcademicDayOccurrence" ("id", "academicDayId", "date", "cancelled")
SELECT v.id, v.ad, v.d::date, true
FROM (VALUES
  ('uth_ite_no_conf_0225', 'cmwmrw9zd01oc01munxipq14u', '2027-02-25'),
  ('uth_ite_no_chief_0224', 'cmxiedx6v00lt01mgbtyegoj1', '2027-02-24')
) AS v(id, ad, d)
WHERE EXISTS (SELECT 1 FROM "AcademicDay" WHERE id = v.ad AND "programId" = 'cmwjx5zu8000001p15jkyr9p3')
ON CONFLICT DO NOTHING;

-- the rules, published, for the whole group, active on the four exam days (Cade's wording kept)
INSERT INTO "Rule" ("id", "programId", "scope", "template", "params", "level", "weight", "priority", "activeFrom", "activeTo",
                    "originalText", "notes", "source", "status", "publishedAt", "publishedById", "createdById", "createdAt", "updatedAt")
SELECT v.id, p.id, 'PROGRAM', v.template, v.params::jsonb, v.level::"RuleLevel", v.weight, v.priority, '2027-02-23'::date, '2027-02-26'::date,
       v.original, v.notes, 'AI_ASSISTED', 'PUBLISHED', now(), u.id, u.id, now(), now()
FROM (VALUES
  ('uth_ite_at_most_one', 'count', '{"match": {"shift_ids": ["uth_ite_exam"]}, "op": "max", "n": 1, "unit": "shifts", "per": "window"}', 'HARD', NULL::int, NULL::int,
   'Every resident assigned to block 9 has to take exactly 1 ITE Exam shift.', 'At most one ITE Exam shift (with the rule below: exactly one).'),
  ('uth_ite_at_least_one', 'count', '{"match": {"shift_ids": ["uth_ite_exam"]}, "op": "min", "n": 1, "unit": "shifts", "per": "window"}', 'HARD', NULL, NULL,
   'Every resident assigned to block 9 has to take exactly 1 ITE Exam shift.', 'At least one ITE Exam shift. Missing it counts before any open shift.'),
  ('uth_ite_no_night_before', 'sequence', '{"first": {"match": {"shift_ids": ["uth_ite_exam"]}}, "direction": "before", "within": 1, "then": {"category_ids": ["cmwjx5zuu000f01p1xonul7m8"]}}', 'HARD', NULL, NULL,
   'No Night shift the night before the ITE Exam shift. Hard constraint for this special staffing.', 'Any night shift belonging to the day before.'),
  ('uth_ite_no_swing_before', 'sequence', '{"first": {"match": {"shift_ids": ["uth_ite_exam"]}}, "direction": "before", "within": 1, "then": {"shift_ids": ["cmwl36dt1002m01p1d3cfncuk", "cmwl3fnrr002y01p1y7bhc20z"]}}', 'HARD', NULL, NULL,
   'No swing shift before the ITE Exam shift. Hard constraint for this special staffing.', 'The 1600 swings (Critical Care Swing, MHH Swing). Wednesday swings are in the soft rule below.'),
  ('uth_ite_no_evening_before', 'sequence', '{"first": {"match": {"shift_ids": ["uth_ite_exam"]}}, "direction": "before", "within": 1, "then": {"category_ids": ["cmwjx5zuu000e01p15zwxs56g"]}}', 'SOFT', 10, 1,
   'Ideally would like to not work E or WedSwing the night before, but not a hard rule. soft rule with highest priority', 'Evening shifts the day before.'),
  ('uth_ite_no_wswing_before', 'sequence', '{"first": {"match": {"shift_ids": ["uth_ite_exam"]}}, "direction": "before", "within": 1, "then": {"shift_ids": ["cmwl36z0o002n01p18s09swki", "cmwl3g51c002z01p1qqd1cyx2"]}}', 'SOFT', 10, 1,
   'Ideally would like to not work E or WedSwing the night before, but not a hard rule. soft rule with highest priority', 'Wednesday swings (Critical Care WSwing, MHH WSwing) the day before.')
) AS v(id, template, params, level, weight, priority, original, notes)
JOIN "Program" p ON p.id = 'cmwjx5zu8000001p15jkyr9p3'
JOIN "User" u ON u.id = 'cmwjx5zv0000k01p14j628sbw'
WHERE EXISTS (SELECT 1 FROM "Shift" WHERE id = 'uth_ite_exam')
ON CONFLICT ("id") DO NOTHING;
