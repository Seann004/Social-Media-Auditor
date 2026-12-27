-- Checklist versions: a frozen copy of a library guideline's checklist each time an admin saves it, and the one draft
-- that collects edits and accepted suggestions until then. The library's own checklist always equals the newest saved
-- version. Run by hand in the Supabase SQL editor, like the earlier migrations. It only adds a table and a column, and
-- is safe to run twice.
--
-- Row level security with no policies, so only the backend (service role) reads or writes.

create table if not exists "Checklist_Version" (
  "id" uuid primary key default gen_random_uuid(),
  "guidelineId" uuid not null references "Guideline"("guidelineId") on delete cascade,
  -- v1.2 is major 1, minor 2. Both null on the draft.
  "major" integer,
  "minor" integer,
  -- Every question, as the Checklist_Item columns: [{itemId, itemDescription, category, severity, reference, ...}].
  "items" jsonb not null default '[]'::jsonb,
  -- The order the library shows the categories in.
  "categories" jsonb not null default '[]'::jsonb,
  -- The PDF version it was made from. Its number and name are kept here, so they still show once the PDF is deleted.
  "basedOnVersionId" uuid references "Guideline_Version"("id") on delete set null,
  "basedOnVersionNo" integer,
  "basedOnLabel" text,
  "restoredFrom" uuid references "Checklist_Version"("id") on delete set null,
  "createdBy" uuid references "User"("userId") on delete set null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  check (("major" is null and "minor" is null) or ("major" >= 1 and "minor" >= 0))
);
alter table "Checklist_Version" enable row level security;
create unique index if not exists "idx_checklist_version_number" on "Checklist_Version"("guidelineId", "major", "minor") where "major" is not null;
create unique index if not exists "idx_checklist_version_draft" on "Checklist_Version"("guidelineId") where "major" is null;

-- On a project's copy of a guideline: the checklist version its questions were copied from.
alter table "Guideline" add column if not exists "checklistVersionId" uuid references "Checklist_Version"("id") on delete set null;

-- Today's checklist of every library guideline with questions becomes its v1.0, made from its first PDF if it has one.
insert into "Checklist_Version" ("guidelineId", "major", "minor", "items", "categories", "basedOnVersionId", "basedOnVersionNo", "basedOnLabel")
select
  g."guidelineId", 1, 0,
  jsonb_agg(jsonb_build_object(
    'itemId', i."itemId", 'itemDescription', i."itemDescription", 'category', i."category", 'severity', i."severity",
    'reference', i."reference", 'itemName', i."itemName", 'itemCode', i."itemCode", 'rowType', i."rowType",
    'helpText', i."helpText", 'verbatimClauseText', i."verbatimClauseText", 'answerOptions', i."answerOptions",
    'evidenceSource', i."evidenceSource"
  ) order by i."itemId"),
  coalesce(to_jsonb(g."categories"), '[]'::jsonb),
  first."id", first."versionNo", first."label"
from "Guideline" g
join "Checklist" c on c."guidelineId" = g."guidelineId" and c."projectId" is null
join "Checklist_Item" i on i."checklistId" = c."checklistId"
left join lateral (
  select gv."id", gv."versionNo", gv."label" from "Guideline_Version" gv
  where gv."guidelineId" = g."guidelineId" order by gv."versionNo" limit 1
) first on true
where g."projectId" is null
  and not exists (select 1 from "Checklist_Version" v where v."guidelineId" = g."guidelineId" and v."major" is not null)
group by g."guidelineId", g."categories", first."id", first."versionNo", first."label"
having count(i."itemId") > 0;

-- Nothing in the library changed since the projects copied their questions, so each copy is of its guideline's v1.0.
update "Guideline" c set "checklistVersionId" = v."id"
from "Checklist_Version" v
where c."originalGuidelineId" = v."guidelineId" and v."major" = 1 and v."minor" = 0
  and c."projectId" is not null and c."checklistVersionId" is null;

-- Lets the API see the new table and column at once.
notify pgrst, 'reload schema';
