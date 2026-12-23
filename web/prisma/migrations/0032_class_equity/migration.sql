-- 23 Dec 2026, at Cade's request: class equity in the scheduler, for every group, present and future (new groups get the same
-- two rules from rule-templates.json systemRules). For people with a graduation year, each share of a shift type and of an
-- institution, counted over their residency so far, is kept within one standard deviation of their class's mean (soft,
-- priority 4) and pulled toward the mean (soft, priority 5): the middle of the standard list. Soft at Cade's choice: as a
-- hard rule it outranked people's institution splits and the day-off and night-run rules. Both are ordinary rules on the
-- Rules screen: an administrator can change, switch off, make hard or archive them. Not added again to a group that has one.
INSERT INTO "Rule" (id, "programId", scope, template, params, level, weight, priority, source, status, "publishedAt", "updatedAt")
SELECT 'ceq_r_' || md5(p.id), p.id, 'PROGRAM', 'class_equity_range', '{"sd": 1}'::jsonb, 'SOFT', 10, 4, 'SYSTEM', 'PUBLISHED', now(), now()
FROM "Program" p
WHERE NOT EXISTS (SELECT 1 FROM "Rule" r WHERE r."programId" = p.id AND r.template = 'class_equity_range');

INSERT INTO "Rule" (id, "programId", scope, template, params, level, weight, priority, source, status, "publishedAt", "updatedAt")
SELECT 'ceq_m_' || md5(p.id), p.id, 'PROGRAM', 'class_equity_mean', '{}'::jsonb, 'SOFT', 10, 5, 'SYSTEM', 'PUBLISHED', now(), now()
FROM "Program" p
WHERE NOT EXISTS (SELECT 1 FROM "Rule" r WHERE r."programId" = p.id AND r.template = 'class_equity_mean');
