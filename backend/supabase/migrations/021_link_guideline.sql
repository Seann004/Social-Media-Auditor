-- 021: link a guideline without questions into a library guideline that has them.
-- Adds one function and changes no table. Safe to run twice. Run by hand in the Supabase SQL editor.
--
-- The server copies the moved PDF files first, then calls this. Everything below happens in one step: either all of
-- it, or nothing.

create or replace function link_guideline(p_from uuid, p_into uuid, p_duplicates jsonb, p_moves jsonb)
returns void
language plpgsql
as $$
declare
  d jsonb;
  m jsonb;
begin
  -- The server checked these already; a change in between must not merge anyway.
  if p_from = p_into then
    raise exception 'A guideline cannot be linked to itself.';
  end if;
  if not exists (select 1 from "Guideline" where "guidelineId" = p_into and "projectId" is null) then
    raise exception 'The chosen guideline is not in the library.';
  end if;
  if exists (
    select 1 from "Checklist_Item" i join "Checklist" c on c."checklistId" = i."checklistId"
    where c."guidelineId" = p_from and c."projectId" is null
  ) then
    raise exception 'This guideline has its own questions.';
  end if;
  if exists (select 1 from "Guideline" where "originalGuidelineId" = p_from)
    or exists (select 1 from "Checklist" where "guidelineId" = p_from and "projectId" is not null) then
    raise exception 'This guideline is used by a project.';
  end if;
  if exists (select 1 from "Checklist_Version" where "guidelineId" = p_from) then
    raise exception 'This guideline has a checklist version or an unsaved draft.';
  end if;
  if exists (select 1 from "Checklist_Update" where "guidelineId" in (p_from, p_into) and "status" in ('running', 'review')) then
    raise exception 'An AI update of a checklist is running or waiting for review.';
  end if;
  if exists (select 1 from "Guideline_Source" where "guidelineId" = p_into) then
    raise exception 'The chosen guideline already tracks a web address.';
  end if;

  -- A version the target already has: what pointed at it points at the target's copy, then it goes.
  for d in select * from jsonb_array_elements(coalesce(p_duplicates, '[]'::jsonb)) loop
    update "Guideline_Check" set "versionId" = (d->>'keepId')::uuid where "versionId" = (d->>'id')::uuid;
    update "Checklist_Suggestion" set "versionId" = (d->>'keepId')::uuid where "versionId" = (d->>'id')::uuid;
    update "Checklist_Update" set "fromVersionId" = (d->>'keepId')::uuid where "fromVersionId" = (d->>'id')::uuid;
    update "Checklist_Update" set "toVersionId" = (d->>'keepId')::uuid where "toVersionId" = (d->>'id')::uuid;
    delete from "Guideline_Version" where "id" = (d->>'id')::uuid and "guidelineId" = p_from;
  end loop;

  for m in select * from jsonb_array_elements(coalesce(p_moves, '[]'::jsonb)) loop
    update "Guideline_Version"
    set "guidelineId" = p_into, "versionNo" = (m->>'versionNo')::integer, "storagePath" = m->>'storagePath'
    where "id" = (m->>'id')::uuid and "guidelineId" = p_from;
  end loop;

  -- The moved tracking wins where both have the same address or the same change explained.
  delete from "Guideline_Found_Pdf" t
  where t."guidelineId" = p_into and exists (select 1 from "Guideline_Found_Pdf" f where f."guidelineId" = p_from and f."url" = t."url");
  delete from "Guideline_Change_Meaning" t
  where t."guidelineId" = p_into and exists (select 1 from "Guideline_Change_Meaning" f where f."guidelineId" = p_from and f."changeKey" = t."changeKey");

  update "Guideline_Source" set "guidelineId" = p_into where "guidelineId" = p_from;
  update "Guideline_Check" set "guidelineId" = p_into where "guidelineId" = p_from;
  update "Guideline_Found_Pdf" set "guidelineId" = p_into where "guidelineId" = p_from;
  update "Guideline_Change_Meaning" set "guidelineId" = p_into where "guidelineId" = p_from;
  update "Checklist_Update" set "guidelineId" = p_into where "guidelineId" = p_from;
  update "Checklist_Suggestion" set "guidelineId" = p_into where "guidelineId" = p_from;
  update "Notification" set "guidelineId" = p_into where "guidelineId" = p_from;

  if exists (select 1 from "Guideline_Version" where "guidelineId" = p_from) then
    raise exception 'Some versions of the guideline were not in the plan. Reload the page and try again.';
  end if;

  -- Nothing is left in it: its empty checklist and the guideline itself go.
  delete from "Checklist" where "guidelineId" = p_from and "projectId" is null;
  delete from "Guideline" where "guidelineId" = p_from;
end;
$$;

-- Only the server calls it.
revoke all on function link_guideline(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;

notify pgrst, 'reload schema';
