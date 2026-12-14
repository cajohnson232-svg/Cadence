-- 14 Dec 2026: requests off are stored by date, not by interval (any interval that covers the day takes them into
-- account), and request allowances are gone.
ALTER TABLE "TimeOff" DROP CONSTRAINT IF EXISTS "TimeOff_interval";
ALTER TABLE "TimeOff" ADD CONSTRAINT "TimeOff_interval" CHECK ("kind" IN ('VACATION', 'REQUEST_OFF') OR "intervalId" IS NOT NULL);

ALTER TABLE "TimeOff" DROP COLUMN IF EXISTS "allowanceOverride";
ALTER TABLE "Interval" DROP COLUMN IF EXISTS "requestAllowance";
ALTER TABLE "Interval" DROP COLUMN IF EXISTS "highPriorityAllowance";
ALTER TABLE "Program" DROP COLUMN IF EXISTS "defaultRequestAllowance";
ALTER TABLE "Program" DROP COLUMN IF EXISTS "defaultHighPriorityAllowance";

-- Roles: a number of shifts or a number of hours per interval
CREATE TYPE "ContractUnit" AS ENUM ('SHIFTS', 'HOURS');
ALTER TABLE "Role" ADD COLUMN "contractUnit" "ContractUnit" NOT NULL DEFAULT 'SHIFTS';
ALTER TABLE "Role" ADD COLUMN "defaultMinHours" INTEGER;
ALTER TABLE "Role" ADD COLUMN "defaultMaxHours" INTEGER;
