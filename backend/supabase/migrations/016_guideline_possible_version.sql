-- Guideline tracking: a PDF found on the website that may be the guideline's next edition.
-- Its text is only partly like the saved version, so an admin decides (Accept or Not this one on the Websites page).
-- Run once in the Supabase SQL editor, after 012 and 013, and before the server that uses it is deployed.
-- It only adds: running it twice does no harm.

alter table "Guideline_Source" add column if not exists "possible" jsonb;

-- The notice that tells the admins about it.
alter table "Notification" drop constraint if exists "Notification_kind_check";
alter table "Notification" add constraint "Notification_kind_check" check ("kind" in ('new_version', 'blocked', 'check_failed', 'possible_version'));

-- Lets the API see the new column at once.
notify pgrst, 'reload schema';
