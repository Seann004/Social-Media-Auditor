-- Connect an app's test account once, then audit a whole checklist without a person.
--
-- PRE-CHECK: run this in the Supabase SQL editor first.
--   select to_regclass('public."Evidence_App_Step"'), to_regclass('public."AI_Suggestion_Decision"'), to_regclass('public."Notification"');
-- All three must be non-null, meaning migrations 001, 002 and 013 are applied.
--
-- Run once in the Supabase SQL editor, before the server that uses it is deployed. The server already live keeps
-- working after it. It only adds: running it twice does no harm.

-- Is the account signed in? 'not_connected' until a person signs it in on the website; 'needs_reconnect' when the app
-- signed it out and SafetyAudit can't sign it in again by itself.
alter table "Evidence_Test_Account" add column if not exists "connection" text not null default 'not_connected'
  check ("connection" in ('not_connected', 'connected', 'needs_reconnect'));
-- Why it isn't connected, or what a person should know about it.
alter table "Evidence_Test_Account" add column if not exists "connectionNote" text;
-- The last time it was seen signed in.
alter table "Evidence_Test_Account" add column if not exists "connectionCheckedAt" timestamptz;
-- The last time SafetyAudit typed the password: at most once a day.
alter table "Evidence_Test_Account" add column if not exists "passwordTriedAt" timestamptz;

-- The project whose test accounts this one uses. Null: its own.
alter table "Evidence_App_Source" add column if not exists "sharedFromProjectId" uuid references "Audit_Project"("projectId") on delete set null;

-- 'check' is what there was: picked items, or public pages, or code. 'collect' saves the app's screens, 'audit' covers a whole checklist.
alter table "Evidence_Run" add column if not exists "kind" text not null default 'check' check ("kind" in ('check', 'collect', 'audit'));
-- The server working on the run, and its last sign of life.
alter table "Evidence_Run" add column if not exists "server" text;
alter table "Evidence_Run" add column if not exists "lastSeenAt" timestamptz;
-- An audit that waits, such as for the next day, isn't taken up before this.
alter table "Evidence_Run" add column if not exists "resumeAfter" timestamptz;
alter table "Evidence_Run" add column if not exists "stopRequestedAt" timestamptz;
-- Who asked for the stop, so that they aren't told about it.
alter table "Evidence_Run" add column if not exists "stopRequestedBy" uuid references "User"("userId") on delete set null;
-- What a long job needs to carry on after a restart. No login name, no password.
alter table "Evidence_Run" add column if not exists "jobState" jsonb;

-- Saving an app's screens belongs to no checklist item.
alter table "Evidence_App_Step" alter column "itemId" drop not null;
alter table "Evidence_App_Change" alter column "itemId" drop not null;

-- 'auto_fill': an answer a whole-checklist audit could prove and filled in by itself.
alter table "AI_Suggestion_Decision" drop constraint if exists "AI_Suggestion_Decision_origin_check";
alter table "AI_Suggestion_Decision" add constraint "AI_Suggestion_Decision_origin_check"
  check ("origin" in ('card', 'answer_button', 'auto_match', 'auto_fill'));

-- The notices that an account needs a person, and that an audit is finished.
alter table "Notification" drop constraint if exists "Notification_kind_check";
alter table "Notification" add constraint "Notification_kind_check"
  check ("kind" in ('new_version', 'blocked', 'check_failed', 'possible_version', 'account_reconnect', 'audit_finished'));

-- Lets the API see the new columns at once.
notify pgrst, 'reload schema';
