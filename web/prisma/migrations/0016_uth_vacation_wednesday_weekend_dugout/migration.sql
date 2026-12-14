-- 13 Dec 2026 (evening), at Cade's request: three more rules for UT Houston's resident group, added here like 0015
-- (rules are otherwise made through the rule chat). Each is published, by Cade's account, with his wording kept.
-- Only on a database that has that group, that account and its Dugout shift; added once (fixed ids).
--   1. Hard: anyone with approved vacation during the interval works at most 1 Wednesday night (other required days
--      off do not count as vacation)
--   2. Soft, priority 1, weight 10: at least 1 whole weekend off per interval (Saturday and Sunday, midnight to midnight)
--   3. Soft, priority 5, weight 5: staff the Dugout shift (0-1 people) whenever possible
INSERT INTO "Rule" ("id", "programId", "scope", "template", "params", "level", "weight", "priority", "originalText", "notes",
                    "source", "status", "publishedAt", "publishedById", "createdById", "createdAt", "updatedAt")
SELECT v.id, p.id, 'PROGRAM', v.template, v.params::jsonb, v.level::"RuleLevel", v.weight, v.priority, v.original, v.notes,
       'AI_ASSISTED', 'PUBLISHED', now(), u.id, u.id, now(), now()
FROM (VALUES
  ('uth_vacation_wed_night_max1', 'count', '{"match": {"nights": true, "weekdays": [2]}, "op": "max", "n": 1, "unit": "shifts", "per": "window", "only_with_vacation": true}', 'HARD', NULL::int, NULL::int,
   'If someone has assigned vacation during a block (different from other "Required days off"), then they can only work one wednesday night maximum that block, hard constraint.',
   'Applies to people with approved vacation during the interval; required time off is not vacation.'),
  ('uth_whole_weekend_off', 'calendar_weekend_off', '{"n": 1}', 'SOFT', 10, 1,
   'At least one full calendar weekend (Saturday and Sunday) off per interval with no scheduled work time on the calendar day (soft constraint, high priority).',
   'A Friday night shift that ends Saturday morning uses that weekend.'),
  ('uth_staff_dugout', 'fill_optional_places', '{"shift_ids": ["cmwl3jnwf003301p1fu3vz564"]}', 'SOFT', 5, 5,
   'Try to staff dugout shifts as often as possible (soft constraint, moderate priority): a surplus shift, but staff it when you can.',
   'Fills the Dugout place when people have room; never leaves a required place open or puts anyone over their contract maximum.')
) AS v(id, template, params, level, weight, priority, original, notes)
JOIN "Program" p ON p.id = 'cmwjx5zu8000001p15jkyr9p3'
JOIN "User" u ON u.id = 'cmwjx5zv0000k01p14j628sbw'
WHERE v.template <> 'fill_optional_places' OR EXISTS (SELECT 1 FROM "Shift" WHERE id = 'cmwl3jnwf003301p1fu3vz564' AND "programId" = p.id)
ON CONFLICT ("id") DO NOTHING;
