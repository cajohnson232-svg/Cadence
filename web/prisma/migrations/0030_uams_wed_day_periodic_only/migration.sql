-- 20 Dec 2026, at Cade's request: UAMS Residents, hard rule: only periodic participants can cover Wednesday day shifts. Every
-- role but Periodic Participant cannot work a Day shift that starts on a Wednesday (Day South, Day North, Day South Int, Day
-- North Int). Added directly here; the same rule made earlier today from the app (rule cmxw43hwh001001phi6g37mfr) is replaced
-- by this one, so it is not there twice. A role added to the group later is not covered until it is ticked on the rule.
DO $$
BEGIN
IF NOT EXISTS (SELECT 1 FROM "Program" WHERE id = 'uams_residents')
   OR NOT EXISTS (SELECT 1 FROM "ShiftCategory" WHERE id = 'uams_cat_day' AND "programId" = 'uams_residents')
   OR EXISTS (SELECT 1 FROM "Rule" WHERE id = 'uams_res_wed_day_periodic_only') THEN
  RETURN;
END IF;

DELETE FROM "Rule" WHERE id = 'cmxw43hwh001001phi6g37mfr' AND "programId" = 'uams_residents'
  AND template = 'unavailable' AND scope = 'ROLE';                                   -- its role list goes with it

INSERT INTO "Rule" ("id", "programId", "scope", "template", "params", "level", "originalText", "notes", "source", "status", "enabled",
                    "publishedAt", "publishedById", "createdById", "createdAt", "updatedAt")
SELECT 'uams_res_wed_day_periodic_only', 'uams_residents', 'ROLE', 'unavailable', '{"weekdays": [2], "category_ids": ["uams_cat_day"]}'::jsonb, 'HARD',
       'Hard constraint for the UAMS resident group: only periodic participants can cover shifts that occur on Wednesday day shifts.',
       'Every role except Periodic Participant: no Day shift that starts on a Wednesday. A role added later must be ticked here too.',
       'MANUAL', 'PUBLISHED', true, now(), u.id, u.id, now(), now()
FROM (SELECT NULL) x LEFT JOIN "User" u ON u.id = 'cmwjx5zv0000k01p14j628sbw';

INSERT INTO "RuleTarget" ("id", "ruleId", "roleId")
SELECT 'uams_res_wed_day_periodic_only_' || r.id, 'uams_res_wed_day_periodic_only', r.id
FROM "Role" r
WHERE r."programId" = 'uams_residents' AND NOT r.periodic AND r."archivedAt" IS NULL
ON CONFLICT DO NOTHING;
END $$;
