-- Two new tables for guideline tracking: every PDF a check finds, for an admin to decide on, and each checklist update
-- made with AI, with its reasons, so that a paid result is not lost. Run by hand in the Supabase SQL editor, like the
-- earlier migrations. It only adds, the older server keeps working with it, and it is safe to run twice.
--
-- Row level security with no policies, so only the backend (service role) reads or writes.

create table if not exists "Guideline_Found_Pdf" (
  "id" uuid primary key default gen_random_uuid(),
  "guidelineId" uuid not null references "Guideline"("guidelineId") on delete cascade,
  "url" text not null,
  "label" text not null default '',
  -- How much of the most alike saved version is in the PDF, and how much of the PDF is in that version, from 0 to 1.
  "share" real,
  "backShare" real,
  "flag" text check ("flag" in ('likely', 'older', 'part', 'unsure', 'different')),
  "textHash" text,
  -- Every text of this address that an admin turned down or deleted: none of them is offered again.
  "turnedDown" text[] not null default '{}',
  -- Why it could not be read, and how often that was tried.
  "problem" text,
  "tries" integer not null default 0,
  "status" text not null default 'waiting' check ("status" in ('waiting', 'dismissed', 'used', 'seen_before')),
  "foundAt" timestamptz not null default now(),
  "readAt" timestamptz,
  "decidedAt" timestamptz,
  unique ("guidelineId", "url")
);
alter table "Guideline_Found_Pdf" enable row level security;

create table if not exists "Checklist_Update" (
  "id" uuid primary key default gen_random_uuid(),
  "guidelineId" uuid not null references "Guideline"("guidelineId") on delete cascade,
  "kind" text not null check ("kind" in ('update', 'create')),
  -- The PDFs compared. Their numbers and names are kept, so the reasons still make sense once a PDF is deleted.
  "fromVersionId" uuid references "Guideline_Version"("id") on delete set null,
  "fromVersionNo" integer,
  "fromLabel" text,
  "toVersionId" uuid references "Guideline_Version"("id") on delete set null,
  "toVersionNo" integer not null,
  "toLabel" text,
  "status" text not null default 'running'
    check ("status" in ('running', 'review', 'saved', 'nothing_changed', 'discarded', 'failed', 'stopped')),
  "reason" text,
  -- Every question's outcome with its reason, and every guideline change that led to no question.
  "result" jsonb,
  "costUsd" numeric,
  "startedBy" uuid references "User"("userId") on delete set null,
  "startedAt" timestamptz not null default now(),
  -- The server that works on it says so every few seconds. Silence means that it stopped.
  "beatAt" timestamptz not null default now(),
  "finishedAt" timestamptz
);
alter table "Checklist_Update" enable row level security;
create index if not exists "idx_checklist_update_guideline" on "Checklist_Update"("guidelineId", "startedAt" desc);
create unique index if not exists "idx_checklist_update_open" on "Checklist_Update"("guidelineId") where "status" in ('running', 'review');

-- Lets the API see the new tables at once.
notify pgrst, 'reload schema';
