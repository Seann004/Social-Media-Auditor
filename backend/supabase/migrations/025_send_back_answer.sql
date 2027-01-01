-- 025: each note the head auditor sends back keeps the auditor's answer at that moment,
-- so both can see whether the answer changed since. Older notes stay empty. Safe to run twice; no rows change.
alter table "Item_Send_Back" add column if not exists "answerWhenSent" text;
notify pgrst, 'reload schema';
