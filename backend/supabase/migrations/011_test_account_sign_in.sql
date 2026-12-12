-- A test account's saved sign-in: the app's cookies at the end of a run, sealed (AES-256-GCM) with the same key as
-- the account's password, so the next run starts signed in. Read only by the app check, never shown.
alter table "Evidence_Test_Account" add column if not exists "signInCiphertext" text;
