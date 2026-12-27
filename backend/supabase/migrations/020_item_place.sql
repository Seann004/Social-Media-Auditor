-- Where each checklist item can be checked (in the app, on a public page, only in company documents, ...), what must be
-- set up first, and what kind of opinion it asks for. The AI sorts an item once. The row is found by a hash of the item's
-- own text, so copies in projects and checklist versions share it, and a changed item simply has no row yet.
-- Run by hand in the Supabase SQL editor, like the earlier migrations. It only adds a table, and is safe to run twice.
--
-- Row level security with no policies, so only the backend (service role) reads or writes.

create table if not exists "Item_Place" (
  "textHash" text primary key,
  -- {group, part, needs, measure, why, textHash}
  "place" jsonb not null,
  "model" text,
  "sortedAt" timestamptz not null default now()
);
alter table "Item_Place" enable row level security;
