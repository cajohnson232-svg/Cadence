-- 16 Dec 2026, at Cade's request: UT Houston's 38 rotation roles (12 PGY-1, 12 PGY-2, 5 chief PGY-3, 9 PGY-3), added next to
-- PGY-1, PGY-2, PGY-3 and PGY-3 Chief, which stay as they are. Added here like 0015, 0016 and 0021: only on a database that has
-- that group, its two institutions and Cade's account; fixed ids, added once, nothing existing is changed.
--   * each role counts hours per interval, with Cade's minimum and maximum (0 for rotations outside the department)
--   * its institutions: MHH only, LBJ only, or both with the default share of shifts at each (50/50, or 75% LBJ and 25% MHH);
--     none for the rotations outside the department
--   * its shifts: every shift the PGY-1, PGY-2 or PGY-3 role can work today, at the role's institutions (explicit rows, so the
--     role grid shows them ticked and unticked). The ITE Exam keeps no row, as for every other role. Chief PGY-3 roles take the
--     PGY-3 role's shifts, as Cade wrote, and level 4 like PGY-3 Chief (so they attend Chief Days)
--   * the rules Cade gave that Cadence can hold now, published: no night shift heading into vacation (hard) on the -V roles in
--     the department, and at least 16 of 20 shifts (80%) Peds shifts on P1 MHH PEM (hard)
--   * the rules that wait on a feature (which institution first in a split, days off counted from the start or end of the
--     interval, the day before or after the rotation): kept on the role with Cade's wording as notes that are switched off,
--     so they show on the role's page and never reach the engine
-- "Must take into account the intervals before and after ... hours and calendar days worked in a 7 day period" is the group's
-- own hard rules (60 hours in 7 days, 6 days in a row, 24 hours off in 7), which already reach across into the intervals
-- before and after (0022), so it needs no rule of its own.

-- the roles
INSERT INTO "Role" ("id", "programId", "name", "level", "contractUnit", "defaultMinHours", "defaultMaxHours", "active")
SELECT v.id, p.id, v.name, v.level, 'HOURS'::"ContractUnit", v.hmin, v.hmax, true
FROM (VALUES
  ('uth_role_p1_mhh', 'P1 MHH', 1, 160, 160),
  ('uth_role_p1_lbj_mhh', 'P1 LBJ/MHH', 1, 160, 160),
  ('uth_role_p1_mhh_lbj', 'P1 MHH/LBJ', 1, 160, 160),
  ('uth_role_p1_lbj', 'P1 LBJ', 1, 160, 160),
  ('uth_role_p1_lbj_v', 'P1 LBJ-V', 1, 120, 120),
  ('uth_role_p1_mhh_ems1', 'P1 MHH EMS1', 1, 120, 120),
  ('uth_role_p1_mhh_ems4', 'P1 MHH EMS4', 1, 120, 120),
  ('uth_role_p1_mhh_pem', 'P1 MHH PEM', 1, 160, 160),
  ('uth_role_p1_ortho_v', 'P1 Ortho-V', 1, 0, 0),
  ('uth_role_p1_micu', 'P1 MICU', 1, 0, 0),
  ('uth_role_p1_anes_ob', 'P1 Anes/OB', 1, 0, 0),
  ('uth_role_p1_us_v', 'P1 US-V', 1, 0, 0),
  ('uth_role_p2_mhh', 'P2 MHH', 2, 152, 152),
  ('uth_role_p2_lbj', 'P2 LBJ', 2, 152, 152),
  ('uth_role_p2_lbj3_mhh1', 'P2 LBJ3/MHH1', 2, 152, 152),
  ('uth_role_p2_mhh1_lbj3', 'P2 MHH1/LBJ3', 2, 152, 152),
  ('uth_role_p2_trauma_mhh', 'P2 Trauma/MHH', 2, 80, 80),
  ('uth_role_p2_mhh_trauma', 'P2 MHH/Trauma', 2, 80, 80),
  ('uth_role_p2_lbj_v', 'P2 LBJ-V', 2, 112, 112),
  ('uth_role_p2_elective', 'P2 Elective', 2, 0, 0),
  ('uth_role_p2_tch_v', 'P2 TCH-V', 2, 0, 0),
  ('uth_role_p2_mhsw_v', 'P2 MHSW-V', 2, 0, 0),
  ('uth_role_p2_sticu', 'P2 STICU', 2, 0, 0),
  ('uth_role_p2_picu_panes', 'P2 PICU/PAnes', 2, 0, 0),
  ('uth_role_cp3_mhh', 'CP3 MHH', 4, 128, 128),
  ('uth_role_cp3_lbj', 'CP3 LBJ', 4, 128, 128),
  ('uth_role_cp3_mhh_lbj', 'CP3 MHH/LBJ', 4, 128, 128),
  ('uth_role_cp3_lbj_mhh', 'CP3 LBJ/MHH', 4, 128, 128),
  ('uth_role_cp3_mhh_v', 'CP3 MHH-V', 4, 96, 96),
  ('uth_role_p3_mhh', 'P3 MHH', 3, 144, 144),
  ('uth_role_p3_lbj', 'P3 LBJ', 3, 144, 144),
  ('uth_role_p3_mhh_lbj', 'P3 MHH/LBJ', 3, 144, 144),
  ('uth_role_p3_lbj_mhh', 'P3 LBJ/MHH', 3, 144, 144),
  ('uth_role_p3_mhh_v', 'P3 MHH-V', 3, 112, 112),
  ('uth_role_p3_elective_v', 'P3 Elective-V', 3, 0, 0),
  ('uth_role_p3_nticu', 'P3 NTICU', 3, 0, 0),
  ('uth_role_p3_mhsw', 'P3 MHSW', 3, 0, 0),
  ('uth_role_p3_mhmc_v', 'P3 MHMC-V', 3, 0, 0)
) AS v(id, name, level, hmin, hmax)
JOIN "Program" p ON p.id = 'cmwjx5zu8000001p15jkyr9p3'
WHERE EXISTS (SELECT 1 FROM "Institution" WHERE id = 'cmwjx6iii000m01p165ojy082' AND "programId" = p.id)
  AND EXISTS (SELECT 1 FROM "Institution" WHERE id = 'cmwjx6z09000n01p1gn2iywjq' AND "programId" = p.id)
  AND EXISTS (SELECT 1 FROM "Role" WHERE id = 'cmwjx5zuw000g01p1dz6mud25' AND "programId" = p.id)
  AND EXISTS (SELECT 1 FROM "Role" WHERE id = 'cmwjx5zuw000h01p1fdpsz09i' AND "programId" = p.id)
  AND EXISTS (SELECT 1 FROM "Role" WHERE id = 'cmwjx5zuw000i01p18zoi1wbc' AND "programId" = p.id)
