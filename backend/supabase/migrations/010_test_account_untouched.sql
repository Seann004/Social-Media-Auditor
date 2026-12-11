-- A test account an auditor marks "untouched": SafetyAudit never changes its settings, so what it shows
-- is the app's default for its age. Run by hand in the Supabase SQL editor. Safe to run twice.
alter table "Evidence_Test_Account" add column if not exists "untouched" boolean not null default false;
