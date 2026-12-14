-- Guideline tracking, what follows a new version: what each change means, suggested checklist edits,
-- notifications in the app and by email, and copies of a document from the Internet Archive.
-- Run by hand in the Supabase SQL editor after 012. It deletes nothing and is safe to run twice.
--
-- Every table has row level security and no policies, so only the backend (service role) reads or writes.

-- A copy from the Internet Archive, for a website that refuses automated visits, and the day the archive made it.
alter table "Guideline_Version" drop constraint if exists "Guideline_Version_origin_check";
alter table "Guideline_Version" add constraint "Guideline_Version_origin_check" check ("origin" in ('website', 'upload', 'archive'));
alter table "Guideline_Version" add column if not exists "archivedAt" timestamptz;
-- Null while the follow-up of a new version (meaning, suggestions, notices) is still to be done.
-- Versions from before this migration need none, hence the default on the first run.
alter table "Guideline_Version" add column if not exists "followedUpAt" timestamptz default now();
alter table "Guideline_Version" alter column "followedUpAt" drop default;
create index if not exists "idx_guideline_version_follow_up" on "Guideline_Version"("createdAt") where "followedUpAt" is null;

-- What AI said about a change that the fixed rules could not judge. Kept, so that it is asked once.
create table if not exists "Guideline_Change_Meaning" (
  "guidelineId" uuid not null references "Guideline"("guidelineId") on delete cascade,
  -- A hash of the old and the new text.
  "changeKey" text not null,
  "direction" text not null check ("direction" in ('stricter', 'looser', 'same', 'different')),
  "reason" text not null,
  "createdAt" timestamptz not null default now(),
  primary key ("guidelineId", "changeKey")
);
alter table "Guideline_Change_Meaning" enable row level security;

-- A suggested change of a library checklist item. Nothing changes until an admin accepts it, and the
-- checklists of audits already under way are never touched.
create table if not exists "Checklist_Suggestion" (
  "id" uuid primary key default gen_random_uuid(),
  "guidelineId" uuid not null references "Guideline"("guidelineId") on delete cascade,
  "versionId" uuid not null references "Guideline_Version"("id") on delete cascade,
  "kind" text not null check ("kind" in ('edit', 'remove', 'add')),
  -- Null for a new item. An item that was removed leaves its suggestion behind as history.
  "itemId" uuid references "Checklist_Item"("itemId") on delete set null,
  "reference" text,
  "category" text not null,
  "severity" text not null,
  -- The changes of the document behind it: [{clause, before, after, parts, direction, reason}].
  "changes" jsonb not null,
  "oldQuestion" text,
  "question" text,
  "oldClauseText" text,
  "clauseText" text,
  "writtenBy" text not null check ("writtenBy" in ('rules', 'ai')),
  "status" text not null default 'pending' check ("status" in ('pending', 'accepted', 'rejected')),
  "decidedBy" uuid references "User"("userId") on delete set null,
  "decidedAt" timestamptz,
  "createdAt" timestamptz not null default now()
);
alter table "Checklist_Suggestion" enable row level security;
create index if not exists "idx_checklist_suggestion" on "Checklist_Suggestion"("guidelineId", "status");

-- Notices for one person each, shown under the bell and sent by email.
create table if not exists "Notification" (
  "id" uuid primary key default gen_random_uuid(),
  "userId" uuid not null references "User"("userId") on delete cascade,
  "guidelineId" uuid references "Guideline"("guidelineId") on delete cascade,
  "kind" text not null check ("kind" in ('new_version', 'blocked', 'check_failed')),
  "title" text not null,
  "body" text not null,
  -- The page in the app it leads to, such as /guidelines/<id>/versions.
  "link" text not null,
  -- What it is about, so that nobody is told twice.
  "eventKey" text not null,
  "emailStatus" text not null default 'pending' check ("emailStatus" in ('pending', 'sending', 'sent', 'failed', 'off')),
  "emailTries" integer not null default 0,
  -- When a server took it to send it, so that two servers never send the same email.
  "emailClaimedAt" timestamptz,
  "readAt" timestamptz,
  "createdAt" timestamptz not null default now(),
  unique ("userId", "eventKey")
);
alter table "Notification" enable row level security;
create index if not exists "idx_notification_user" on "Notification"("userId", "createdAt" desc);
create index if not exists "idx_notification_email" on "Notification"("createdAt") where "emailStatus" in ('pending', 'sending');
