-- Where an auditor finds the evidence for a checklist item: 'product' (the service itself and what it publishes)
-- or 'documents' (records asked for from the provider). Blank for items made before this, or added by hand.
-- Run by hand in the Supabase SQL editor after 014, before the backend that reads it. It deletes nothing and is safe to run twice.
alter table "Checklist_Item" add column if not exists "evidenceSource" text;
alter table "Checklist_Item" drop constraint if exists "Checklist_Item_evidenceSource_check";
alter table "Checklist_Item" add constraint "Checklist_Item_evidenceSource_check" check ("evidenceSource" is null or "evidenceSource" in ('product', 'documents'));
