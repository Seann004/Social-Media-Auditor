-- 023: the head auditor sends chosen questions back to the auditors who answered them, with a note.
-- Only adds: one table, and two notice kinds. Nothing existing changes.
-- Safe to run twice. Run by hand in the Supabase SQL editor.

-- One question sent back to one auditor. It stays open until that auditor submits again, then keeps the note as history.
create table if not exists "Item_Send_Back" (
  "id" uuid primary key default gen_random_uuid(),
  "projectId" uuid not null references "Audit_Project"("projectId") on delete cascade,
  "itemId" uuid not null references "Checklist_Item"("itemId") on delete cascade,
  "userId" uuid not null references "User"("userId") on delete cascade,
  "sentBy" uuid not null references "User"("userId") on delete cascade,
  note text not null check (char_length(note) between 1 and 1000),
  "sentAt" timestamptz not null default now(),
  "answeredAt" timestamptz
);
-- Sending a question again before the auditor answers replaces the open one.
create unique index if not exists "Item_Send_Back_open" on "Item_Send_Back" ("projectId", "itemId", "userId") where "answeredAt" is null;
create index if not exists "Item_Send_Back_project_user" on "Item_Send_Back" ("projectId", "userId");
alter table "Item_Send_Back" enable row level security;

-- The notices that questions were sent back, and that a flagged question was answered.
alter table "Notification" drop constraint if exists "Notification_kind_check";
alter table "Notification" add constraint "Notification_kind_check"
  check ("kind" in ('new_version', 'blocked', 'check_failed', 'possible_version', 'account_reconnect', 'audit_finished', 'questions_sent_back', 'flag_answered'));

-- Lets the API see the new table at once.
notify pgrst, 'reload schema';