ON CONFLICT DO NOTHING;

-- their institutions (one = institution defined by role; two = the default share of shifts at each)
INSERT INTO "RoleInstitution" ("roleId", "institutionId", "sharePercent")
SELECT v.role, v.inst, v.pct
FROM (VALUES
  ('uth_role_p1_mhh', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_p1_lbj_mhh', 'cmwjx6iii000m01p165ojy082', 50::int),
  ('uth_role_p1_lbj_mhh', 'cmwjx6z09000n01p1gn2iywjq', 50::int),
  ('uth_role_p1_mhh_lbj', 'cmwjx6iii000m01p165ojy082', 50::int),
  ('uth_role_p1_mhh_lbj', 'cmwjx6z09000n01p1gn2iywjq', 50::int),
  ('uth_role_p1_lbj', 'cmwjx6z09000n01p1gn2iywjq', NULL::int),
  ('uth_role_p1_lbj_v', 'cmwjx6z09000n01p1gn2iywjq', NULL::int),
  ('uth_role_p1_mhh_ems1', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_p1_mhh_ems4', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_p1_mhh_pem', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_p2_mhh', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_p2_lbj', 'cmwjx6z09000n01p1gn2iywjq', NULL::int),
  ('uth_role_p2_lbj3_mhh1', 'cmwjx6iii000m01p165ojy082', 25::int),
  ('uth_role_p2_lbj3_mhh1', 'cmwjx6z09000n01p1gn2iywjq', 75::int),
  ('uth_role_p2_mhh1_lbj3', 'cmwjx6iii000m01p165ojy082', 25::int),
  ('uth_role_p2_mhh1_lbj3', 'cmwjx6z09000n01p1gn2iywjq', 75::int),
  ('uth_role_p2_trauma_mhh', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_p2_mhh_trauma', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_p2_lbj_v', 'cmwjx6z09000n01p1gn2iywjq', NULL::int),
  ('uth_role_cp3_mhh', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_cp3_lbj', 'cmwjx6z09000n01p1gn2iywjq', NULL::int),
  ('uth_role_cp3_mhh_lbj', 'cmwjx6iii000m01p165ojy082', 50::int),
  ('uth_role_cp3_mhh_lbj', 'cmwjx6z09000n01p1gn2iywjq', 50::int),
  ('uth_role_cp3_lbj_mhh', 'cmwjx6iii000m01p165ojy082', 50::int),
  ('uth_role_cp3_lbj_mhh', 'cmwjx6z09000n01p1gn2iywjq', 50::int),
  ('uth_role_cp3_mhh_v', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_p3_mhh', 'cmwjx6iii000m01p165ojy082', NULL::int),
  ('uth_role_p3_lbj', 'cmwjx6z09000n01p1gn2iywjq', NULL::int),
  ('uth_role_p3_mhh_lbj', 'cmwjx6iii000m01p165ojy082', 50::int),
  ('uth_role_p3_mhh_lbj', 'cmwjx6z09000n01p1gn2iywjq', 50::int),
  ('uth_role_p3_lbj_mhh', 'cmwjx6iii000m01p165ojy082', 50::int),
  ('uth_role_p3_lbj_mhh', 'cmwjx6z09000n01p1gn2iywjq', 50::int),
  ('uth_role_p3_mhh_v', 'cmwjx6iii000m01p165ojy082', NULL::int)
) AS v(role, inst, pct)
JOIN "Role" r ON r.id = v.role AND r."programId" = 'cmwjx5zu8000001p15jkyr9p3'
ON CONFLICT DO NOTHING;

-- their shifts: what the PGY role can work today (no row = eligible), at the role's institutions; every other shift unticked.
-- Shifts open to any institution (the ITE Exam) get no row, as for every other role.
INSERT INTO "ShiftRole" ("shiftId", "roleId", "eligible", "requiredCount")
SELECT s.id, r.id,
       COALESCE(base.eligible, true) AND (v.sites = 'both' OR (v.sites = 'MHH' AND s."institutionId" = 'cmwjx6iii000m01p165ojy082') OR (v.sites = 'LBJ' AND s."institutionId" = 'cmwjx6z09000n01p1gn2iywjq')),
       0
FROM (VALUES
  ('uth_role_p1_mhh', 'cmwjx5zuw000g01p1dz6mud25', 'MHH'),
  ('uth_role_p1_lbj_mhh', 'cmwjx5zuw000g01p1dz6mud25', 'both'),
  ('uth_role_p1_mhh_lbj', 'cmwjx5zuw000g01p1dz6mud25', 'both'),
  ('uth_role_p1_lbj', 'cmwjx5zuw000g01p1dz6mud25', 'LBJ'),
  ('uth_role_p1_lbj_v', 'cmwjx5zuw000g01p1dz6mud25', 'LBJ'),
  ('uth_role_p1_mhh_ems1', 'cmwjx5zuw000g01p1dz6mud25', 'MHH'),
  ('uth_role_p1_mhh_ems4', 'cmwjx5zuw000g01p1dz6mud25', 'MHH'),
  ('uth_role_p1_mhh_pem', 'cmwjx5zuw000g01p1dz6mud25', 'MHH'),
  ('uth_role_p1_ortho_v', 'cmwjx5zuw000g01p1dz6mud25', 'none'),
  ('uth_role_p1_micu', 'cmwjx5zuw000g01p1dz6mud25', 'none'),
  ('uth_role_p1_anes_ob', 'cmwjx5zuw000g01p1dz6mud25', 'none'),
  ('uth_role_p1_us_v', 'cmwjx5zuw000g01p1dz6mud25', 'none'),
  ('uth_role_p2_mhh', 'cmwjx5zuw000h01p1fdpsz09i', 'MHH'),
  ('uth_role_p2_lbj', 'cmwjx5zuw000h01p1fdpsz09i', 'LBJ'),
  ('uth_role_p2_lbj3_mhh1', 'cmwjx5zuw000h01p1fdpsz09i', 'both'),
  ('uth_role_p2_mhh1_lbj3', 'cmwjx5zuw000h01p1fdpsz09i', 'both'),
  ('uth_role_p2_trauma_mhh', 'cmwjx5zuw000h01p1fdpsz09i', 'MHH'),
  ('uth_role_p2_mhh_trauma', 'cmwjx5zuw000h01p1fdpsz09i', 'MHH'),
  ('uth_role_p2_lbj_v', 'cmwjx5zuw000h01p1fdpsz09i', 'LBJ'),
  ('uth_role_p2_elective', 'cmwjx5zuw000h01p1fdpsz09i', 'none'),
  ('uth_role_p2_tch_v', 'cmwjx5zuw000h01p1fdpsz09i', 'none'),
  ('uth_role_p2_mhsw_v', 'cmwjx5zuw000h01p1fdpsz09i', 'none'),
  ('uth_role_p2_sticu', 'cmwjx5zuw000h01p1fdpsz09i', 'none'),
  ('uth_role_p2_picu_panes', 'cmwjx5zuw000h01p1fdpsz09i', 'none'),
  ('uth_role_cp3_mhh', 'cmwjx5zuw000i01p18zoi1wbc', 'MHH'),
  ('uth_role_cp3_lbj', 'cmwjx5zuw000i01p18zoi1wbc', 'LBJ'),
  ('uth_role_cp3_mhh_lbj', 'cmwjx5zuw000i01p18zoi1wbc', 'both'),
  ('uth_role_cp3_lbj_mhh', 'cmwjx5zuw000i01p18zoi1wbc', 'both'),
  ('uth_role_cp3_mhh_v', 'cmwjx5zuw000i01p18zoi1wbc', 'MHH'),
  ('uth_role_p3_mhh', 'cmwjx5zuw000i01p18zoi1wbc', 'MHH'),
  ('uth_role_p3_lbj', 'cmwjx5zuw000i01p18zoi1wbc', 'LBJ'),
  ('uth_role_p3_mhh_lbj', 'cmwjx5zuw000i01p18zoi1wbc', 'both'),
  ('uth_role_p3_lbj_mhh', 'cmwjx5zuw000i01p18zoi1wbc', 'both'),
  ('uth_role_p3_mhh_v', 'cmwjx5zuw000i01p18zoi1wbc', 'MHH'),
  ('uth_role_p3_elective_v', 'cmwjx5zuw000i01p18zoi1wbc', 'none'),
  ('uth_role_p3_nticu', 'cmwjx5zuw000i01p18zoi1wbc', 'none'),
  ('uth_role_p3_mhsw', 'cmwjx5zuw000i01p18zoi1wbc', 'none'),
  ('uth_role_p3_mhmc_v', 'cmwjx5zuw000i01p18zoi1wbc', 'none')
) AS v(role, base_role, sites)
JOIN "Role" r ON r.id = v.role AND r."programId" = 'cmwjx5zu8000001p15jkyr9p3'
JOIN "Shift" s ON s."programId" = r."programId" AND NOT s."anyInstitution"
LEFT JOIN "ShiftRole" base ON base."shiftId" = s.id AND base."roleId" = v.base_role
ON CONFLICT DO NOTHING;

-- their rules: published; the ones that wait on a feature are notes, switched off (Cade's wording kept on every one)
INSERT INTO "Rule" ("id", "programId", "scope", "template", "params", "level", "weight", "priority", "originalText", "notes",
                    "source", "status", "enabled", "publishedAt", "publishedById", "createdById", "createdAt", "updatedAt")
SELECT v.id, r."programId", 'ROLE'::"RuleScope", v.template, v.params::jsonb, v.level::"RuleLevel", v.weight, v.priority, v.original, v.notes,
       'MANUAL'::"RuleSource", 'PUBLISHED'::"RuleStatus", v.enabled, now(), u.id, u.id, now(), now()
FROM (VALUES
  ('uth_role_p1_lbj_mhh_wait1', 'uth_role_p1_lbj_mhh', 'custom', '{"text": "Not enforced yet: Works the first 50% of the interval''s calendar days at LBJ and the last 50% at Memorial Hermann."}', 'HARD', NULL::int, NULL::int, 'In this role, the resident works the first 50% of the calendar days associated with the interval at LBJ and the second 50% of their calendar days associated with the interval at MHH.',
   'Waits on a Cadence feature: a role''s institutions by part of the interval (which institution first). Until then, set it on each person''s assignment with the institution''s Only from / Only until dates.', false),
  ('uth_role_p1_mhh_lbj_wait1', 'uth_role_p1_mhh_lbj', 'custom', '{"text": "Not enforced yet: Works the first 50% of the interval''s calendar days at Memorial Hermann and the last 50% at LBJ."}', 'HARD', NULL, NULL, 'In this role, the resident works the first 50% of the calendar days associated with the interval at MHH and the second 50% of their calendar days associated with the interval at LBJ.',
   'Waits on a Cadence feature: a role''s institutions by part of the interval (which institution first). Until then, set it on each person''s assignment with the institution''s Only from / Only until dates.', false),
  ('uth_role_p1_lbj_v_rule1', 'uth_role_p1_lbj_v', 'no_night_before_time_off', '{}', 'HARD', NULL, NULL, 'Do not schedule a night shift heading into vacation dates (hard constraint).',
   'Vacation is approved vacation time off. For this role it replaces the group''s soft version of the rule.', true),
  ('uth_role_p1_mhh_ems1_wait1', 'uth_role_p1_mhh_ems1', 'custom', '{"text": "Not enforced yet: Off for the first 6 calendar days of the interval."}', 'HARD', NULL, NULL, 'In this role, the participant will have the first 6 calendar days of the interval off (hard constraint).',
   'Waits on a Cadence feature: role rules for days counted from the start or end of the interval (spec Feature 2, role rules). Until then, set it on each person''s assignment (institution dates, or required time off).', false),
  ('uth_role_p1_mhh_ems1_wait2', 'uth_role_p1_mhh_ems1', 'custom', '{"text": "Not enforced yet: No shift on the calendar day before this role starts."}', 'HARD', NULL, NULL, 'They cannot be scheduled for a shift on the calendar day prior to this role starting.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p1_mhh_ems4_wait1', 'uth_role_p1_mhh_ems4', 'custom', '{"text": "Not enforced yet: Off for the last 8 calendar days of the interval, except the interval''s last day, which they can work."}', 'HARD', NULL, NULL, 'In this role, the participant will have the last 8 calendar days of the interval off (hard constraint, the only exception is the last day of the rotation - they can work that day).',
   'Waits on a Cadence feature: role rules for days counted from the start or end of the interval (spec Feature 2, role rules). Until then, set it on each person''s assignment (institution dates, or required time off).', false),
  ('uth_role_p1_mhh_pem_rule1', 'uth_role_p1_mhh_pem', 'count', '{"match": {"shift_ids": ["cmwl3gwf8003001p1wapndp8y", "cmwl3hdbi003101p14yrfimf9", "cmwl3ia6o003201p1wd8ztt8w", "cmxl8gp8y00k301jicoafkjll", "cmxl8hase00k401jih7s7xdin", "cmxl8hriu00k501jigjs9z0gt"]}, "op": "min", "n": 16, "unit": "shifts", "per": "window"}', 'HARD', NULL, NULL, 'A minimum of 80% of shifts for a participant assigned to this role must be Peds Day, Peds Evening, Peds Night, Peds Day (Swing), Peds Evening (Swing), or Peds Night (Swing).',
   '16 of the role''s 20 shifts (160 hours of 8-hour shifts). The number is fixed: someone whose hours are pro-rated still needs 16.', true),
  ('uth_role_p1_ortho_v_wait1', 'uth_role_p1_ortho_v', 'custom', '{"text": "Not enforced yet: No swing or night shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work a swing or night shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p1_ortho_v_wait2', 'uth_role_p1_ortho_v', 'custom', '{"text": "Not enforced yet: Strong preference: no evening shift on the day before this role''s interval begins."}', 'SOFT', 10, 1, 'When assigned this role for an interval, there is a strong preference that the participant not have an evening shift the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p1_ortho_v_wait3', 'uth_role_p1_ortho_v', 'custom', '{"text": "Not enforced yet: Moderate preference: no shift at all on the day before this role''s interval begins."}', 'SOFT', 5, 2, 'When assigned this role for an interval, there is a moderate preference that the participant not have any shifts the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p1_micu_wait1', 'uth_role_p1_micu', 'custom', '{"text": "Not enforced yet: No shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p1_micu_wait2', 'uth_role_p1_micu', 'custom', '{"text": "Not enforced yet: No shift on the day after this role''s interval ends."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day after the interval ends (hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p1_anes_ob_wait1', 'uth_role_p1_anes_ob', 'custom', '{"text": "Not enforced yet: No swing or night shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work a swing or night shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p1_anes_ob_wait2', 'uth_role_p1_anes_ob', 'custom', '{"text": "Not enforced yet: Strong preference: no evening shift on the day before this role''s interval begins."}', 'SOFT', 10, 1, 'When assigned this role for an interval, there is a strong preference that the participant not have an evening shift the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p1_anes_ob_wait3', 'uth_role_p1_anes_ob', 'custom', '{"text": "Not enforced yet: Moderate preference: no shift at all on the day before this role''s interval begins."}', 'SOFT', 5, 2, 'When assigned this role for an interval, there is a moderate preference that the participant not have any shifts the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_lbj3_mhh1_wait1', 'uth_role_p2_lbj3_mhh1', 'custom', '{"text": "Not enforced yet: Works the first 75% of the interval''s calendar days at LBJ and the last 25% at Memorial Hermann."}', 'HARD', NULL, NULL, 'A participant assigned to this shift spends the first 75% of the interval’s calendar days at LBJ, and the last 25% of the interval’s calendar days at MHH.',
   'Waits on a Cadence feature: a role''s institutions by part of the interval (which institution first). Until then, set it on each person''s assignment with the institution''s Only from / Only until dates.', false),
  ('uth_role_p2_mhh1_lbj3_wait1', 'uth_role_p2_mhh1_lbj3', 'custom', '{"text": "Not enforced yet: Works the first 25% of the interval''s calendar days at Memorial Hermann and the last 75% at LBJ."}', 'HARD', NULL, NULL, 'A participant assigned to this shift spends the first 25% of the interval’s calendar days at MHH, and the last 75% of the interval’s calendar days at LBJ.',
   'Waits on a Cadence feature: a role''s institutions by part of the interval (which institution first). Until then, set it on each person''s assignment with the institution''s Only from / Only until dates.', false),
  ('uth_role_p2_trauma_mhh_wait1', 'uth_role_p2_trauma_mhh', 'custom', '{"text": "Not enforced yet: Off for the first 50% of the interval''s calendar days; works at Memorial Hermann in the second 50%."}', 'HARD', NULL, NULL, 'A participant assigned to this role will spend the Second 50% of the interval''s calendar days working shifts at MHH. They are unavailable for the first 50% of the interval''s calendar days.',
   'Waits on a Cadence feature: role rules for days counted from the start or end of the interval (spec Feature 2, role rules). Until then, set it on each person''s assignment (institution dates, or required time off).', false),
  ('uth_role_p2_mhh_trauma_wait1', 'uth_role_p2_mhh_trauma', 'custom', '{"text": "Not enforced yet: Works at Memorial Hermann in the first 50% of the interval''s calendar days; off for the second 50%."}', 'HARD', NULL, NULL, 'A participant assigned to this role will spend the first 50% of the interval''s calendar days working shifts at MHH. They are unavailable for the second 50% of the interval''s calendar days.',
   'Waits on a Cadence feature: role rules for days counted from the start or end of the interval (spec Feature 2, role rules). Until then, set it on each person''s assignment (institution dates, or required time off).', false),
  ('uth_role_p2_lbj_v_rule1', 'uth_role_p2_lbj_v', 'no_night_before_time_off', '{}', 'HARD', NULL, NULL, 'Do not schedule a night shift heading into vacation dates (hard constraint).',
   'Vacation is approved vacation time off. For this role it replaces the group''s soft version of the rule.', true),
  ('uth_role_p2_elective_wait1', 'uth_role_p2_elective', 'custom', '{"text": "Not enforced yet: No swing or night shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work a swing or night shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_elective_wait2', 'uth_role_p2_elective', 'custom', '{"text": "Not enforced yet: Strong preference: no evening shift on the day before this role''s interval begins."}', 'SOFT', 10, 1, 'When assigned this role for an interval, there is a strong preference that the participant not have an evening shift the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_tch_v_wait1', 'uth_role_p2_tch_v', 'custom', '{"text": "Not enforced yet: No swing or night shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work a swing or night shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_tch_v_wait2', 'uth_role_p2_tch_v', 'custom', '{"text": "Not enforced yet: Strong preference: no evening shift on the day before this role''s interval begins."}', 'SOFT', 10, 1, 'When assigned this role for an interval, there is a strong preference that the participant not have an evening shift the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_tch_v_wait3', 'uth_role_p2_tch_v', 'custom', '{"text": "Not enforced yet: Moderate preference: no shift at all on the day before this role''s interval begins."}', 'SOFT', 5, 2, 'When assigned this role for an interval, there is a moderate preference that the participant not have any shifts the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_mhsw_v_wait1', 'uth_role_p2_mhsw_v', 'custom', '{"text": "Not enforced yet: No swing or night shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work a swing or night shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_mhsw_v_wait2', 'uth_role_p2_mhsw_v', 'custom', '{"text": "Not enforced yet: Strong preference: no evening shift on the day before this role''s interval begins."}', 'SOFT', 10, 1, 'When assigned this role for an interval, there is a strong preference that the participant not have an evening shift the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_mhsw_v_wait3', 'uth_role_p2_mhsw_v', 'custom', '{"text": "Not enforced yet: Moderate preference: no shift at all on the day before this role''s interval begins."}', 'SOFT', 5, 2, 'When assigned this role for an interval, there is a moderate preference that the participant not have any shifts the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_mhsw_v_wait4', 'uth_role_p2_mhsw_v', 'custom', '{"text": "Not enforced yet: No shift on the day after this role''s interval ends."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day after the interval ends (hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_sticu_wait1', 'uth_role_p2_sticu', 'custom', '{"text": "Not enforced yet: No shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_sticu_wait2', 'uth_role_p2_sticu', 'custom', '{"text": "Not enforced yet: No shift on the day after this role''s interval ends."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day after the interval ends (hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_picu_panes_wait1', 'uth_role_p2_picu_panes', 'custom', '{"text": "Not enforced yet: No shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p2_picu_panes_wait2', 'uth_role_p2_picu_panes', 'custom', '{"text": "Not enforced yet: No shift on the day after this role''s interval ends."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day after the interval ends (hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_cp3_mhh_lbj_wait1', 'uth_role_cp3_mhh_lbj', 'custom', '{"text": "Not enforced yet: Works the first 50% of the interval''s calendar days at Memorial Hermann and the last 50% at LBJ."}', 'HARD', NULL, NULL, 'In this role, the resident works the first 50% of the calendar days associated with the interval at MHH and the second 50% of their calendar days associated with the interval at LBJ.',
   'Waits on a Cadence feature: a role''s institutions by part of the interval (which institution first). Until then, set it on each person''s assignment with the institution''s Only from / Only until dates.', false),
  ('uth_role_cp3_lbj_mhh_wait1', 'uth_role_cp3_lbj_mhh', 'custom', '{"text": "Not enforced yet: Works the first 50% of the interval''s calendar days at LBJ and the last 50% at Memorial Hermann."}', 'HARD', NULL, NULL, 'In this role, the resident works the first 50% of the calendar days associated with the interval at LBJ and the second 50% of their calendar days associated with the interval at MHH.',
   'Waits on a Cadence feature: a role''s institutions by part of the interval (which institution first). Until then, set it on each person''s assignment with the institution''s Only from / Only until dates.', false),
  ('uth_role_cp3_mhh_v_rule1', 'uth_role_cp3_mhh_v', 'no_night_before_time_off', '{}', 'HARD', NULL, NULL, 'Do not schedule a night shift heading into vacation dates (hard constraint).',
   'Vacation is approved vacation time off. For this role it replaces the group''s soft version of the rule.', true),
  ('uth_role_p3_mhh_lbj_wait1', 'uth_role_p3_mhh_lbj', 'custom', '{"text": "Not enforced yet: Works the first 50% of the interval''s calendar days at Memorial Hermann and the last 50% at LBJ."}', 'HARD', NULL, NULL, 'In this role, the resident works the first 50% of the calendar days associated with the interval at MHH and the second 50% of their calendar days associated with the interval at LBJ.',
   'Waits on a Cadence feature: a role''s institutions by part of the interval (which institution first). Until then, set it on each person''s assignment with the institution''s Only from / Only until dates.', false),
  ('uth_role_p3_lbj_mhh_wait1', 'uth_role_p3_lbj_mhh', 'custom', '{"text": "Not enforced yet: Works the first 50% of the interval''s calendar days at LBJ and the last 50% at Memorial Hermann."}', 'HARD', NULL, NULL, 'In this role, the resident works the first 50% of the calendar days associated with the interval at LBJ and the second 50% of their calendar days associated with the interval at MHH.',
   'Waits on a Cadence feature: a role''s institutions by part of the interval (which institution first). Until then, set it on each person''s assignment with the institution''s Only from / Only until dates.', false),
  ('uth_role_p3_mhh_v_rule1', 'uth_role_p3_mhh_v', 'no_night_before_time_off', '{}', 'HARD', NULL, NULL, 'Do not schedule a night shift heading into vacation dates (hard constraint).',
   'Vacation is approved vacation time off. For this role it replaces the group''s soft version of the rule.', true),
  ('uth_role_p3_elective_v_wait1', 'uth_role_p3_elective_v', 'custom', '{"text": "Not enforced yet: No swing or night shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work a swing or night shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_elective_v_wait2', 'uth_role_p3_elective_v', 'custom', '{"text": "Not enforced yet: Strong preference: no evening shift on the day before this role''s interval begins."}', 'SOFT', 10, 1, 'When assigned this role for an interval, there is a strong preference that the participant not have an evening shift the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_elective_v_wait3', 'uth_role_p3_elective_v', 'custom', '{"text": "Not enforced yet: Moderate preference: no shift at all on the day before this role''s interval begins."}', 'SOFT', 5, 2, 'When assigned this role for an interval, there is a moderate preference that the participant not have any shifts the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_nticu_wait1', 'uth_role_p3_nticu', 'custom', '{"text": "Not enforced yet: No shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_nticu_wait2', 'uth_role_p3_nticu', 'custom', '{"text": "Not enforced yet: No shift on the day after this role''s interval ends."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day after the interval ends (hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_mhsw_wait1', 'uth_role_p3_mhsw', 'custom', '{"text": "Not enforced yet: No swing or night shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work a swing or night shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_mhsw_wait2', 'uth_role_p3_mhsw', 'custom', '{"text": "Not enforced yet: Strong preference: no evening shift on the day before this role''s interval begins."}', 'SOFT', 10, 1, 'When assigned this role for an interval, there is a strong preference that the participant not have an evening shift the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_mhsw_wait3', 'uth_role_p3_mhsw', 'custom', '{"text": "Not enforced yet: Moderate preference: no shift at all on the day before this role''s interval begins."}', 'SOFT', 5, 2, 'When assigned this role for an interval, there is a moderate preference that the participant not have any shifts the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_mhsw_wait4', 'uth_role_p3_mhsw', 'custom', '{"text": "Not enforced yet: No shift on the day after this role''s interval ends."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day after the interval ends (hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_mhmc_v_wait1', 'uth_role_p3_mhmc_v', 'custom', '{"text": "Not enforced yet: No swing or night shift on the day before this role''s interval begins."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work a swing or night shift the day before the interval begins(hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_mhmc_v_wait2', 'uth_role_p3_mhmc_v', 'custom', '{"text": "Not enforced yet: Strong preference: no evening shift on the day before this role''s interval begins."}', 'SOFT', 10, 1, 'When assigned this role for an interval, there is a strong preference that the participant not have an evening shift the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_mhmc_v_wait3', 'uth_role_p3_mhmc_v', 'custom', '{"text": "Not enforced yet: Moderate preference: no shift at all on the day before this role''s interval begins."}', 'SOFT', 5, 2, 'When assigned this role for an interval, there is a moderate preference that the participant not have any shifts the day before the interval begins.',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false),
  ('uth_role_p3_mhmc_v_wait4', 'uth_role_p3_mhmc_v', 'custom', '{"text": "Not enforced yet: No shift on the day after this role''s interval ends."}', 'HARD', NULL, NULL, 'When assigned to this role for an interval, the participant cannot work any shift the day after the interval ends (hard constraint).',
   'Waits on a Cadence feature: a role''s rules for the day before it starts or the day after it ends, checked when the interval before or after is generated (spec Feature 4, roles before and after).', false)
) AS v(id, role, template, params, level, weight, priority, original, notes, enabled)
JOIN "Role" r ON r.id = v.role AND r."programId" = 'cmwjx5zu8000001p15jkyr9p3'
JOIN "User" u ON u.id = 'cmwjx5zv0000k01p14j628sbw'
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "RuleTarget" ("id", "ruleId", "roleId")
SELECT v.rule || '_t', v.rule, v.role
FROM (VALUES
  ('uth_role_p1_lbj_mhh_wait1', 'uth_role_p1_lbj_mhh'),
  ('uth_role_p1_mhh_lbj_wait1', 'uth_role_p1_mhh_lbj'),
  ('uth_role_p1_lbj_v_rule1', 'uth_role_p1_lbj_v'),
  ('uth_role_p1_mhh_ems1_wait1', 'uth_role_p1_mhh_ems1'),
  ('uth_role_p1_mhh_ems1_wait2', 'uth_role_p1_mhh_ems1'),
  ('uth_role_p1_mhh_ems4_wait1', 'uth_role_p1_mhh_ems4'),
  ('uth_role_p1_mhh_pem_rule1', 'uth_role_p1_mhh_pem'),
  ('uth_role_p1_ortho_v_wait1', 'uth_role_p1_ortho_v'),
  ('uth_role_p1_ortho_v_wait2', 'uth_role_p1_ortho_v'),
  ('uth_role_p1_ortho_v_wait3', 'uth_role_p1_ortho_v'),
  ('uth_role_p1_micu_wait1', 'uth_role_p1_micu'),
  ('uth_role_p1_micu_wait2', 'uth_role_p1_micu'),
  ('uth_role_p1_anes_ob_wait1', 'uth_role_p1_anes_ob'),
  ('uth_role_p1_anes_ob_wait2', 'uth_role_p1_anes_ob'),
  ('uth_role_p1_anes_ob_wait3', 'uth_role_p1_anes_ob'),
  ('uth_role_p2_lbj3_mhh1_wait1', 'uth_role_p2_lbj3_mhh1'),
  ('uth_role_p2_mhh1_lbj3_wait1', 'uth_role_p2_mhh1_lbj3'),
  ('uth_role_p2_trauma_mhh_wait1', 'uth_role_p2_trauma_mhh'),
  ('uth_role_p2_mhh_trauma_wait1', 'uth_role_p2_mhh_trauma'),
  ('uth_role_p2_lbj_v_rule1', 'uth_role_p2_lbj_v'),
  ('uth_role_p2_elective_wait1', 'uth_role_p2_elective'),
  ('uth_role_p2_elective_wait2', 'uth_role_p2_elective'),
  ('uth_role_p2_tch_v_wait1', 'uth_role_p2_tch_v'),
  ('uth_role_p2_tch_v_wait2', 'uth_role_p2_tch_v'),
  ('uth_role_p2_tch_v_wait3', 'uth_role_p2_tch_v'),
  ('uth_role_p2_mhsw_v_wait1', 'uth_role_p2_mhsw_v'),
  ('uth_role_p2_mhsw_v_wait2', 'uth_role_p2_mhsw_v'),
  ('uth_role_p2_mhsw_v_wait3', 'uth_role_p2_mhsw_v'),
  ('uth_role_p2_mhsw_v_wait4', 'uth_role_p2_mhsw_v'),
  ('uth_role_p2_sticu_wait1', 'uth_role_p2_sticu'),
  ('uth_role_p2_sticu_wait2', 'uth_role_p2_sticu'),
  ('uth_role_p2_picu_panes_wait1', 'uth_role_p2_picu_panes'),
  ('uth_role_p2_picu_panes_wait2', 'uth_role_p2_picu_panes'),
  ('uth_role_cp3_mhh_lbj_wait1', 'uth_role_cp3_mhh_lbj'),
  ('uth_role_cp3_lbj_mhh_wait1', 'uth_role_cp3_lbj_mhh'),
  ('uth_role_cp3_mhh_v_rule1', 'uth_role_cp3_mhh_v'),
  ('uth_role_p3_mhh_lbj_wait1', 'uth_role_p3_mhh_lbj'),
  ('uth_role_p3_lbj_mhh_wait1', 'uth_role_p3_lbj_mhh'),
  ('uth_role_p3_mhh_v_rule1', 'uth_role_p3_mhh_v'),
  ('uth_role_p3_elective_v_wait1', 'uth_role_p3_elective_v'),
  ('uth_role_p3_elective_v_wait2', 'uth_role_p3_elective_v'),
  ('uth_role_p3_elective_v_wait3', 'uth_role_p3_elective_v'),
  ('uth_role_p3_nticu_wait1', 'uth_role_p3_nticu'),
  ('uth_role_p3_nticu_wait2', 'uth_role_p3_nticu'),
  ('uth_role_p3_mhsw_wait1', 'uth_role_p3_mhsw'),
  ('uth_role_p3_mhsw_wait2', 'uth_role_p3_mhsw'),
  ('uth_role_p3_mhsw_wait3', 'uth_role_p3_mhsw'),
  ('uth_role_p3_mhsw_wait4', 'uth_role_p3_mhsw'),
  ('uth_role_p3_mhmc_v_wait1', 'uth_role_p3_mhmc_v'),
  ('uth_role_p3_mhmc_v_wait2', 'uth_role_p3_mhmc_v'),
  ('uth_role_p3_mhmc_v_wait3', 'uth_role_p3_mhmc_v'),
  ('uth_role_p3_mhmc_v_wait4', 'uth_role_p3_mhmc_v')
) AS v(rule, role)
WHERE EXISTS (SELECT 1 FROM "Rule" WHERE id = v.rule) AND NOT EXISTS (SELECT 1 FROM "RuleTarget" WHERE "ruleId" = v.rule)
ON CONFLICT DO NOTHING;
