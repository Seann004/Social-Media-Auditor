-- Links an admin adds by hand, for matches the AI missed. They have no AI confidence and are left out of the AI's precision.
-- Run by hand in the Supabase SQL editor after 013. It deletes nothing and is safe to run twice.
alter table "Item_Mapping" drop constraint if exists "Item_Mapping_reviewMethod_check";
alter table "Item_Mapping" add constraint "Item_Mapping_reviewMethod_check" check ("reviewMethod" in ('single', 'bulk', 'manual'));
