-- 022: divide a project's checklist among its auditors.
-- Only adds: three columns, two tables and one function. Existing projects stay undivided and work as before.
-- Safe to run twice. Run by hand in the Supabase SQL editor.

alter table "Audit_Project" add column if not exists "workDivided" boolean not null default false;
-- Goes up with every save, so that a save from an old tab can be refused.
alter table "Audit_Project" add column if not exists "workRevision" integer not null default 0;

-- An answer behind the head auditor's final answer changed after it was given.
alter table "Checklist_Resolution" add column if not exists "lookAgain" boolean not null default false;

create table if not exists "Item_Assignment" (
  "projectId" uuid not null references "Audit_Project"("projectId") on delete cascade,
  "itemId" uuid not null references "Checklist_Item"("itemId") on delete cascade,
  "userId" uuid not null references "User"("userId") on delete cascade,
  "assignedBy" uuid references "User"("userId") on delete set null,
  "assignedAt" timestamptz not null default now(),
  primary key ("itemId", "userId")
);
create index if not exists "Item_Assignment_project_user" on "Item_Assignment" ("projectId", "userId");
alter table "Item_Assignment" enable row level security;

-- An auditor's submitted part. Sending it back removes the row.
create table if not exists "Auditor_Submission" (
  "projectId" uuid not null references "Audit_Project"("projectId") on delete cascade,
  "userId" uuid not null references "User"("userId") on delete cascade,
  "submittedAt" timestamptz not null default now(),
  primary key ("projectId", "userId")
);
alter table "Auditor_Submission" enable row level security;

-- Saves who does what. Everything happens in one step: either all of it, or nothing. Gives the new revision.
create or replace function save_work(
  p_project uuid, p_by uuid, p_revision integer, p_assignments jsonb,
  p_off uuid[], p_on uuid[], p_reopen uuid[], p_look_again uuid[]
)
returns integer
language plpgsql
as $$
declare
  v_status text;
  v_revision integer;
begin
  select "submissionStatus"::text, "workRevision" into v_status, v_revision
  from "Audit_Project" where "projectId" = p_project for update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if v_status in ('pending_review', 'approved') then
    raise exception 'WORK_LOCKED';
  end if;
  if v_revision is distinct from p_revision then
    raise exception 'WORK_CHANGED';
  end if;

  if exists (
    select 1 from (
      select (a->>'itemId')::uuid as id from jsonb_array_elements(coalesce(p_assignments, '[]'::jsonb)) a
      union select unnest(p_off)
      union select unnest(p_on)
    ) named
    where not exists (
      select 1 from "Checklist_Item" i join "Checklist" c on c."checklistId" = i."checklistId"
      where i."itemId" = named.id and c."projectId" = p_project
    )
  ) then
    raise exception 'WORK_UNKNOWN_ITEM';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_assignments, '[]'::jsonb)) a
    where not exists (
      select 1 from "Project_Member" m where m."projectId" = p_project and m."userId" = (a->>'userId')::uuid
    )
  ) then
    raise exception 'WORK_UNKNOWN_AUDITOR';
  end if;

  delete from "Item_Assignment" t
  where t."projectId" = p_project and not exists (
    select 1 from jsonb_array_elements(coalesce(p_assignments, '[]'::jsonb)) a
    where (a->>'itemId')::uuid = t."itemId" and (a->>'userId')::uuid = t."userId"
  );
  -- One that was there already keeps its date.
  insert into "Item_Assignment" ("projectId", "itemId", "userId", "assignedBy")
  select distinct p_project, (a->>'itemId')::uuid, (a->>'userId')::uuid, p_by
  from jsonb_array_elements(coalesce(p_assignments, '[]'::jsonb)) a
  on conflict ("itemId", "userId") do nothing;

  update "Checklist_Item" set "category" = '__deactivated__' || "category"
  where "itemId" = any(p_off) and "category" not like '\_\_deactivated\_\_%';
  update "Checklist_Item" set "category" = substr("category", length('__deactivated__') + 1)
  where "itemId" = any(p_on) and "category" like '\_\_deactivated\_\_%';

  delete from "Auditor_Submission" where "projectId" = p_project and "userId" = any(p_reopen);
  -- Someone may have submitted since the server looked: a part with an unanswered item is never left submitted.
  delete from "Auditor_Submission" s
  where s."projectId" = p_project and exists (
    select 1 from "Item_Assignment" t join "Checklist_Item" i on i."itemId" = t."itemId"
    where t."projectId" = p_project and t."userId" = s."userId" and i."category" not like '\_\_deactivated\_\_%'
      and not exists (
        select 1 from "Audit_Result" r
        where r."projectId" = p_project and r."itemId" = t."itemId" and r."userId" = t."userId"
      )
  );

  update "Checklist_Resolution" set "lookAgain" = true
  where "projectId" = p_project and "itemId" = any(p_look_again);

  update "Audit_Project" set "workDivided" = true, "workRevision" = v_revision + 1
  where "projectId" = p_project;
  return v_revision + 1;
end;
$$;

-- Only the server calls it.
revoke all on function save_work(uuid, uuid, integer, jsonb, uuid[], uuid[], uuid[], uuid[]) from public, anon, authenticated;
grant execute on function save_work(uuid, uuid, integer, jsonb, uuid[], uuid[], uuid[], uuid[]) to service_role;

notify pgrst, 'reload schema';
