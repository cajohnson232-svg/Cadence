-- 19 Dec 2026: UT Houston Residents, no solo nights (the new rule kind min_nights_in_a_row).
--   * hard: at least 2 nights in a row. A run on the block's last days may stop at its end only when the person's
--     role in the next interval can carry it on (works in the department, has a night shift open to it, nothing
--     keeps them off its first day); once the next interval is published, its shifts count as they stand. A run the
--     previous interval carried to its last day is finished at the start of the next one.
--   * soft, priority 1 (weight 10, like the group's other strong preferences): at least 3 nights in a row.
INSERT INTO "Rule" ("id", "programId", "scope", "template", "params", "level", "weight", "priority", "originalText", "notes",
                    "source", "status", "enabled", "publishedAt", "publishedById", "createdById", "createdAt", "updatedAt")
SELECT v.id, p.id, 'PROGRAM'::"RuleScope", 'min_nights_in_a_row', v.params::jsonb, v.level::"RuleLevel", v.weight, v.priority,
       v.original, v.notes, 'MANUAL'::"RuleSource", 'PUBLISHED'::"RuleStatus", true, now(), u.id, u.id, now(), now()
FROM (VALUES
  ('uth_no_solo_nights', '{"n": 2}', 'HARD', NULL::int, NULL::int,
   'No isolated or "solo" night shifts. The only time this is acceptable is when their next interval is guaranteed to be an EM block (guaranteed based on their next interval role that they could continue to be on nights). Additionally, built into this, the minimum number of nights in a row should be two.',
   'A run ending on the block''s last day may stop there only when the next interval''s role can carry it on nights.'),
  ('uth_three_nights_pref', '{"n": 3}', 'SOFT', 10, 1,
   'As a separate soft rule with a high priority level (1 or 2), the preferred minimum number of nights in a row should be three night shifts.',
   'Priority 1, weight 10: each missing night in a run shorter than 3 counts.')
) AS v(id, params, level, weight, priority, original, notes)
JOIN "Program" p ON p.id = 'cmwjx5zu8000001p15jkyr9p3'
JOIN "User" u ON u.id = 'cmwjx5zv0000k01p14j628sbw'
ON CONFLICT ("id") DO NOTHING;
