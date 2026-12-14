-- Guideline tracking: where a guideline is published, every saved version of the document, and a log of the checks.
-- Run by hand in the Supabase SQL editor, like the earlier migrations. It only adds tables and a private
-- storage bucket, and is safe to run twice.
--
-- Every table has row level security and no policies, so only the backend (service role) reads or writes.

-- Where the official document of a guideline is published.
create table if not exists "Guideline_Source" (
  "guidelineId" uuid primary key references "Guideline"("guidelineId") on delete cascade,
  "url" text not null,
  -- file: the url is the PDF. link: the url is a page that links to the PDF. page: the page itself is the document.
  "mode" text not null check ("mode" in ('file', 'link', 'page')),
  -- link mode: the PDF being followed, its link text, and every PDF the page has linked to so far.
  "documentUrl" text,
  "documentLabel" text,
  "knownUrls" jsonb not null default '[]'::jsonb,
  "frequency" text not null default 'weekly' check ("frequency" in ('daily', 'weekly', 'monthly', 'manual')),
  "nextCheckAt" timestamptz,
  "lastCheckedAt" timestamptz,
  "lastStatus" text check ("lastStatus" in ('first_version', 'new_version', 'unchanged', 'failed')),
  "lastDetail" text,
  "createdBy" uuid references "User"("userId") on delete set null,
  "createdAt" timestamptz not null default now()
);
alter table "Guideline_Source" enable row level security;
create index if not exists "idx_guideline_source_due" on "Guideline_Source"("nextCheckAt") where "nextCheckAt" is not null;

-- A saved copy of the document. The PDF is in the guideline-documents bucket, at "storagePath".
create table if not exists "Guideline_Version" (
  "id" uuid primary key default gen_random_uuid(),
  "guidelineId" uuid not null references "Guideline"("guidelineId") on delete cascade,
  "versionNo" integer not null check ("versionNo" > 0),
  "label" text,
  "origin" text not null check ("origin" in ('website', 'upload')),
  "sourceUrl" text,
  "fileName" text not null,
  "storagePath" text not null,
  "textHash" text not null,
  "pageCount" integer not null,
  "fileSize" integer not null,
  -- What changed since the version before: {"added": 1, "removed": 0, "modified": 4, "moved": 0}. Null on the first.
  "changeCounts" jsonb,
  "reviewedAt" timestamptz,
  "createdBy" uuid references "User"("userId") on delete set null,
  "createdAt" timestamptz not null default now(),
  unique ("guidelineId", "versionNo")
);
alter table "Guideline_Version" enable row level security;

-- One row per visit to the website, also when nothing changed or the visit failed.
create table if not exists "Guideline_Check" (
  "id" uuid primary key default gen_random_uuid(),
  "guidelineId" uuid not null references "Guideline"("guidelineId") on delete cascade,
  "trigger" text not null check ("trigger" in ('manual', 'schedule')),
  "status" text not null check ("status" in ('first_version', 'new_version', 'unchanged', 'failed')),
  "detail" text,
  "versionId" uuid references "Guideline_Version"("id") on delete set null,
  "checkedAt" timestamptz not null default now()
);
alter table "Guideline_Check" enable row level security;
create index if not exists "idx_guideline_check" on "Guideline_Check"("guidelineId", "checkedAt" desc);

-- Private bucket for the documents. The backend hands them out after checking who asks.
insert into storage.buckets (id, name, public)
values ('guideline-documents', 'guideline-documents', false)
on conflict do nothing;
