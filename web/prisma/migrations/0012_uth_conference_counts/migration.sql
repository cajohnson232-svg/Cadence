-- 10 Dec 2026, at Cade's request: in UT Houston's resident group, the Thursday "Conference" academic day counts as a
-- day worked for "Max days worked in a row" (for everyone who attends it, unless they worked a night shift the day
-- before). Rules are otherwise changed only through the rule chat; this one change is made here because no AI key is
-- set yet. It touches only that one rule, and only while it is still exactly {"n": 6}; on any other database it does nothing.
UPDATE "Rule"
SET "params" = '{"n": 6, "count_academic": ["Conference"]}'::jsonb, "updatedAt" = now()
WHERE "id" = 'sys_days_in_a_row_cmwjx5zu8000001p15jkyr9p3' AND "params"::jsonb = '{"n": 6}'::jsonb;
