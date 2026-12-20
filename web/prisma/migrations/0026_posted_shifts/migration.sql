-- 19 Dec 2026: posted shifts. A system administrator lets a group's participants post a shift to the group (they would
-- trade it, or want out of it); the shift stays theirs, the calendar marks it, and swap searches look at it first.
ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "allowPostedShifts" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ScheduledShift" ADD COLUMN IF NOT EXISTS "postedAt" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "postedNote" TEXT;
