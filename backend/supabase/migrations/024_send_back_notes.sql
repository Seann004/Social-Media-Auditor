-- 024: keep every note the head auditor sends back.
-- Sending a question back again before the auditor answers now adds a note instead of replacing the open one,
-- so the rule "one open note per question and auditor" from 023 goes. Safe to run twice; no rows change.
drop index if exists "Item_Send_Back_open";
create index if not exists "Item_Send_Back_item" on "Item_Send_Back" ("projectId", "itemId");
notify pgrst, 'reload schema';
