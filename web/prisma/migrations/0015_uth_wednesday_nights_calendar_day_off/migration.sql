-- 13 Dec 2026, at Cade's request: three rules for UT Houston's resident group. Rules are otherwise made only through
-- the rule chat; these are added here because no browser was available to enter them there. Each is published, by
-- Cade's account, with his wording kept. Only on a database that has that group and account; added once (fixed ids).
--   1. Hard: at most 2 Wednesday night shifts per interval (a night belongs to the day it starts)
--   2. Soft, priority 1, weight 10: at most 1 Wednesday night shift per interval
--   3. Soft, priority 1, weight 10: at least 1 full calendar day off (midnight to midnight, no shift or academic time)
--      in every 7 days in a row. The hard "24 hours free in every 7 days" rule stays as it is.
INSERT INTO "Rule" ("id", "programId", "scope", "template", "params", "level", "weight", "priority", "originalText", "notes",
                    "source", "status", "publishedAt", "publishedById", "createdById", "createdAt", "updatedAt")
SELECT v.id, p.id, 'PROGRAM', v.template, v.params::jsonb, v.level::"RuleLevel", v.weight, v.priority, v.original, v.notes,
       'AI_ASSISTED', 'PUBLISHED', now(), u.id, u.id, now(), now()
FROM (VALUES
  ('uth_wed_nights_max2', 'count', '{"match": {"nights": true, "weekdays": [2]}, "op": "max", "n": 2, "unit": "shifts", "per": "window"}', 'HARD', NULL::int, NULL::int,
   'Maximum 2 Wednesday nights within an interval (hard constraint).', 'A Wednesday night is the night shift that starts on Wednesday.'),
  ('uth_wed_nights_pref1', 'count', '{"match": {"nights": true, "weekdays": [2]}, "op": "max", "n": 1, "unit": "shifts", "per": "window"}', 'SOFT', 10, 1,
   'Strong preference / high priority for only 1 Wednesday night per interval.', 'A Wednesday night is the night shift that starts on Wednesday.'),
  ('uth_calendar_day_off', 'calendar_day_off', '{"n": 1, "days": 7}', 'SOFT', 10, 1,
   'Strong preference / high priority for one full calendar day off every rolling 7 day period.',
   'Midnight to midnight with no shift time and no academic time; the morning a night shift ends is not a day off. Alongside the hard 24-hours-free rule.')
) AS v(id, template, params, level, weight, priority, original, notes)
JOIN "Program" p ON p.id = 'cmwjx5zu8000001p15jkyr9p3'
JOIN "User" u ON u.id = 'cmwjx5zv0000k01p14j628sbw'
ON CONFLICT ("id") DO NOTHING;
