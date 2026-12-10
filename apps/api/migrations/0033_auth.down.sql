-- Dropping users cascaded to their tokens while the foreign key existed; keep that on the way down,
-- or a later re-up fails on tokens that point at deleted users (#267).
DELETE FROM api_tokens WHERE user_id IS NOT NULL;
ALTER TABLE api_tokens DROP CONSTRAINT api_tokens_user_fk;
DROP TABLE auth_sessions;
DROP TABLE users;
