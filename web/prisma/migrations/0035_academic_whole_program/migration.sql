-- 26 Dec 2026, at Cade's request: an academic day's "who attends" can be the whole program (every group in the system),
-- the whole group, chosen roles, or chosen participants.
ALTER TYPE "AcademicAttendance" ADD VALUE IF NOT EXISTS 'SYSTEM';
ALTER TYPE "AcademicAttendance" ADD VALUE IF NOT EXISTS 'GROUP';
